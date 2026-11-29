import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inspectSpec } from "../src/patch-engine.mts";
import { TARGET_SPECS, type TargetSpec } from "../src/patcher-targets.mts";
import {
  formatBundleAdaptationReport,
  verifyBundleAdaptation,
} from "./bundle-adaptation.mts";

type TargetInspection = {
  spec: TargetSpec;
  filePath: string | null;
  state: "guarded" | "patched" | "legacy-patched" | "needle-only" | "missing";
};

type ParsedCliArgs = {
  verify: boolean;
  appBundlePath?: string;
  versionKey?: string;
  policyVersionKey?: string;
  requireIntelligenceSpeedMenu: boolean;
  checkBin: boolean;
  json: boolean;
  inputPath?: string;
  help: boolean;
};

function usage(exitCode: 0 | 1 = 1): never {
  const output = [
    "Usage:",
    "  pnpm inspect:bundle-targets <assets-dir-or-extracted-app-dir>",
    "  pnpm adapt:verify [options] <app-bundle|asar|extracted-dir>",
    "  pnpm exec tsx scripts/inspect-bundle-targets.mts --verify [options] <app-bundle|asar|extracted-dir>",
    "",
    "Verify options:",
    "  --app-bundle <path>            Read-only .app bundle for metadata and integrity checks",
    "  --version-key <version+build>  Override detected version+build key",
    "  --policy-version <ver+build>   Override runtime patch policy version+build key",
    "  --require-intelligence-speed   Require Composer Intelligence Speed menu target",
    "  --check-bin                    Verify embedded bin/codexfast patcher parity",
    "  --json                         Print full report as JSON",
  ].join("\n");
  if (exitCode === 0) {
    console.log(output);
  } else {
    console.error(output);
  }
  process.exit(exitCode);
}

function resolveAssetsDir(inputPath: string): string {
  const absolute = resolve(inputPath);
  const candidates = [
    absolute,
    join(absolute, "webview", "assets"),
    join(absolute, "Contents", "Resources", "app", "webview", "assets"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isDirectory()) {
      return candidate;
    }
  }
  throw new Error(`Assets directory not found for ${inputPath}`);
}

function walkJsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkJsFiles(fullPath));
      continue;
    }
    if (entry.isFile() && entry.name.endsWith(".js")) {
      results.push(fullPath);
    }
  }
  return results;
}

function inspectTarget(spec: TargetSpec, jsFiles: string[]): TargetInspection {
  let needleFile: string | null = null;
  for (const filePath of jsFiles) {
    const content = readFileSync(filePath, "utf8");
    if (!content.includes(spec.needle)) {
      continue;
    }
    needleFile ??= filePath;
    spec.guardedSignature.lastIndex = 0;
    spec.patchedSignature.lastIndex = 0;
    if (spec.legacyPatchedSignature) {
      spec.legacyPatchedSignature.lastIndex = 0;
    }
    const match = inspectSpec(content, spec);
    if (!match) {
      continue;
    }
    if (match.guarded) {
      return { spec, filePath, state: "guarded" };
    }
    if (match.patched) {
      return { spec, filePath, state: "patched" };
    }
    if (match.legacyPatched) {
      return { spec, filePath, state: "legacy-patched" };
    }
  }
  return needleFile
    ? { spec, filePath: needleFile, state: "needle-only" }
    : { spec, filePath: null, state: "missing" };
}

function printInspection(assetsDir: string, inspections: TargetInspection[]): void {
  console.log(`Assets: ${assetsDir}`);
  console.log(`JavaScript files: ${walkJsFiles(assetsDir).length}`);
  console.log("");
  for (const inspection of inspections) {
    const file = inspection.filePath ? relative(assetsDir, inspection.filePath) : "-";
    console.log(`${inspection.state.padEnd(14)} ${inspection.spec.id.padEnd(42)} ${file}`);
  }
}

