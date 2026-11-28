import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  fstatSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { runtimePatcherSourceForVersion } from "../src/cli-runtime-launch.mts";
import { isRuntimeJavaScriptResource, type RuntimePatchResult } from "../src/cli-runtime-patcher.mts";
import {
  patchMainProcessAutomaticUpdateSource,
  patchMainProcessSettingsSchemaSource,
} from "../src/cli-update-settings.mts";
import { inspectSpec, replaceContent, replaceContentOrThrow } from "../src/patch-engine.mts";
import { TARGET_SPECS, type TargetSpec } from "../src/patcher-targets.mts";
import { SUPPORTED_APP_VERSIONS } from "../src/supported-app-versions.mts";

export type SourceKind = "app-bundle" | "asar" | "extracted-dir";
export type WhitelistStatus = "supported" | "unsupported" | "unknown";
export type AdaptationVerdict = "ready-for-adaptation" | "needs-signature-update";
export type TargetRequirement =
  | "required"
  | "optional-if-absent"
  | "advisory"
  | "skipped-by-policy";
export type RendererTargetStatus =
  | "patched"
  | "already-patched"
  | "needle-only"
  | "missing"
  | "skipped-by-policy"
  | "error";

export type SyntaxDiagnostic = {
  message: string;
  line: number;
  column: number;
  code: number;
};

export type BundleMetadata = {
  version: string | null;
  build: string | null;
  bundleIdentifier: string | null;
  executablePath: string | null;
  infoPlistPath: string | null;
  appAsarPath: string | null;
};

export type BundleIntegrityReport = {
  infoPlistPath: string | null;
  infoPlistSha256Before: string | null;
  infoPlistSha256After: string | null;
  appAsarPath: string | null;
  appAsarSha256Before: string | null;
  appAsarSha256After: string | null;
  unchanged: boolean;
};

export type RendererTargetReport = {
  label: string;
  requirement: TargetRequirement;
  status: RendererTargetStatus;
  matchedSpecIds: string[];
  activeSpecIds: string[];
  skippedSpecIds: string[];
  patchedFiles: string[];
  alreadyPatchedFiles: string[];
  needleFiles: string[];
  uninterceptedFiles: string[];
  errors: string[];
};

export type RendererFileError = {
  file: string;
  specId: string;
  label: string;
  message: string;
};

export type JavaScriptParseFailure = {
  file: string;
  diagnostics: SyntaxDiagnostic[];
};

export type RendererIdempotencyFailure = {
  file: string;
  secondPassSpecIds: string[];
  contentChanged: boolean;
  error: string | null;
};

export type BinPatcherParityMismatch = {
  file: string;
  reason: string;
};

export type MainProcessUpdaterSubPatchFailure = {
  file: string;
  subPatch: string;
  message: string;
};

export type MainProcessManualMethodFailure = {
  file: string;
  method: string;
  message: string;
};

export type MainProcessIdempotencyFailure = {
  file: string;
  kind: "schema" | "updater";
};

export type MainProcessReport = {
  checked: boolean;
  fileCount: number;
  schemaPatchedFiles: string[];
  schemaAlreadyPatchedFiles: string[];
  schemaUnpatchedCandidates: string[];
  updaterPatchedFiles: string[];
  updaterAlreadyPatchedFiles: string[];
  updaterUnpatchedCandidates: string[];
  missingUpdaterSubPatches: MainProcessUpdaterSubPatchFailure[];
  missingManualMethods: MainProcessManualMethodFailure[];
  nonDirectChildFiles: string[];
  parseFailures: JavaScriptParseFailure[];
  idempotencyFailures: MainProcessIdempotencyFailure[];
};

export type BundleAdaptationReport = {
  verdict: AdaptationVerdict;
  sourceKind: SourceKind;
  inputPath: string;
  appBundlePath: string | null;
  metadata: BundleMetadata | null;
  detectedVersionKey: string | null;
  whitelistStatus: WhitelistStatus;
  policyVersionKey: string;
  policyFallbackUsed: boolean;
  rendererFileCount: number;
  rendererTargets: RendererTargetReport[];
  rendererFileErrors: RendererFileError[];
  rendererParseFailures: JavaScriptParseFailure[];
  rendererIdempotencyFailures: RendererIdempotencyFailure[];
  binPatcherParityChecked: boolean;
  binPatcherParityMismatches: BinPatcherParityMismatch[];
  mainProcess: MainProcessReport;
  integrity: BundleIntegrityReport | null;
  blockingReasons: string[];
  warnings: string[];
  validationBoundary: string;
};

export type VerifyBundleAdaptationOptions = {
  inputPath: string;
  appBundlePath?: string;
  versionKey?: string;
  policyVersionKey?: string;
  requireIntelligenceSpeedMenu?: boolean;
  binPath?: string;
};

type BundleFile = {
  relPath: string;
  content: string;
};

type CollectedBundleFiles = {
  rendererFiles: BundleFile[];
  mainProcessFiles: BundleFile[];
  hasViteBuildDir: boolean;
  warnings: string[];
};

type AsarEntryRecord = {
  relPath: string;
  size: number;
  offset: number;
  unpacked: boolean;
};

const VALIDATION_BOUNDARY =
  "Read-only extracted-bundle / ASAR verification only: the installed app bundle was not modified, strict exact version+build whitelisting in src/supported-app-versions.mts remains required, and real-app UI smoke checks in docs/real-app-validation.md are still required before claiming live UI validation.";

const REQUIRED_MODERN_RENDERER_LABELS = new Set<string>([
  "Speed setting",
  "Speed service tier allowance",
  "Speed service tier request allowance",
  "Speed service tier conversation fallback",
  "Fast slash command",
  "Disable automatic updates schema",
]);

const OPTIONAL_IF_ABSENT_RENDERER_LABELS = new Set<string>([
  "Disable automatic updates setting",
]);

const INTELLIGENCE_SPEED_MENU_LABEL = "Composer Intelligence Speed menu";
const POST_INSTALL_APP_CONNECT_LABEL = "Plugin post-install app connect";

const DIRECT_VITE_BUILD_FILE_PATTERN = /^\.vite\/build\/[^/]+\.js$/u;
const RENDERER_ASAR_JS_PATTERN = /^(?:webview\/)?assets\/.+\.js$/u;
const MAIN_PROCESS_ASAR_JS_PATTERN = /^\.vite\/build\/.+\.js$/u;
const MAX_ASAR_HEADER_BYTES = 64 * 1024 * 1024;
const MAX_ASAR_TREE_DEPTH = 64;
const PLIST_BUDDY_PATH = "/usr/libexec/PlistBuddy";

function compareCodePoint(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareNumericVersionKeys(left: string, right: string): number {
  const parse = (value: string): { version: number[]; build: number } => {
    const [versionText, buildText = "0"] = value.split("+", 2);
    return {
      version: versionText.split(".").map((segment) => {
        const parsed = Number.parseInt(segment, 10);
        return Number.isNaN(parsed) ? 0 : parsed;
      }),
      build: (() => {
        const parsed = Number.parseInt(buildText, 10);
        return Number.isNaN(parsed) ? 0 : parsed;
      })(),
    };
  };
  const leftValue = parse(left);
  const rightValue = parse(right);
  const length = Math.max(leftValue.version.length, rightValue.version.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (leftValue.version[index] ?? 0) - (rightValue.version[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return leftValue.build - rightValue.build;
}

export function latestSupportedVersionKey(): string {
  const keys = Object.keys(SUPPORTED_APP_VERSIONS);
  if (keys.length === 0) {
    throw new Error("SUPPORTED_APP_VERSIONS is empty.");
  }
  let latest = keys[0];
  for (let index = 1; index < keys.length; index += 1) {
    if (compareNumericVersionKeys(keys[index], latest) > 0) {
      latest = keys[index];
    }
  }
  return latest;
}

export function createVersionTargetSkipPredicate(
  policyVersionKey: string,
): (spec: TargetSpec) => boolean {
  const wrapperSource = runtimePatcherSourceForVersion("", policyVersionKey);
  if (wrapperSource.trim().length === 0) {
    return () => false;
  }
  const factory = new Function(
    `"use strict";\nlet applyRuntimePatchesToBody = null;\n${wrapperSource}\nreturn __codexfastShouldSkipTarget;`,
  ) as () => unknown;
  const predicate = factory();
  if (typeof predicate !== "function") {
    throw new Error(
      `Unable to derive version target skip predicate for policy version ${policyVersionKey}.`,
    );
  }
  return (spec: TargetSpec): boolean =>
    Boolean((predicate as (candidate: TargetSpec) => unknown)(spec));
}

export function parseJavaScriptSyntaxDiagnostics(
  filePath: string,
  content: string,
): SyntaxDiagnostic[] {
  const normalizedFileName = /\.[cm]?js$/iu.test(filePath) ? filePath : `${filePath}.js`;
  const result = ts.transpileModule(content, {
    fileName: normalizedFileName,
    reportDiagnostics: true,
    compilerOptions: {
      allowJs: true,
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
    },
  });

  const diagnostics = result.diagnostics ?? [];
  if (diagnostics.length === 0) {
    return [];
  }

  let fallbackSourceFile: ts.SourceFile | null = null;
  const getFallbackSourceFile = (): ts.SourceFile => {
    if (!fallbackSourceFile) {
      fallbackSourceFile = ts.createSourceFile(
        normalizedFileName,
        content,
        ts.ScriptTarget.ESNext,
        false,
        ts.ScriptKind.JS,
      );
    }
    return fallbackSourceFile;
  };

  return diagnostics.map((diagnostic) => {
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
    const sourceFile = diagnostic.file ?? getFallbackSourceFile();
    const start = diagnostic.start ?? 0;
    const position = sourceFile.getLineAndCharacterOfPosition(start);
    return {
      message,
      line: position.line + 1,
      column: position.character + 1,
      code: diagnostic.code,
    };
  });
}

function sha256File(filePath: string): string {
  const hash = createHash("sha256");
  const fd = openSync(filePath, "r");
  try {
    const chunk = Buffer.allocUnsafe(1024 * 1024);
    while (true) {
      const bytesRead = readSync(fd, chunk, 0, chunk.length, null);
      if (bytesRead === 0) {
        break;
      }
      hash.update(bytesRead === chunk.length ? chunk : chunk.subarray(0, bytesRead));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest("hex");
}

function isExistingFile(filePath: string): boolean {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isExistingDirectory(dirPath: string): boolean {
  try {
    return statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function unescapeXmlEntities(value: string): string {
  return value.replace(
    /&(?:#x([0-9a-fA-F]+)|#(\d+)|(lt|gt|quot|apos|amp));/gu,
    (full, hex: string | undefined, dec: string | undefined, named: string | undefined) => {
      if (hex !== undefined) {
        const codePoint = Number.parseInt(hex, 16);
        return Number.isFinite(codePoint) && codePoint <= 0x10ffff
          ? String.fromCodePoint(codePoint)
          : full;
      }
      if (dec !== undefined) {
        const codePoint = Number.parseInt(dec, 10);
        return Number.isFinite(codePoint) && codePoint <= 0x10ffff
          ? String.fromCodePoint(codePoint)
          : full;
      }
      switch (named) {
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
          return "'";
        case "amp":
          return "&";
        default:
          return full;
      }
    },
  );
}

function readXmlPlistString(plistContent: string, targetKey: string): string | null {
  const stripped = plistContent.replace(/<!--[\s\S]*?-->/gu, "");
  const tagPattern = /<(\/?)([A-Za-z_][\w:-]*)(?:\s[^>]*)?(\/?)>/gu;
  const containers: Array<"dict" | "array"> = [];
  let pendingTopLevelKey: string | null = null;

  while (true) {
    const match = tagPattern.exec(stripped);
    if (!match) {
      break;
    }
    const isClosing = match[1] === "/";
    const tagName = match[2];
    const isSelfClosing = match[3] === "/";
    const atTopDict = containers.length === 1 && containers[0] === "dict";

    if (tagName === "dict" || tagName === "array") {
      if (isSelfClosing) {
        if (atTopDict) {
          pendingTopLevelKey = null;
        }
      } else if (isClosing) {
        if (containers[containers.length - 1] === tagName) {
          containers.pop();
        }
        pendingTopLevelKey = null;
      } else {
        if (atTopDict) {
          pendingTopLevelKey = null;
        }
        containers.push(tagName);
      }
      continue;
    }

    if (!atTopDict) {
      continue;
    }

    if (isSelfClosing) {
      pendingTopLevelKey = null;
      continue;
    }

    if (isClosing) {
      continue;
    }

    if (tagName === "key") {
      const closeIndex = stripped.indexOf("</key>", tagPattern.lastIndex);
      if (closeIndex === -1) {
        return null;
      }
      const rawKey = stripped.slice(tagPattern.lastIndex, closeIndex);
      pendingTopLevelKey = unescapeXmlEntities(rawKey).trim();
      tagPattern.lastIndex = closeIndex + "</key>".length;
      continue;
    }

    if (tagName === "string") {
      const closeIndex = stripped.indexOf("</string>", tagPattern.lastIndex);
      if (closeIndex === -1) {
        return null;
      }
      const rawValue = stripped.slice(tagPattern.lastIndex, closeIndex);
      tagPattern.lastIndex = closeIndex + "</string>".length;
      if (pendingTopLevelKey === targetKey) {
        const decoded = unescapeXmlEntities(rawValue).trim();
        return decoded.length > 0 ? decoded : null;
      }
      pendingTopLevelKey = null;
      continue;
    }

    const closeTag = `</${tagName}>`;
    const closeIndex = stripped.indexOf(closeTag, tagPattern.lastIndex);
    pendingTopLevelKey = null;
    if (closeIndex !== -1) {
      tagPattern.lastIndex = closeIndex + closeTag.length;
    }
  }

  return null;
}

function readPlistStringValue(
  infoPlistPath: string,
  key: string,
  xmlContentCache: { loaded: boolean; content: string | null },
): string | null {
  if (isExistingFile(PLIST_BUDDY_PATH)) {
    const result = spawnSync(PLIST_BUDDY_PATH, ["-c", `Print :${key}`, infoPlistPath], {
      encoding: "utf8",
    });
    if (result.status === 0) {
      const trimmed = (result.stdout ?? "").trim();
      if (trimmed.length > 0) {
        return trimmed;
      }
    }
  }

  if (!xmlContentCache.loaded) {
    xmlContentCache.loaded = true;
    try {
      const raw = readFileSync(infoPlistPath);
      const isBinaryPlist = raw.length >= 8 && raw.subarray(0, 8).toString("ascii") === "bplist00";
      xmlContentCache.content = isBinaryPlist ? null : raw.toString("utf8");
    } catch {
      xmlContentCache.content = null;
    }
  }

  if (xmlContentCache.content === null) {
    return null;
  }
  return readXmlPlistString(xmlContentCache.content, key);
}

function readBundleMetadata(bundleDir: string): BundleMetadata {
  const infoPlistPath = join(bundleDir, "Contents", "Info.plist");
  const hasInfoPlist = isExistingFile(infoPlistPath);
  const xmlContentCache = { loaded: false, content: null as string | null };

  const version = hasInfoPlist
    ? readPlistStringValue(infoPlistPath, "CFBundleShortVersionString", xmlContentCache)
    : null;
  const build = hasInfoPlist
    ? readPlistStringValue(infoPlistPath, "CFBundleVersion", xmlContentCache)
    : null;
  const bundleIdentifier = hasInfoPlist
    ? readPlistStringValue(infoPlistPath, "CFBundleIdentifier", xmlContentCache)
    : null;

  const executableCandidates = [
    join(bundleDir, "Contents", "MacOS", "Codex"),
    join(bundleDir, "Contents", "MacOS", "ChatGPT"),
  ];
  const executablePath = executableCandidates.find((candidate) => isExistingFile(candidate)) ?? null;
  const candidateAsarPath = join(bundleDir, "Contents", "Resources", "app.asar");
  const appAsarPath = isExistingFile(candidateAsarPath) ? candidateAsarPath : null;

  return {
    version,
    build,
    bundleIdentifier,
    executablePath,
    infoPlistPath: hasInfoPlist ? infoPlistPath : null,
    appAsarPath,
  };
}

function detectSourceKind(absoluteInput: string): SourceKind {
  if (!existsSync(absoluteInput)) {
    throw new Error(`Input path does not exist: ${absoluteInput}`);
  }
  const stats = statSync(absoluteInput);
  if (stats.isFile()) {
    if (absoluteInput.endsWith(".asar")) {
      return "asar";
    }
    throw new Error(
      `Unsupported input file "${absoluteInput}": expected a .asar archive, .app bundle, or extracted directory.`,
    );
  }
  if (!stats.isDirectory()) {
    throw new Error(`Unsupported input path "${absoluteInput}": not a file or directory.`);
  }

  const hasAppAsar = isExistingFile(join(absoluteInput, "Contents", "Resources", "app.asar"));
  const hasInfoPlistAndExtractedApp =
    isExistingFile(join(absoluteInput, "Contents", "Info.plist")) &&
    isExistingDirectory(join(absoluteInput, "Contents", "Resources", "app"));
  if (hasAppAsar || hasInfoPlistAndExtractedApp) {
    return "app-bundle";
  }
  return "extracted-dir";
}

function readExactFromFd(fd: number, length: number, position: number): Buffer {
  if (length === 0) {
    return Buffer.alloc(0);
  }
  const buffer = Buffer.allocUnsafe(length);
  let totalRead = 0;
  while (totalRead < length) {
    const bytesRead = readSync(fd, buffer, totalRead, length - totalRead, position + totalRead);
    if (bytesRead === 0) {
      throw new Error(
        `Unexpected end of ASAR archive while reading ${length} bytes at offset ${position}.`,
      );
    }
    totalRead += bytesRead;
  }
  return buffer;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSafePathSegment(segment: string): boolean {
  return (
    segment.length > 0 &&
    segment !== "." &&
    segment !== ".." &&
    !segment.includes("/") &&
    !segment.includes("\\") &&
    !segment.includes("\0")
  );
}

function collectAsarTargetEntries(
  node: unknown,
  prefixSegments: string[],
  depth: number,
  rendererEntries: AsarEntryRecord[],
  mainProcessEntries: AsarEntryRecord[],
): void {
  if (depth > MAX_ASAR_TREE_DEPTH) {
    throw new Error("ASAR header directory tree exceeded maximum supported depth.");
  }
  if (!isPlainRecord(node)) {
    throw new Error("Invalid ASAR header node: expected an object.");
  }

  if ("files" in node) {
    const filesRecord = node.files;
    if (!isPlainRecord(filesRecord)) {
      throw new Error("Invalid ASAR directory entry: expected files map.");
    }
    for (const segment of Object.keys(filesRecord).sort(compareCodePoint)) {
      if (!isSafePathSegment(segment)) {
        throw new Error(`Invalid ASAR path segment: "${segment}"`);
      }
      collectAsarTargetEntries(
        filesRecord[segment],
        [...prefixSegments, segment],
        depth + 1,
        rendererEntries,
        mainProcessEntries,
      );
    }
    return;
  }

  if (typeof node.link === "string") {
    return;
  }

  if (prefixSegments.length === 0) {
    return;
  }

  const relPath = prefixSegments.join("/");
  const isRendererTarget = RENDERER_ASAR_JS_PATTERN.test(relPath);
  const isMainProcessTarget = MAIN_PROCESS_ASAR_JS_PATTERN.test(relPath);
  if (!isRendererTarget && !isMainProcessTarget) {
    return;
  }

  const unpacked = node.unpacked === true;
  if (unpacked) {
    const entry: AsarEntryRecord = { relPath, size: 0, offset: 0, unpacked: true };
    if (isRendererTarget) {
      rendererEntries.push(entry);
    } else {
      mainProcessEntries.push(entry);
    }
    return;
  }

  const size = node.size;
  const offsetText = node.offset;
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) {
    throw new Error(`Invalid ASAR file size for "${relPath}".`);
  }
  if (typeof offsetText !== "string" || !/^\d+$/u.test(offsetText)) {
    throw new Error(`Invalid ASAR file offset for "${relPath}".`);
  }
  const offset = Number(offsetText);
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new Error(`Out-of-range ASAR file offset for "${relPath}".`);
  }

  const entry: AsarEntryRecord = { relPath, size, offset, unpacked: false };
  if (isRendererTarget) {
    rendererEntries.push(entry);
  } else {
    mainProcessEntries.push(entry);
  }
}

function readAsarBundleFiles(asarPath: string): CollectedBundleFiles {
  const fd = openSync(asarPath, "r");
  try {
    const fileSize = fstatSync(fd).size;
    if (fileSize < 16) {
      throw new Error(`Invalid ASAR archive "${asarPath}": file is smaller than 16 bytes.`);
    }

    const prefix = readExactFromFd(fd, 16, 0);
    const sizePicklePayloadSize = prefix.readUInt32LE(0);
    const headerPickleSize = prefix.readUInt32LE(4);
    const headerPayloadSize = prefix.readUInt32LE(8);
    const headerJsonLength = prefix.readUInt32LE(12);

    if (sizePicklePayloadSize !== 4) {
      throw new Error(
        `Invalid ASAR archive "${asarPath}": expected size pickle payload 4, got ${sizePicklePayloadSize}.`,
      );
    }
    const baseOffset = 8 + headerPickleSize;
    if (
      headerPickleSize < 8 ||
      headerPayloadSize < 4 + headerJsonLength ||
      4 + headerPayloadSize > headerPickleSize ||
      16 + headerJsonLength > baseOffset ||
      headerJsonLength > MAX_ASAR_HEADER_BYTES ||
      baseOffset > fileSize
    ) {
      throw new Error(`Invalid ASAR header dimensions in "${asarPath}".`);
    }

    const headerJson = readExactFromFd(fd, headerJsonLength, 16).toString("utf8");
    let parsedHeader: unknown;
    try {
      parsedHeader = JSON.parse(headerJson);
    } catch (error) {
      throw new Error(
        `Failed to parse ASAR header JSON in "${asarPath}": ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    if (!isPlainRecord(parsedHeader) || !isPlainRecord(parsedHeader.files)) {
      throw new Error(`Invalid ASAR header root in "${asarPath}": missing files map.`);
    }

    const rendererEntries: AsarEntryRecord[] = [];
    const mainProcessEntries: AsarEntryRecord[] = [];
    collectAsarTargetEntries(parsedHeader, [], 0, rendererEntries, mainProcessEntries);

    const unpackedRoot = `${asarPath}.unpacked`;
    const warnings: string[] = [];

    const materializeEntries = (entries: AsarEntryRecord[]): BundleFile[] => {
      const files: BundleFile[] = [];
      for (const entry of entries) {
        if (entry.unpacked) {
          const unpackedPath = resolve(unpackedRoot, entry.relPath);
          const relToUnpacked = relative(unpackedRoot, unpackedPath);
          if (
            relToUnpacked === ".." ||
            relToUnpacked.startsWith(`..${sep}`) ||
            isAbsolute(relToUnpacked)
          ) {
            throw new Error(`Unsafe unpacked ASAR path: "${entry.relPath}"`);
          }
          if (!isExistingFile(unpackedPath)) {
            warnings.push(
              `Unpacked ASAR entry "${entry.relPath}" was not found at ${unpackedPath}.`,
            );
            continue;
          }
          files.push({
            relPath: entry.relPath,
            content: readFileSync(unpackedPath, "utf8"),
          });
          continue;
        }

        const absoluteOffset = baseOffset + entry.offset;
        const absoluteEnd = absoluteOffset + entry.size;
        if (
          !Number.isSafeInteger(absoluteEnd) ||
          absoluteOffset < baseOffset ||
          absoluteEnd > fileSize
        ) {
          throw new Error(`ASAR entry "${entry.relPath}" exceeds archive bounds.`);
        }
        const content = readExactFromFd(fd, entry.size, absoluteOffset).toString("utf8");
        files.push({ relPath: entry.relPath, content });
      }
      return files;
    };

    const mainProcessFiles = materializeEntries(mainProcessEntries);
    return {
      rendererFiles: materializeEntries(rendererEntries),
      mainProcessFiles,
      hasViteBuildDir: mainProcessFiles.length > 0,
      warnings,
    };
  } finally {
    closeSync(fd);
  }
}

function walkJsFilesSorted(baseDir: string, relPrefix: string, ignoreDirNames?: Set<string>): BundleFile[] {
  const results: BundleFile[] = [];
  const walk = (currentDir: string, currentPrefix: string): void => {
    const entries = readdirSync(currentDir, { withFileTypes: true }).sort((left, right) =>
      compareCodePoint(left.name, right.name),
    );
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (ignoreDirNames?.has(entry.name)) {
          continue;
        }
        walk(join(currentDir, entry.name), `${currentPrefix}${entry.name}/`);
        continue;
      }
      if (entry.isFile() && entry.name.endsWith(".js")) {
        const fullPath = join(currentDir, entry.name);
        results.push({
          relPath: `${currentPrefix}${entry.name}`,
          content: readFileSync(fullPath, "utf8"),
        });
      }
    }
  };
  walk(baseDir, relPrefix);
  return results;
}

function readExtractedBundleFiles(extractedRoot: string): CollectedBundleFiles {
  const nestedAppDir = join(extractedRoot, "Contents", "Resources", "app");
  const appRoot = isExistingDirectory(nestedAppDir) ? nestedAppDir : extractedRoot;

  const webviewAssetsDir = join(appRoot, "webview", "assets");
  const directAssetsDir = join(appRoot, "assets");
  const viteBuildDir = join(appRoot, ".vite", "build");
  const hasViteBuildDir = isExistingDirectory(viteBuildDir);

  let rendererFiles: BundleFile[] = [];
  if (isExistingDirectory(webviewAssetsDir)) {
    rendererFiles = walkJsFilesSorted(webviewAssetsDir, "webview/assets/");
  } else if (isExistingDirectory(directAssetsDir)) {
    rendererFiles = walkJsFilesSorted(directAssetsDir, "assets/");
  } else {
    const inferredPrefix =
      basename(appRoot) === "assets"
        ? basename(dirname(appRoot)) === "webview"
          ? "webview/assets/"
          : "assets/"
        : "";
    rendererFiles = walkJsFilesSorted(appRoot, inferredPrefix, new Set([".vite"]));
  }

  const mainProcessFiles = hasViteBuildDir
    ? walkJsFilesSorted(viteBuildDir, ".vite/build/")
    : [];

  return {
    rendererFiles,
    mainProcessFiles,
    hasViteBuildDir,
    warnings: [],
  };
}

function resetSpecRegexState(spec: TargetSpec): void {
  spec.guardedSignature.lastIndex = 0;
  spec.patchedSignature.lastIndex = 0;
  if (spec.legacyPatchedSignature) {
    spec.legacyPatchedSignature.lastIndex = 0;
  }
}

function addToMapSet(map: Map<string, Set<string>>, key: string, value: string): void {
  let set = map.get(key);
  if (!set) {
    set = new Set<string>();
    map.set(key, set);
  }
  set.add(value);
}

function isRendererPathInterceptedByRuntime(relPath: string): boolean {
  const normalized = relPath.replace(/^\/+/u, "");
  const strippedWebview = normalized.replace(/^webview\//u, "");
  return (
    isRuntimeJavaScriptResource(`app://-/${normalized}`) ||
    isRuntimeJavaScriptResource(`app://-/${strippedWebview}`)
  );
}

function extractEmbeddedPatcherSource(binPath: string): string {
  const cliSource = readFileSync(binPath, "utf8");
  const marker = "const __PATCHER_SOURCE__ = ";
  let startIndex = cliSource.startsWith(marker) ? 0 : -1;
  if (startIndex === -1) {
    const newlineMatchIndex = cliSource.indexOf(`\n${marker}`);
    if (newlineMatchIndex !== -1) {
      startIndex = newlineMatchIndex + 1;
    }
  }
  if (startIndex === -1) {
    throw new Error(`Unable to find __PATCHER_SOURCE__ declaration in ${binPath}.`);
  }
  const literalStart = startIndex + marker.length;
  const lineEndIndex = cliSource.indexOf("\n", literalStart);
  const statement = (
    lineEndIndex === -1 ? cliSource.slice(literalStart) : cliSource.slice(literalStart, lineEndIndex)
  ).trim();
  const jsonLiteral = statement.endsWith(";") ? statement.slice(0, -1) : statement;
  const parsed: unknown = JSON.parse(jsonLiteral);
  if (typeof parsed !== "string") {
    throw new Error(`Extracted __PATCHER_SOURCE__ in ${binPath} is not a JSON string.`);
  }
  return parsed;
}

function compileEmbeddedRuntimePatcher(
  binPath: string,
  policyVersionKey: string,
): (resourcePath: string, body: string) => RuntimePatchResult {
  const embeddedSource = extractEmbeddedPatcherSource(binPath);
  const versionedSource = runtimePatcherSourceForVersion(embeddedSource, policyVersionKey);
  const factory = new Function(
    `${versionedSource}\nreturn applyRuntimePatchesToBody;`,
  ) as () => unknown;
  const patchFunction = factory();
  if (typeof patchFunction !== "function") {
    throw new Error(`Embedded runtime patch engine in ${binPath} is unavailable.`);
  }
  return patchFunction as (resourcePath: string, body: string) => RuntimePatchResult;
}

function findMatchingBraceEnd(source: string, openBraceIndex: number): number {
  if (source[openBraceIndex] !== "{") {
    return -1;
  }
  let depth = 0;
  let quote: "'" | '"' | null = null;
  let inTemplate = false;
  const templateExprBraceDepths: number[] = [];

  for (let index = openBraceIndex; index < source.length; index += 1) {
    const ch = source[index];
    const next = source[index + 1];

    if (quote !== null) {
      if (ch === "\\") {
        index += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (inTemplate) {
      if (ch === "\\") {
        index += 1;
        continue;
      }
      if (ch === "`") {
        inTemplate = false;
        continue;
      }
      if (ch === "$" && next === "{") {
        templateExprBraceDepths.push(depth);
        depth += 1;
        inTemplate = false;
        index += 1;
      }
      continue;
    }

    if (ch === "/" && next === "/") {
      const newlineIndex = source.indexOf("\n", index + 2);
      if (newlineIndex === -1) {
        return -1;
      }
      index = newlineIndex;
      continue;
    }
    if (ch === "/" && next === "*") {
      const closeCommentIndex = source.indexOf("*/", index + 2);
      if (closeCommentIndex === -1) {
        return -1;
      }
      index = closeCommentIndex + 1;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "`") {
      inTemplate = true;
      continue;
    }

    if (ch === "{") {
      depth += 1;
      continue;
    }
    if (ch === "}") {
      depth -= 1;
      if (
        templateExprBraceDepths.length > 0 &&
        templateExprBraceDepths[templateExprBraceDepths.length - 1] === depth
      ) {
        templateExprBraceDepths.pop();
        inTemplate = true;
        continue;
      }
      if (depth === 0) {
        return index;
      }
    }
  }
  return -1;
}

function isMainProcessSchemaCandidate(source: string): boolean {
  return (
    source.includes("preventSleepWhileRunning") &&
    (source.includes("agentAccess:") ||
      source.includes("Whether the machine stays awake while Codex is running") ||
      /\bpreventSleepWhileRunning\s*:\s*[A-Za-z_$][\w$]*\s*\(\s*\{/u.test(source) ||
      /\bpreventSleepWhileRunning\s*:\s*\(\s*0\s*,\s*[A-Za-z_$][\w$]*\.[A-Za-z_$][\w$]*\s*\)\s*\(\s*\{/u.test(
        source,
      ) ||
      /\bkey\s*:\s*[`'"]preventSleepWhileRunning[`'"]/u.test(source))
  );
}

function isMainProcessUpdaterCandidate(source: string): boolean {
  return (
    source.includes("checkForUpdatesInBackground") ||
    /\bsetAutomaticBackgroundDownloadsEnabledForMac\s*(?:=(?![=>])|\([^)]*\)\s*\{)/u.test(source) ||
    /\bscheduleForcedUpdateInstall\s*\(\s*\)\s*\{/u.test(source)
  );
}

function verifyMainProcessFiles(
  mainProcessFiles: BundleFile[],
  requireMainProcess: boolean,
  blockingReasons: string[],
  warnings: string[],
): MainProcessReport {
  const schemaPatchedFiles: string[] = [];
  const schemaAlreadyPatchedFiles: string[] = [];
  const schemaUnpatchedCandidates: string[] = [];
  const updaterPatchedFiles: string[] = [];
  const updaterAlreadyPatchedFiles: string[] = [];
  const updaterUnpatchedCandidates: string[] = [];
  const missingUpdaterSubPatches: MainProcessUpdaterSubPatchFailure[] = [];
  const missingManualMethods: MainProcessManualMethodFailure[] = [];
  const nonDirectChildFiles = new Set<string>();
  const parseFailures: JavaScriptParseFailure[] = [];
  const idempotencyFailures: MainProcessIdempotencyFailure[] = [];

  for (const file of mainProcessFiles) {
    const source = file.content;
    const isDirectChild = DIRECT_VITE_BUILD_FILE_PATTERN.test(file.relPath);
    const isSchemaCandidate = isMainProcessSchemaCandidate(source);
    const isUpdaterCandidate = isMainProcessUpdaterCandidate(source);

    const patchedSchema = patchMainProcessSettingsSchemaSource(source);
    const schemaChanged = patchedSchema !== source;
    const schemaAlreadyPatched =
      !schemaChanged &&
      source.includes("preventSleepWhileRunning:") &&
      source.includes("disableAutomaticUpdates:") &&
      source.includes("Whether automatic update checks and forced installs are disabled");

    if (schemaChanged || schemaAlreadyPatched) {
      const effectiveSchemaSource = schemaChanged ? patchedSchema : source;
      if (schemaChanged) {
        schemaPatchedFiles.push(file.relPath);
      } else {
        schemaAlreadyPatchedFiles.push(file.relPath);
      }
      if (!isDirectChild) {
        nonDirectChildFiles.add(file.relPath);
        blockingReasons.push(
          `Main-process settings schema file "${file.relPath}" is not a direct child of .vite/build/ and will not be matched by the launcher hook.`,
        );
      }
      const schemaDiagnostics = parseJavaScriptSyntaxDiagnostics(
        file.relPath,
        effectiveSchemaSource,
      );
      if (schemaDiagnostics.length > 0) {
        parseFailures.push({ file: file.relPath, diagnostics: schemaDiagnostics });
        blockingReasons.push(
          `Main-process settings schema patch produced syntax error(s) in "${file.relPath}": ${schemaDiagnostics[0].message} (line ${schemaDiagnostics[0].line}, col ${schemaDiagnostics[0].column}).`,
        );
      }
      if (patchMainProcessSettingsSchemaSource(effectiveSchemaSource) !== effectiveSchemaSource) {
        idempotencyFailures.push({ file: file.relPath, kind: "schema" });
        blockingReasons.push(
          `Main-process settings schema patch is not idempotent on "${file.relPath}".`,
        );
      }
    } else if (isSchemaCandidate) {
      schemaUnpatchedCandidates.push(file.relPath);
    }

    const patchedUpdater = patchMainProcessAutomaticUpdateSource(source);
    const updaterChanged = patchedUpdater !== source;
    const updaterAlreadyPatched =
      !updaterChanged && source.includes("codexfastAutomaticUpdateCheck");

    if (updaterChanged || updaterAlreadyPatched) {
      const effectiveUpdaterSource = updaterChanged ? patchedUpdater : source;
      if (updaterChanged) {
        updaterPatchedFiles.push(file.relPath);
      } else {
        updaterAlreadyPatchedFiles.push(file.relPath);
      }
      if (!isDirectChild) {
        nonDirectChildFiles.add(file.relPath);
        blockingReasons.push(
          `Main-process automatic-update file "${file.relPath}" is not a direct child of .vite/build/ and will not be matched by the launcher hook.`,
        );
      }
      const updaterDiagnostics = parseJavaScriptSyntaxDiagnostics(
        file.relPath,
        effectiveUpdaterSource,
      );
      if (updaterDiagnostics.length > 0) {
        parseFailures.push({ file: file.relPath, diagnostics: updaterDiagnostics });
        blockingReasons.push(
          `Main-process automatic-update patch produced syntax error(s) in "${file.relPath}": ${updaterDiagnostics[0].message} (line ${updaterDiagnostics[0].line}, col ${updaterDiagnostics[0].column}).`,
        );
      }
      if (patchMainProcessAutomaticUpdateSource(effectiveUpdaterSource) !== effectiveUpdaterSource) {
        idempotencyFailures.push({ file: file.relPath, kind: "updater" });
        blockingReasons.push(
          `Main-process automatic-update patch is not idempotent on "${file.relPath}".`,
        );
      }

      if (!effectiveUpdaterSource.includes("codexfastAutomaticUpdateCheck")) {
        const message = `Main-process updater file "${file.relPath}" did not receive codexfastAutomaticUpdateCheck wrapper.`;
        missingUpdaterSubPatches.push({
          file: file.relPath,
          subPatch: "codexfastAutomaticUpdateCheck",
          message,
        });
        blockingReasons.push(message);
      }

      if (/\bscheduleForcedUpdateInstall\s*\(\s*\)\s*\{/u.test(source)) {
        const forcedInstallMatches = [
          ...effectiveUpdaterSource.matchAll(/\bscheduleForcedUpdateInstall\s*\(\s*\)\s*\{/gu),
        ];
        const forcedInstallPatched =
          forcedInstallMatches.length > 0 &&
          forcedInstallMatches.every((match, index) => {
            const startIdx = match.index ?? -1;
            if (startIdx < 0) {
              return false;
            }
            const nextMatchIdx =
              index + 1 < forcedInstallMatches.length
                ? (forcedInstallMatches[index + 1].index ?? effectiveUpdaterSource.length)
                : effectiveUpdaterSource.length;
            const openBraceIdx = startIdx + match[0].length - 1;
            const closeBraceIdx = findMatchingBraceEnd(effectiveUpdaterSource, openBraceIdx);
            const windowEnd = Math.min(
              nextMatchIdx,
              closeBraceIdx !== -1 ? closeBraceIdx + 1 : startIdx + 2048,
              startIdx + 2048,
            );
            const methodWindow = effectiveUpdaterSource.slice(startIdx, windowEnd);
            return (
              methodWindow.startsWith("scheduleForcedUpdateInstall(){if((()=>{try{") &&
              methodWindow.includes(
                "this.forcedUpdateTimer&&=(clearTimeout(this.forcedUpdateTimer),null),this.setRelaunchNotice(null);return}this.forcedUpdateTimer&&=",
              )
            );
          });
        if (!forcedInstallPatched) {
          const message = `Main-process updater file "${file.relPath}" contains scheduleForcedUpdateInstall but the forced-install suppression sub-patch did not apply.`;
          missingUpdaterSubPatches.push({
            file: file.relPath,
            subPatch: "scheduleForcedUpdateInstall",
            message,
          });
          blockingReasons.push(message);
        }
      }

      const bgDownloadAssignmentPattern =
        /\bthis\.setAutomaticBackgroundDownloadsEnabledForMac\s*=(?![=>])(?!\s*(?:null|undefined|void\s+0)\s*(?:[,;}\)\n]|$))/gu;
      const sourceBgDownloadMatches = [...source.matchAll(bgDownloadAssignmentPattern)];
      if (sourceBgDownloadMatches.length > 0) {
        const effectiveBgDownloadMatches = [
          ...effectiveUpdaterSource.matchAll(bgDownloadAssignmentPattern),
        ];
        const allBgDownloadSettersPatched =
          effectiveBgDownloadMatches.length > 0 &&
          effectiveBgDownloadMatches.every((match) => {
            const startIdx = match.index ?? -1;
            if (startIdx < 0) {
              return false;
            }
            const headerSlice = effectiveUpdaterSource.slice(startIdx, startIdx + 256);
            const arrowHeaderMatch =
              /^this\.setAutomaticBackgroundDownloadsEnabledForMac\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*\{/u.exec(
                headerSlice,
              );
            if (!arrowHeaderMatch) {
              return false;
            }
            const openBraceIdx = startIdx + arrowHeaderMatch[0].length - 1;
            const closeBraceIdx = findMatchingBraceEnd(effectiveUpdaterSource, openBraceIdx);
            if (closeBraceIdx === -1) {
              return false;
            }
            const setterBody = effectiveUpdaterSource.slice(openBraceIdx, closeBraceIdx + 1);
            return setterBody.includes("codexfastAutomaticUpdateCheck()");
          });
        if (!allBgDownloadSettersPatched) {
          const message = `Main-process updater file "${file.relPath}" contains this.setAutomaticBackgroundDownloadsEnabledForMac assignment but the automatic background downloads gate sub-patch did not apply.`;
          missingUpdaterSubPatches.push({
            file: file.relPath,
            subPatch: "setAutomaticBackgroundDownloadsEnabledForMac",
            message,
          });
          blockingReasons.push(message);
        }
      }

      if (
        /\bcheckForUpdates\s*:/u.test(source) &&
        !/\bcheckForUpdates\s*:/u.test(effectiveUpdaterSource)
      ) {
        const message = `Main-process updater patch broke manual checkForUpdates method in "${file.relPath}".`;
        missingManualMethods.push({
          file: file.relPath,
          method: "checkForUpdates",
          message,
        });
        blockingReasons.push(message);
      }
      if (
        /\binstallUpdatesIfAvailable\s*:/u.test(source) &&
        !/\binstallUpdatesIfAvailable\s*:/u.test(effectiveUpdaterSource)
      ) {
        const message = `Main-process updater patch broke manual installUpdatesIfAvailable method in "${file.relPath}".`;
        missingManualMethods.push({
          file: file.relPath,
          method: "installUpdatesIfAvailable",
          message,
        });
        blockingReasons.push(message);
      }

      if (schemaChanged && updaterChanged) {
        const combinedPatched = patchMainProcessAutomaticUpdateSource(patchedSchema);
        const combinedDiagnostics = parseJavaScriptSyntaxDiagnostics(file.relPath, combinedPatched);
        if (combinedDiagnostics.length > 0) {
          parseFailures.push({ file: file.relPath, diagnostics: combinedDiagnostics });
          blockingReasons.push(
            `Combined main-process schema+updater patch produced syntax error(s) in "${file.relPath}": ${combinedDiagnostics[0].message}.`,
          );
        }
        if (
          patchMainProcessSettingsSchemaSource(combinedPatched) !== combinedPatched ||
          patchMainProcessAutomaticUpdateSource(combinedPatched) !== combinedPatched
        ) {
          idempotencyFailures.push({ file: file.relPath, kind: "updater" });
          blockingReasons.push(
            `Combined main-process schema+updater patch is not idempotent on "${file.relPath}".`,
          );
        }
      }
    } else if (isUpdaterCandidate) {
      updaterUnpatchedCandidates.push(file.relPath);
    }
  }

  if (requireMainProcess) {
    if (mainProcessFiles.length === 0) {
      blockingReasons.push("No main-process JavaScript files found under .vite/build/.");
    } else {
      if (schemaPatchedFiles.length === 0 && schemaAlreadyPatchedFiles.length === 0) {
        blockingReasons.push("Main-process settings schema patch matched 0 files under .vite/build/.");
      }
      if (schemaUnpatchedCandidates.length > 0) {
        blockingReasons.push(
          `Unpatched main-process settings schema candidate(s): ${schemaUnpatchedCandidates.join(", ")}.`,
        );
      }
      if (updaterPatchedFiles.length === 0 && updaterAlreadyPatchedFiles.length === 0) {
        blockingReasons.push("Main-process automatic-update patch matched 0 files under .vite/build/.");
      }
      if (updaterUnpatchedCandidates.length > 0) {
        blockingReasons.push(
          `Unpatched main-process automatic-update candidate(s): ${updaterUnpatchedCandidates.join(", ")}.`,
        );
      }
    }
  } else {
    warnings.push(
      "Main-process .vite/build directory was not found in extracted input; main-process settings schema and automatic-update hooks were not verified.",
    );
  }

  return {
    checked: requireMainProcess,
    fileCount: mainProcessFiles.length,
    schemaPatchedFiles,
    schemaAlreadyPatchedFiles,
    schemaUnpatchedCandidates,
    updaterPatchedFiles,
    updaterAlreadyPatchedFiles,
    updaterUnpatchedCandidates,
    missingUpdaterSubPatches,
    missingManualMethods,
    nonDirectChildFiles: [...nonDirectChildFiles],
    parseFailures,
    idempotencyFailures,
  };
}

function classifyRendererRequirement(
  label: string,
  hasActiveSpecs: boolean,
  requireIntelligenceSpeedMenu: boolean,
): TargetRequirement {
  if (!hasActiveSpecs) {
    return "skipped-by-policy";
  }
  if (REQUIRED_MODERN_RENDERER_LABELS.has(label)) {
    return "required";
  }
  if (label === INTELLIGENCE_SPEED_MENU_LABEL && requireIntelligenceSpeedMenu) {
    return "required";
  }
  if (OPTIONAL_IF_ABSENT_RENDERER_LABELS.has(label)) {
    return "optional-if-absent";
  }
  return "advisory";
}

function missingPostInstallCompositeSubSteps(matchedSpecIds: Set<string>): string[] {
  const missing: string[] = [];
  if (!matchedSpecIds.has("plugin-post-install-app-connect-fallback-26601")) {
    missing.push("plugin-post-install-app-connect-fallback-26601");
  }
  if (!matchedSpecIds.has("plugin-post-install-app-connect-flow-26601")) {
    missing.push("plugin-post-install-app-connect-flow-26601");
  }
  if (!matchedSpecIds.has("plugin-post-install-app-connect-apps-26601")) {
    missing.push("plugin-post-install-app-connect-apps-26601");
  }
  if (
    !matchedSpecIds.has("plugin-post-install-app-connect-auto-open-26601") &&
    !matchedSpecIds.has("plugin-post-install-app-connect-auto-open-callback-26616")
  ) {
    missing.push(
      "plugin-post-install-app-connect-auto-open-26601|plugin-post-install-app-connect-auto-open-callback-26616",
    );
  }
  return missing;
}

export function verifyBundleAdaptation(
  options: VerifyBundleAdaptationOptions,
): BundleAdaptationReport {
  const absoluteInput = resolve(options.inputPath);
  const sourceKind = detectSourceKind(absoluteInput);

  const explicitAppBundlePath = options.appBundlePath ? resolve(options.appBundlePath) : null;
  if (explicitAppBundlePath) {
    if (!existsSync(explicitAppBundlePath)) {
      throw new Error(`App bundle path does not exist: ${explicitAppBundlePath}`);
    }
    if (!isExistingDirectory(explicitAppBundlePath)) {
      throw new Error(`App bundle path is not a directory: ${explicitAppBundlePath}`);
    }
    const hasBundleContents =
      isExistingFile(join(explicitAppBundlePath, "Contents", "Info.plist")) ||
      isExistingFile(join(explicitAppBundlePath, "Contents", "Resources", "app.asar")) ||
      isExistingDirectory(join(explicitAppBundlePath, "Contents", "Resources", "app"));
    if (!hasBundleContents) {
      throw new Error(
        `Invalid app bundle "${explicitAppBundlePath}": expected Contents/Info.plist or Contents/Resources/app.asar.`,
      );
    }
  }
  const bundleDirForMeta =
    explicitAppBundlePath ?? (sourceKind === "app-bundle" ? absoluteInput : null);

  const infoPlistCandidatePath = bundleDirForMeta
    ? join(bundleDirForMeta, "Contents", "Info.plist")
    : null;
  const infoPlistPath =
    infoPlistCandidatePath && isExistingFile(infoPlistCandidatePath)
      ? infoPlistCandidatePath
      : null;

  const bundleAsarCandidate = bundleDirForMeta
    ? join(bundleDirForMeta, "Contents", "Resources", "app.asar")
    : null;
  const appAsarPath =
    bundleAsarCandidate && isExistingFile(bundleAsarCandidate)
      ? bundleAsarCandidate
      : sourceKind === "asar" && isExistingFile(absoluteInput)
        ? absoluteInput
        : null;

  const readSha256IfFile = (filePath: string | null): string | null =>
    filePath && isExistingFile(filePath) ? sha256File(filePath) : null;

  const infoPlistSha256Before = readSha256IfFile(infoPlistPath);
  const appAsarSha256Before = readSha256IfFile(appAsarPath);

  const metadata = bundleDirForMeta ? readBundleMetadata(bundleDirForMeta) : null;

  const explicitVersionKey = options.versionKey?.trim() || null;
  const metadataVersionKey =
    metadata?.version && metadata.build ? `${metadata.version}+${metadata.build}` : null;
  const detectedVersionKey = explicitVersionKey ?? metadataVersionKey;

  const whitelistStatus: WhitelistStatus = !detectedVersionKey
    ? "unknown"
    : Object.prototype.hasOwnProperty.call(SUPPORTED_APP_VERSIONS, detectedVersionKey)
      ? "supported"
      : "unsupported";

  const explicitPolicyVersionKey = options.policyVersionKey?.trim() || null;
  let policyVersionKey: string;
  let policyFallbackUsed: boolean;
  if (explicitPolicyVersionKey) {
    policyVersionKey = explicitPolicyVersionKey;
    policyFallbackUsed = false;
  } else if (whitelistStatus === "supported" && detectedVersionKey) {
    policyVersionKey = detectedVersionKey;
    policyFallbackUsed = false;
  } else {
    policyVersionKey = latestSupportedVersionKey();
    policyFallbackUsed = true;
  }

  let collectedFiles: CollectedBundleFiles;
  if (sourceKind === "asar") {
    collectedFiles = readAsarBundleFiles(absoluteInput);
  } else if (sourceKind === "app-bundle") {
    const bundleAsar = join(absoluteInput, "Contents", "Resources", "app.asar");
    if (isExistingFile(bundleAsar)) {
      collectedFiles = readAsarBundleFiles(bundleAsar);
    } else {
      collectedFiles = readExtractedBundleFiles(join(absoluteInput, "Contents", "Resources", "app"));
    }
  } else {
    collectedFiles = readExtractedBundleFiles(absoluteInput);
  }

  const blockingReasons: string[] = [];
  const warnings: string[] = [...collectedFiles.warnings];

  if (metadata?.bundleIdentifier && metadata.bundleIdentifier !== "com.openai.codex") {
    warnings.push(
      `Unexpected CFBundleIdentifier "${metadata.bundleIdentifier}" (expected "com.openai.codex").`,
    );
  }

  if (
    explicitPolicyVersionKey &&
    !Object.prototype.hasOwnProperty.call(SUPPORTED_APP_VERSIONS, explicitPolicyVersionKey)
  ) {
    warnings.push(
      `Explicit --policy-version "${explicitPolicyVersionKey}" is not in SUPPORTED_APP_VERSIONS; runtimePatchNoPluginTargetsVersionKeys is an exact-key set, so legacy Plugins targets remain active for an unwhitelisted --policy-version.`,
    );
  }

  const shouldSkipSpec = createVersionTargetSkipPredicate(policyVersionKey);
  const activeSpecs: TargetSpec[] = [];
  const orderedLabels: string[] = [];
  const specsByLabel = new Map<string, TargetSpec[]>();
  for (const spec of TARGET_SPECS) {
    if (!shouldSkipSpec(spec)) {
      activeSpecs.push(spec);
    }
    let list = specsByLabel.get(spec.label);
    if (!list) {
      list = [];
      specsByLabel.set(spec.label, list);
      orderedLabels.push(spec.label);
    }
    list.push(spec);
  }

  const labelMatchedSpecIds = new Map<string, Set<string>>();
  const labelPatchedFiles = new Map<string, Set<string>>();
  const labelAlreadyPatchedFiles = new Map<string, Set<string>>();
  const labelNeedleFiles = new Map<string, Set<string>>();
  const labelUninterceptedFiles = new Map<string, Set<string>>();
  const labelErrors = new Map<string, Set<string>>();

  const rendererFileErrors: RendererFileError[] = [];
  const rendererParseFailures: JavaScriptParseFailure[] = [];
  const rendererIdempotencyFailures: RendererIdempotencyFailure[] = [];
  const binPatcherParityMismatches: BinPatcherParityMismatch[] = [];
  const binPatcherParityChecked = Boolean(options.binPath);

  let compiledBinPatcher: ((resourcePath: string, body: string) => RuntimePatchResult) | null =
    null;
  if (options.binPath) {
    try {
      compiledBinPatcher = compileEmbeddedRuntimePatcher(resolve(options.binPath), policyVersionKey);
    } catch (error) {
      const reason = `Failed to load embedded runtime patcher from ${options.binPath}: ${error instanceof Error ? error.message : String(error)}`;
      binPatcherParityMismatches.push({ file: options.binPath, reason });
      blockingReasons.push(reason);
    }
  }

  if (collectedFiles.rendererFiles.length === 0) {
    blockingReasons.push("No renderer JavaScript files found in bundle input.");
  }

  for (const file of collectedFiles.rendererFiles) {
    let pass1Content = file.content;
    let pass1HadError = false;
    const pass1MatchedLabels = new Set<string>();
    const filePostInstallMatchedSpecIds = new Set<string>();

    for (const spec of activeSpecs) {
      if (file.content.includes(spec.needle)) {
        addToMapSet(labelNeedleFiles, spec.label, file.relPath);
      }

      resetSpecRegexState(spec);
      const match = inspectSpec(pass1Content, spec);
      if (!match) {
        continue;
      }

      pass1MatchedLabels.add(spec.label);

      try {
        if (match.guarded) {
          resetSpecRegexState(spec);
          pass1Content = replaceContent(pass1Content, spec.guardedSignature, spec.applyReplacement);
          addToMapSet(labelMatchedSpecIds, spec.label, spec.id);
          addToMapSet(labelPatchedFiles, spec.label, file.relPath);
          if (spec.label === POST_INSTALL_APP_CONNECT_LABEL) {
            filePostInstallMatchedSpecIds.add(spec.id);
          }
          continue;
        }
        if (match.legacyPatched) {
          resetSpecRegexState(spec);
          pass1Content = replaceContentOrThrow(
            pass1Content,
            spec.legacyPatchedSignature,
            spec.normalizeReplacement,
            spec.label,
          );
          addToMapSet(labelMatchedSpecIds, spec.label, spec.id);
          addToMapSet(labelPatchedFiles, spec.label, file.relPath);
          if (spec.label === POST_INSTALL_APP_CONNECT_LABEL) {
            filePostInstallMatchedSpecIds.add(spec.id);
          }
          continue;
        }
        if (match.patched) {
          addToMapSet(labelMatchedSpecIds, spec.label, spec.id);
          addToMapSet(labelAlreadyPatchedFiles, spec.label, file.relPath);
          if (spec.label === POST_INSTALL_APP_CONNECT_LABEL) {
            filePostInstallMatchedSpecIds.add(spec.id);
          }
        }
      } catch (error) {
        pass1HadError = true;
        const message = error instanceof Error ? error.message : String(error);
        rendererFileErrors.push({
          file: file.relPath,
          specId: spec.id,
          label: spec.label,
          message,
        });
        addToMapSet(labelErrors, spec.label, `${file.relPath} (${spec.id}): ${message}`);
        blockingReasons.push(
          `Renderer patch callback failed in "${file.relPath}" for "${spec.label}" (${spec.id}): ${message}`,
        );
      }
    }

    if (filePostInstallMatchedSpecIds.size > 0) {
      const missingSteps = missingPostInstallCompositeSubSteps(filePostInstallMatchedSpecIds);
      if (missingSteps.length > 0) {
        const message = `Composite target "${POST_INSTALL_APP_CONNECT_LABEL}" matched partially in "${file.relPath}"; missing sub-steps: ${missingSteps.join(", ")}.`;
        addToMapSet(labelErrors, POST_INSTALL_APP_CONNECT_LABEL, message);
        blockingReasons.push(message);
      }
    }

    const fileMatchedOrChanged = pass1MatchedLabels.size > 0 || pass1Content !== file.content;
    if (fileMatchedOrChanged) {
      if (!isRendererPathInterceptedByRuntime(file.relPath)) {
        for (const label of pass1MatchedLabels) {
          addToMapSet(labelUninterceptedFiles, label, file.relPath);
        }
        blockingReasons.push(
          `Runtime URL interception mismatch: matched renderer file "${file.relPath}" (${[...pass1MatchedLabels].join(", ")}) is not intercepted by isRuntimeJavaScriptResource.`,
        );
      }

      if (!pass1HadError) {
        const syntaxDiagnostics = parseJavaScriptSyntaxDiagnostics(file.relPath, pass1Content);
        if (syntaxDiagnostics.length > 0) {
          rendererParseFailures.push({ file: file.relPath, diagnostics: syntaxDiagnostics });
          blockingReasons.push(
            `Renderer patch produced JavaScript syntax error(s) in "${file.relPath}": ${syntaxDiagnostics[0].message} (line ${syntaxDiagnostics[0].line}, col ${syntaxDiagnostics[0].column}).`,
          );
        }

        let pass2Content = pass1Content;
        const pass2PatchedSpecIds: string[] = [];
        let pass2Error: string | null = null;
        for (const spec of activeSpecs) {
          resetSpecRegexState(spec);
          const match = inspectSpec(pass2Content, spec);
          if (!match) {
            continue;
          }
          try {
            if (match.guarded) {
              resetSpecRegexState(spec);
              pass2Content = replaceContent(
                pass2Content,
                spec.guardedSignature,
                spec.applyReplacement,
              );
              pass2PatchedSpecIds.push(spec.id);
              continue;
            }
            if (match.legacyPatched) {
              resetSpecRegexState(spec);
              pass2Content = replaceContentOrThrow(
                pass2Content,
                spec.legacyPatchedSignature,
                spec.normalizeReplacement,
                spec.label,
              );
              pass2PatchedSpecIds.push(spec.id);
            }
          } catch (error) {
            pass2Error = error instanceof Error ? error.message : String(error);
            break;
          }
        }

        if (pass2Error !== null || pass2Content !== pass1Content || pass2PatchedSpecIds.length > 0) {
          rendererIdempotencyFailures.push({
            file: file.relPath,
            secondPassSpecIds: pass2PatchedSpecIds,
            contentChanged: pass2Content !== pass1Content,
            error: pass2Error,
          });
          blockingReasons.push(
            `Renderer patch is not idempotent on "${file.relPath}" (second-pass specs: ${pass2PatchedSpecIds.join(", ") || "none"}${pass2Error ? `, error: ${pass2Error}` : ""}).`,
          );
        }
      }
    }

    if (compiledBinPatcher && !pass1HadError) {
      try {
        const binResult = compiledBinPatcher(`app://-/${file.relPath}`, file.content);
        if (binResult.content !== pass1Content) {
          const reason = `Embedded bin/codexfast patcher output diverged from src/ simulation on "${file.relPath}".`;
          binPatcherParityMismatches.push({ file: file.relPath, reason });
          blockingReasons.push(reason);
        }
      } catch (error) {
        const reason = `Embedded bin/codexfast patcher threw on "${file.relPath}": ${error instanceof Error ? error.message : String(error)}`;
        binPatcherParityMismatches.push({ file: file.relPath, reason });
        blockingReasons.push(reason);
      }
    }
  }

  const requireIntelligenceSpeedMenu = options.requireIntelligenceSpeedMenu === true;
  const rendererTargets: RendererTargetReport[] = [];

  for (const label of orderedLabels) {
    const labelSpecs = specsByLabel.get(label) ?? [];
    const activeSpecIds = labelSpecs.filter((spec) => !shouldSkipSpec(spec)).map((spec) => spec.id);
    const skippedSpecIds = labelSpecs.filter((spec) => shouldSkipSpec(spec)).map((spec) => spec.id);
    const requirement = classifyRendererRequirement(
      label,
      activeSpecIds.length > 0,
      requireIntelligenceSpeedMenu,
    );

    if (requirement === "skipped-by-policy") {
      rendererTargets.push({
        label,
        requirement,
        status: "skipped-by-policy",
        matchedSpecIds: [],
        activeSpecIds,
        skippedSpecIds,
        patchedFiles: [],
        alreadyPatchedFiles: [],
        needleFiles: [],
        uninterceptedFiles: [],
        errors: [],
      });
      continue;
    }

    const matchedSpecIdSet = labelMatchedSpecIds.get(label) ?? new Set<string>();
    const matchedSpecIds = [...matchedSpecIdSet];
    const patchedFiles = [...(labelPatchedFiles.get(label) ?? [])];
    const alreadyPatchedFiles = [...(labelAlreadyPatchedFiles.get(label) ?? [])];
    const needleFiles = [...(labelNeedleFiles.get(label) ?? [])];
    const uninterceptedFiles = [...(labelUninterceptedFiles.get(label) ?? [])];
    const errors = [...(labelErrors.get(label) ?? [])];

    let status: RendererTargetStatus;
    if (errors.length > 0) {
      status = "error";
    } else if (patchedFiles.length > 0) {
      status = "patched";
    } else if (alreadyPatchedFiles.length > 0) {
      status = "already-patched";
    } else if (needleFiles.length > 0) {
      status = "needle-only";
    } else {
      status = "missing";
    }

    if (requirement === "required") {
      if (status === "needle-only") {
        blockingReasons.push(
          `Required renderer target "${label}" found needle(s) in ${needleFiles.join(", ")} but matched no signature.`,
        );
      } else if (status === "missing") {
        blockingReasons.push(
          `Required renderer target "${label}" was not found in any renderer JavaScript file.`,
        );
      }
    } else if (requirement === "optional-if-absent") {
      if (status === "needle-only") {
        blockingReasons.push(
          `Renderer target "${label}" found needle(s) in ${needleFiles.join(", ")} but matched no signature.`,
        );
      } else if (status === "missing") {
        warnings.push(
          `Optional-if-absent renderer target "${label}" matched 0 needles and 0 signatures; manually confirm whether this Codex build intentionally omits the General Settings prevent-sleep row (as in 26.810.52044) before whitelisting.`,
        );
      }
    } else if (requirement === "advisory" && status === "needle-only") {
      warnings.push(
        `Advisory renderer target "${label}" found needle(s) in ${needleFiles.join(", ")} without matching an active signature.`,
      );
    }

    rendererTargets.push({
      label,
      requirement,
      status,
      matchedSpecIds,
      activeSpecIds,
      skippedSpecIds,
      patchedFiles,
      alreadyPatchedFiles,
      needleFiles,
      uninterceptedFiles,
      errors,
    });
  }

  const requireMainProcess =
    collectedFiles.hasViteBuildDir ||
    collectedFiles.mainProcessFiles.length > 0 ||
    sourceKind === "app-bundle" ||
    sourceKind === "asar";
  const mainProcess = verifyMainProcessFiles(
    collectedFiles.mainProcessFiles,
    requireMainProcess,
    blockingReasons,
    warnings,
  );

  const infoPlistSha256After = readSha256IfFile(infoPlistPath);
  const appAsarSha256After = readSha256IfFile(appAsarPath);

  let integrity: BundleIntegrityReport | null = null;
  if (infoPlistSha256Before !== null || appAsarSha256Before !== null) {
    const unchanged =
      infoPlistSha256Before === infoPlistSha256After &&
      appAsarSha256Before === appAsarSha256After;
    integrity = {
      infoPlistPath,
      infoPlistSha256Before,
      infoPlistSha256After,
      appAsarPath,
      appAsarSha256Before,
      appAsarSha256After,
      unchanged,
    };
    if (!unchanged) {
      blockingReasons.push(
        "Read-only integrity check failed: Info.plist or app.asar SHA-256 changed during verification.",
      );
    }
  }

  const verdict: AdaptationVerdict =
    blockingReasons.length === 0 ? "ready-for-adaptation" : "needs-signature-update";

  return {
    verdict,
    sourceKind,
    inputPath: absoluteInput,
    appBundlePath: bundleDirForMeta,
    metadata,
    detectedVersionKey,
    whitelistStatus,
    policyVersionKey,
    policyFallbackUsed,
    rendererFileCount: collectedFiles.rendererFiles.length,
    rendererTargets,
    rendererFileErrors,
    rendererParseFailures,
    rendererIdempotencyFailures,
    binPatcherParityChecked,
    binPatcherParityMismatches,
    mainProcess,
    integrity,
    blockingReasons,
    warnings,
    validationBoundary: VALIDATION_BOUNDARY,
  };
}

export function formatBundleAdaptationReport(report: BundleAdaptationReport): string {
  const lines: string[] = [];
  lines.push("codexfast Bundle Adaptation Verification");
  lines.push("========================================");
  lines.push(`Verdict:           ${report.verdict}`);
  lines.push(`Source kind:       ${report.sourceKind}`);
  lines.push(`Input path:        ${report.inputPath}`);
  if (report.appBundlePath) {
    lines.push(`App bundle path:   ${report.appBundlePath}`);
  }
  lines.push(`Detected version:  ${report.detectedVersionKey ?? "unknown"}`);
  lines.push(`Whitelist status:  ${report.whitelistStatus}`);
  lines.push(
    `Policy version:    ${report.policyVersionKey}${report.policyFallbackUsed ? " (fallback to latest supported)" : ""}`,
  );
  if (report.metadata) {
    if (report.metadata.bundleIdentifier) {
      lines.push(`Bundle ID:         ${report.metadata.bundleIdentifier}`);
    }
    if (report.metadata.executablePath) {
      lines.push(`Executable:        ${report.metadata.executablePath}`);
    }
  }

  lines.push("");
  lines.push(`Renderer targets (${report.rendererFileCount} JS files scanned):`);
  for (const target of report.rendererTargets) {
    const details: string[] = [];
    if (target.matchedSpecIds.length > 0) {
      details.push(`specs=[${target.matchedSpecIds.join(", ")}]`);
    }
    if (target.patchedFiles.length > 0) {
      details.push(`files=[${target.patchedFiles.join(", ")}]`);
    } else if (target.alreadyPatchedFiles.length > 0) {
      details.push(`already-patched=[${target.alreadyPatchedFiles.join(", ")}]`);
    } else if (target.needleFiles.length > 0) {
      details.push(`needles=[${target.needleFiles.join(", ")}]`);
    }
    if (target.uninterceptedFiles.length > 0) {
      details.push(`unintercepted=[${target.uninterceptedFiles.join(", ")}]`);
    }
    if (target.errors.length > 0) {
      details.push(`errors=[${target.errors.join("; ")}]`);
    }
    lines.push(
      `  ${target.status.padEnd(18)} ${target.requirement.padEnd(19)} ${target.label}${details.length > 0 ? ` — ${details.join(" ")}` : ""}`,
    );
  }

  lines.push("");
  lines.push(
    `Renderer checks:   parseFailures=${report.rendererParseFailures.length}, idempotencyFailures=${report.rendererIdempotencyFailures.length}, fileErrors=${report.rendererFileErrors.length}`,
  );
  if (report.binPatcherParityChecked) {
    lines.push(
      `bin/codexfast:     parity=${report.binPatcherParityMismatches.length === 0 ? "ok" : `FAILED (${report.binPatcherParityMismatches.length} mismatches)`}`,
    );
  }

  lines.push("");
  lines.push(
    `Main-process .vite/build (${report.mainProcess.checked ? `${report.mainProcess.fileCount} JS files` : "not checked"}):`,
  );
  lines.push(
    `  Schema patched:          ${report.mainProcess.schemaPatchedFiles.length > 0 ? report.mainProcess.schemaPatchedFiles.join(", ") : "none"}`,
  );
  if (report.mainProcess.schemaAlreadyPatchedFiles.length > 0) {
    lines.push(
      `  Schema already patched:  ${report.mainProcess.schemaAlreadyPatchedFiles.join(", ")}`,
    );
  }
  lines.push(
    `  Schema unpatched cand.:  ${report.mainProcess.schemaUnpatchedCandidates.length > 0 ? report.mainProcess.schemaUnpatchedCandidates.join(", ") : "none"}`,
  );
  lines.push(
    `  Updater patched:         ${report.mainProcess.updaterPatchedFiles.length > 0 ? report.mainProcess.updaterPatchedFiles.join(", ") : "none"}`,
  );
  if (report.mainProcess.updaterAlreadyPatchedFiles.length > 0) {
    lines.push(
      `  Updater already patched: ${report.mainProcess.updaterAlreadyPatchedFiles.join(", ")}`,
    );
  }
  lines.push(
    `  Updater unpatched cand.: ${report.mainProcess.updaterUnpatchedCandidates.length > 0 ? report.mainProcess.updaterUnpatchedCandidates.join(", ") : "none"}`,
  );
  lines.push(
    `  Missing updater sub-p.:  ${report.mainProcess.missingUpdaterSubPatches.length > 0 ? report.mainProcess.missingUpdaterSubPatches.map((item) => `${item.file}:${item.subPatch}`).join(", ") : "none"}`,
  );
  lines.push(
    `  Missing manual methods:  ${report.mainProcess.missingManualMethods.length > 0 ? report.mainProcess.missingManualMethods.map((item) => `${item.file}:${item.method}`).join(", ") : "none"}`,
  );

  if (report.integrity) {
    lines.push("");
    lines.push(`Read-only bundle integrity (unchanged=${String(report.integrity.unchanged)}):`);
    if (report.integrity.infoPlistSha256Before !== null || report.integrity.infoPlistSha256After !== null) {
      if (report.integrity.infoPlistSha256Before === report.integrity.infoPlistSha256After) {
        lines.push(`  Info.plist SHA-256: ${report.integrity.infoPlistSha256Before ?? "missing"}`);
      } else {
        lines.push(
          `  Info.plist SHA-256: before=${report.integrity.infoPlistSha256Before ?? "missing"} after=${report.integrity.infoPlistSha256After ?? "missing"}`,
        );
      }
    }
    if (report.integrity.appAsarSha256Before !== null || report.integrity.appAsarSha256After !== null) {
      if (report.integrity.appAsarSha256Before === report.integrity.appAsarSha256After) {
        lines.push(`  app.asar   SHA-256: ${report.integrity.appAsarSha256Before ?? "missing"}`);
      } else {
        lines.push(
          `  app.asar   SHA-256: before=${report.integrity.appAsarSha256Before ?? "missing"} after=${report.integrity.appAsarSha256After ?? "missing"}`,
        );
      }
    }
  }

  if (report.blockingReasons.length > 0) {
    lines.push("");
    lines.push("Blocking reasons:");
    for (const reason of report.blockingReasons) {
      lines.push(`  - ${reason}`);
    }
  }

  if (report.warnings.length > 0) {
    lines.push("");
    lines.push("Warnings:");
    for (const warning of report.warnings) {
      lines.push(`  - ${warning}`);
    }
  }

  lines.push("");
  lines.push("Validation boundary:");
  lines.push(`  ${report.validationBoundary}`);

  lines.push("");
  lines.push("Next steps:");
  if (report.verdict === "ready-for-adaptation") {
    lines.push(
      "  1. Follow docs/version-adaptation-playbook.md to update version whitelist/policy sets, tests, and bundle notes.",
    );
    lines.push(
      "  2. Run the manual live UI checks in docs/real-app-validation.md on the installed app before claiming live UI support.",
    );
  } else {
    lines.push(
      "  1. Inspect each blocking reason above and update the drifted renderer/main-process signature(s) or runtime interception rules.",
    );
    lines.push(
      "  2. Re-run bundle adaptation verification until verdict is ready-for-adaptation, then follow docs/version-adaptation-playbook.md and docs/real-app-validation.md.",
    );
  }

  return `${lines.join("\n")}\n`;
}