function parseCliArgs(argv: string[]): ParsedCliArgs {
  const parsed: ParsedCliArgs = {
    verify: false,
    requireIntelligenceSpeedMenu: false,
    checkBin: false,
    json: false,
    help: false,
  };
  let positionalOnly = false;
  const verifyOnlyFlagsUsed: string[] = [];

  const readFlagValue = (flagName: string, inlineValue: string | undefined, index: number): [string, number] => {
    if (inlineValue !== undefined) {
      if (inlineValue.length === 0) {
        throw new Error(`Missing value for ${flagName}`);
      }
      return [inlineValue, index];
    }
    const nextValue = argv[index + 1];
    if (nextValue === undefined || nextValue.length === 0 || nextValue.startsWith("-")) {
      throw new Error(`Missing value for ${flagName}`);
    }
    return [nextValue, index + 1];
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!positionalOnly && arg === "--") {
      positionalOnly = true;
      continue;
    }
    if (!positionalOnly && (arg === "--help" || arg === "-h")) {
      parsed.help = true;
      continue;
    }
    if (!positionalOnly && arg === "--verify") {
      parsed.verify = true;
      continue;
    }
    if (!positionalOnly && arg === "--require-intelligence-speed") {
      parsed.requireIntelligenceSpeedMenu = true;
      verifyOnlyFlagsUsed.push(arg);
      continue;
    }
    if (!positionalOnly && arg === "--check-bin") {
      parsed.checkBin = true;
      verifyOnlyFlagsUsed.push(arg);
      continue;
    }
    if (!positionalOnly && arg === "--json") {
      parsed.json = true;
      verifyOnlyFlagsUsed.push(arg);
      continue;
    }
    if (!positionalOnly && (arg === "--app-bundle" || arg.startsWith("--app-bundle="))) {
      const inlineValue = arg.startsWith("--app-bundle=") ? arg.slice("--app-bundle=".length) : undefined;
      const [value, nextIndex] = readFlagValue("--app-bundle", inlineValue, index);
      parsed.appBundlePath = value;
      verifyOnlyFlagsUsed.push("--app-bundle");
      index = nextIndex;
      continue;
    }
    if (!positionalOnly && (arg === "--version-key" || arg.startsWith("--version-key="))) {
      const inlineValue = arg.startsWith("--version-key=") ? arg.slice("--version-key=".length) : undefined;
      const [value, nextIndex] = readFlagValue("--version-key", inlineValue, index);
      parsed.versionKey = value;
      verifyOnlyFlagsUsed.push("--version-key");
      index = nextIndex;
      continue;
    }
    if (!positionalOnly && (arg === "--policy-version" || arg.startsWith("--policy-version="))) {
      const inlineValue = arg.startsWith("--policy-version=")
        ? arg.slice("--policy-version=".length)
        : undefined;
      const [value, nextIndex] = readFlagValue("--policy-version", inlineValue, index);
      parsed.policyVersionKey = value;
      verifyOnlyFlagsUsed.push("--policy-version");
      index = nextIndex;
      continue;
    }
    if (!positionalOnly && arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    }
    if (parsed.inputPath !== undefined) {
      throw new Error(`Unexpected extra positional argument: ${arg}`);
    }
    parsed.inputPath = arg;
  }

  if (!parsed.help && !parsed.verify && verifyOnlyFlagsUsed.length > 0) {
    throw new Error(`Option ${verifyOnlyFlagsUsed[0]} requires --verify.`);
  }

  return parsed;
}

try {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    usage(0);
  }

  if (args.verify) {
    const targetInputPath = args.inputPath ?? args.appBundlePath;
    if (!targetInputPath) {
      usage();
    }
    const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const report = verifyBundleAdaptation({
      inputPath: targetInputPath,
      appBundlePath: args.appBundlePath,
      versionKey: args.versionKey,
      policyVersionKey: args.policyVersionKey,
      requireIntelligenceSpeedMenu: args.requireIntelligenceSpeedMenu,
      binPath: args.checkBin ? join(rootDir, "bin", "codexfast") : undefined,
    });
    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      process.stdout.write(formatBundleAdaptationReport(report));
    }
    process.exit(report.verdict === "ready-for-adaptation" ? 0 : 1);
  }

  if (!args.inputPath) {
    usage();
  }

  const assetsDir = resolveAssetsDir(args.inputPath);
  const jsFiles = walkJsFiles(assetsDir);
  if (jsFiles.length === 0) {
    throw new Error(`No JavaScript files found in ${assetsDir}`);
  }
  printInspection(assetsDir, TARGET_SPECS.map((spec) => inspectTarget(spec, jsFiles)));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
