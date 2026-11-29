import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { assertContains, fail } from "../helpers/assertions.mts";
import {
  formatBundleAdaptationReport,
  latestSupportedVersionKey,
  parseJavaScriptSyntaxDiagnostics,
  verifyBundleAdaptation,
  type BundleAdaptationReport,
} from "../../scripts/bundle-adaptation.mts";

type AsarFileEntry = {
  size: number;
  offset?: string;
  unpacked?: boolean;
};

type AsarDirectoryEntry = {
  files: Record<string, AsarEntry>;
};

type AsarEntry = AsarFileEntry | AsarDirectoryEntry;

const CANDIDATE_APP_VERSION = "26.830.10000";
const CANDIDATE_APP_BUILD = "7500";
const CANDIDATE_VERSION_KEY = `${CANDIDATE_APP_VERSION}+${CANDIDATE_APP_BUILD}`;

const MODERN_RENDERER_LABELS = [
  "Speed setting",
  "Speed service tier allowance",
  "Speed service tier request allowance",
  "Speed service tier conversation fallback",
  "Fast slash command",
  "Disable automatic updates schema",
  "Disable automatic updates setting",
] as const;

const APP_INITIAL_FILENAME = "webview/assets/app-initial-Test1234.js";
const GENERAL_SETTINGS_FILENAME = "webview/assets/general-settings-Test5678.js";
const MAIN_SCHEMA_SRC_FILENAME = ".vite/build/src-TestSchema.js";
const MAIN_SCHEMA_WORKER_FILENAME = ".vite/build/worker.js";
const MAIN_BOOTSTRAP_READER_FILENAME = ".vite/build/early-bootstrap-reader.js";
const MAIN_BOOTSTRAP_BRIDGE_FILENAME = ".vite/build/early-bootstrap-bridge.js";
const MAIN_UPDATER_FILENAME = ".vite/build/window-all-closed-TestUpd.js";

const SPEED_ALLOWANCE_SNIPPET =
  "function useServiceTierAllowed(e){let t=(0,k.c)(6),n=m(d),r=e?.hostId??n,i=S(r),a=i?.authMethod===`chatgpt`,o=i?.authMethod??null,s;t[0]!==r||t[1]!==o?(s={authMethod:o,hostId:r},t[0]=r,t[1]=o,t[2]=s):s=t[2];let{data:c,isPending:l}=h(x,s),u=!!i?.isLoading||a&&l,f=a&&!u&&c!=null&&c?.requirements?.featureRequirements?.fast_mode!==!1,p;return t[3]!==u||t[4]!==f?(p={isServiceTierAllowed:f,isLoading:u},t[3]=u,t[4]=f,t[5]=p):p=t[5],p}";

const SPEED_REQUEST_ALLOWANCE_26810_SNIPPET = [
  "const requestTierErrorMessage=`Failed to read service tier for request`;",
  "async function YHr(e,t){let n=await KHr(e,t);if(n!==`chatgpt`)return!1;let r=await N2t(e,t,{priority:`critical`});return e.query.setData(rx,{authMethod:n,hostId:t},r),r.requirements?.featureRequirements?.fast_mode!==!1}",
].join("\n");

const SPEED_CONVERSATION_FALLBACK_26707_SNIPPET =
  "function Kse(e,t,n,r){let i=(0,Cb.c)(41),a=$i(tt),o=yd(e),s;i[0]===o.hostId?s=i[1]:(s={hostId:o.hostId},i[0]=o.hostId,i[1]=s);let{data:c,isLoading:l}=cy(s),u=yi(qp,e),d=yi(wb,e),f=wc(o.hostId)?.authMethod??null,p;i[2]!==o.hostId||i[3]!==f?(p={authMethod:f,hostId:o.hostId},i[2]=o.hostId,i[3]=f,i[4]=p):p=i[4];let{data:m,isPending:h}=yi(Qa,p),g=Hse(o.hostId),_=Use(o.hostId,g.activeProfileForWrite),v;i[5]===o.hostId?v=i[6]:(v={hostId:o.hostId},i[5]=o.hostId,i[6]=v);let{isServiceTierAllowed:y}=Ey(v),b,x,S,C,w,T,E;if(i[7]!==m?.requirements?.models?.newThread||i[8]!==e||i[9]!==n||i[10]!==o.hostId||i[11]!==h||i[12]!==l||i[13]!==r||i[14]!==y||i[15]!==u||i[16]!==d||i[17]!==c?.models||i[18]!==t.isLoading||i[19]!==t.model||i[20]!==a||i[21]!==_||i[22]!==g.isLoading||i[23]!==g.serviceTier){let s=gy(c?.models,t.model),f=m?.requirements?.models?.newThread,p=e==null&&r&&f!=null,v=p?f.serviceTier:null,D=v!=null,O=e==null&&n!=null?n.value:D?jd(v):g.serviceTier,k=e!=null&&u?.serviceTier!==void 0?u.serviceTier:e!=null&&d!==void 0?d:O;S=e!=null&&(u?.serviceTier!==void 0||d!==void 0)?y?k:null:Iee(s,k,y),x=S==null?null:tne(s,S);let A=_u(S??null);b=t.isLoading||l||g.isLoading||e==null&&h,C=async(t,n)=>{},T=p,E=o.hostId,w=Bf(s),i[7]=m?.requirements?.models?.newThread}else b=i[24],x=i[25],S=i[26],C=i[27],w=i[28],T=i[29],E=i[30];let D;i[31]!==b||i[32]!==x||i[33]!==S||i[34]!==w?(D={availableOptions:w,isLoading:b,selectedServiceTier:x,serviceTierForRequest:S},i[31]=b,i[32]=x,i[33]=S,i[34]=w,i[35]=D):D=i[35];return D}";

const FAST_SLASH_COMMAND_SNIPPET =
  "function createSpeedSlashCommand(l,u,d,n,c,m,h){const k=`composer.speedSlashCommand.disableDescription`;let g={id:l,title:u,description:d,requiresEmptyComposer:!1,enabled:n,Icon:c,onSelect:m,dependencies:h};return[k,g]}";

const RENDERER_SETTINGS_SCHEMA_SNIPPET =
  "export const desktopSettingsSchema={localeOverride:K({agentAccess:`read-write`,default:null,description:`Explicit locale override`,key:`localeOverride`,schema:BS}),preventSleepWhileRunning:K({agentAccess:`read-write`,default:!1,description:`Whether the machine stays awake while Codex is running`,key:`preventSleepWhileRunning`,schema:RS}),keepRemoteControlAwakeWhilePluggedIn:K({agentAccess:`read-write`,default:!1,description:`Whether remote control keeps this computer awake while plugged in`,key:`keepRemoteControlAwakeWhilePluggedIn`,schema:RS})};";

const LEGACY_PLUGIN_MODAL_SNIPPET =
  "function legacyPluginModalProps(Q,fn,U,Ie,n,h,Ue,t,J,Y){const label=`plugins.installModal.about`;return{label,children:(0,Q.jsx)(fn,{disclosureData:U?Ie:void 0,hostId:n,onAppPersonalizationModeChange:e=>{h({modes:{...Ue,[t]:n},pluginId:J.plugin.id})},plugin:J,shouldShowInstallDisclosure:U,showLockedComputerUseInstall:Y})}}";

const LEGACY_GPT56_SELECTOR_SNIPPET =
  "function legacyGpt56SelectorConfig(t,e,n,c,l,o,Jv){const flag=`use_hidden_models`;return{flag,select:({data:r})=>Jv({authMethod:t,availableModels:new Set(e),defaultModel:n,enabledReasoningEfforts:c,includeUltraReasoningEffort:l,models:r,useHiddenModels:o})}}";

const SPEED_SETTING_DESTRUCTURED_SNIPPET =
  "function SpeedSettingsRow(){const label=`settings.agent.speed.label`,{isServiceTierAllowed:n}=be(),{serviceTierSettings:r,setServiceTier:i}=xe();if(!n||r.availableOptions.length<=1)return null;let a=i;return{label,a,y}}";

const GENERAL_SETTINGS_26825_SNIPPET =
  "function Ko(){let e=(0,Q.c)(10),t=A(C),{platform:n}=je(),r=n!==`windows`,i=U(),a=G(B.preventSleepWhileRunning);if(!r)return null;let o;e[0]===Symbol.for(`react.memo_cache_sentinel`)?(o=(0,$.jsx)(K,{...u.preventSleepWhileRunning}),e[0]=o):o=e[0];let s;e[1]===Symbol.for(`react.memo_cache_sentinel`)?(s=(0,$.jsx)(K,{id:`settings.general.power.preventSleepWhileRunning.description`,defaultMessage:`Keep your computer awake while {appName} is running a task`,description:`Description for preventing sleep while a task runs`,values:{appName:Ae}}),e[1]=s):s=e[1];let c=a??!1,l;e[2]===t?l=e[3]:(l=e=>{W(t,B.preventSleepWhileRunning,e)},e[2]=t,e[3]=l);let d;e[4]===i?d=e[5]:(d=i.formatMessage(u.preventSleepWhileRunning),e[4]=i,e[5]=d);let f;return e[6]!==c||e[7]!==l||e[8]!==d?(f=(0,$.jsx)(K,{label:o,description:s,control:(0,$.jsx)(fr,{checked:c,onChange:l,ariaLabel:d})}),e[6]=c,e[7]=l,e[8]=d,e[9]=f):f=e[9],f}";

const MAIN_SETTINGS_SCHEMA_BODY = [
  "\"use strict\";",
  "const settingsSchema={localeOverride:K({agentAccess:`read-write`,default:null,description:`Explicit locale override`,key:`localeOverride`,schema:BS}),preventSleepWhileRunning:K({agentAccess:`read-write`,default:!1,description:`Whether the machine stays awake while Codex is running`,key:`preventSleepWhileRunning`,schema:RS}),keepRemoteControlAwakeWhilePluggedIn:K({agentAccess:`read-write`,default:!1,description:`Whether remote control keeps this computer awake while plugged in`,key:`keepRemoteControlAwakeWhilePluggedIn`,schema:RS})};",
  "module.exports={settingsSchema};",
  "",
].join("\n");

const MAIN_BOOTSTRAP_READER_BODY = [
  "\"use strict\";",
  "function readPreventSleepKey(x){const key=x.preventSleepWhileRunning.key;return key;}",
  "module.exports={readPreventSleepKey};",
  "",
].join("\n");

const MAIN_BOOTSTRAP_BRIDGE_BODY = [
  "\"use strict\";",
  "function registerUpdateBridge(ipc){ipc.handle(\"checkForUpdates\", () => {}); ipc.handle(\"installUpdatesIfAvailable\", () => {});}",
  "module.exports={registerUpdateBridge};",
  "",
].join("\n");

const MAIN_UPDATER_26803_BODY = [
  "\"use strict\";",
  "class SparkleUpdaterController{",
  "initialize(){let f=async()=>{if(r==null)return;await f()},p=async(e=!0)=>{try{e&&await f(),c.checkForUpdatesInBackground()}catch(e){}};if(this.setAutomaticBackgroundDownloadsEnabledForMac=e=>{c.setAutomaticBackgroundDownloadsEnabled(e),e&&!t&&p()},this.updater={checkForUpdates:async()=>{c.checkForUpdates()},installUpdatesIfAvailable:async()=>{c.installUpdatesIfAvailable()}},!t){let e=CU();e>0&&setInterval(()=>void p(),e).unref(),p(!1)}}",
  "scheduleForcedUpdateInstall(){this.forcedUpdateTimer&&=(clearTimeout(this.forcedUpdateTimer),null);let e=this.getRelaunchNotificationPolicy();if(!this.isUpdateReady){this.setRelaunchNotice(null);return}}",
  "installForcedUpdate(){this.installUpdatesIfAvailable()}",
  "}",
  "module.exports={SparkleUpdaterController};",
  "",
].join("\n");

function buildModernAppInitialBody(options?: {
  requestAllowanceSnippet?: string;
  includeSlashCommand?: boolean;
}): string {
  const sections = [
    "import { x } from \"./dep.js\";",
    "export const ok = 1;",
    SPEED_ALLOWANCE_SNIPPET,
    options?.requestAllowanceSnippet ?? SPEED_REQUEST_ALLOWANCE_26810_SNIPPET,
    SPEED_CONVERSATION_FALLBACK_26707_SNIPPET,
    ...(options?.includeSlashCommand === false ? [] : [FAST_SLASH_COMMAND_SNIPPET]),
    RENDERER_SETTINGS_SCHEMA_SNIPPET,
    LEGACY_PLUGIN_MODAL_SNIPPET,
    LEGACY_GPT56_SELECTOR_SNIPPET,
    "export { useServiceTierAllowed, requestTierErrorMessage, YHr, Kse, legacyPluginModalProps, legacyGpt56SelectorConfig };",
    "",
  ];
  return sections.join("\n");
}

function buildModernGeneralSettingsBody(updateSettingSnippet: string | null = GENERAL_SETTINGS_26825_SNIPPET): string {
  const sections = [
    "import { y } from \"./settings-dep.js\";",
    "export const settingsReady = true;",
    SPEED_SETTING_DESTRUCTURED_SNIPPET,
    ...(updateSettingSnippet ? [updateSettingSnippet] : []),
    "export { SpeedSettingsRow };",
    "",
  ];
  return sections.join("\n");
}

function createModernFixtureFiles(overrides: Record<string, string | null> = {}): Record<string, string> {
  const base: Record<string, string> = {
    [APP_INITIAL_FILENAME]: buildModernAppInitialBody(),
    [GENERAL_SETTINGS_FILENAME]: buildModernGeneralSettingsBody(),
    [MAIN_SCHEMA_SRC_FILENAME]: MAIN_SETTINGS_SCHEMA_BODY,
    [MAIN_SCHEMA_WORKER_FILENAME]: MAIN_SETTINGS_SCHEMA_BODY,
    [MAIN_BOOTSTRAP_READER_FILENAME]: MAIN_BOOTSTRAP_READER_BODY,
    [MAIN_BOOTSTRAP_BRIDGE_FILENAME]: MAIN_BOOTSTRAP_BRIDGE_BODY,
    [MAIN_UPDATER_FILENAME]: MAIN_UPDATER_26803_BODY,
  };
  for (const [relativePath, content] of Object.entries(overrides)) {
    if (content === null) {
      delete base[relativePath];
    } else {
      base[relativePath] = content;
    }
  }
  return base;
}

function writeExtractedDir(baseDir: string, files: Record<string, string>): void {
  for (const [relativePath, content] of Object.entries(files)) {
    const fullPath = join(baseDir, relativePath);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, content, "utf8");
  }
}

function align4(value: number): number {
  return value + ((4 - (value % 4)) % 4);
}

function buildAsarArchive(
  files: Record<string, string>,
  unpackedPaths?: ReadonlySet<string>,
): Buffer {
  const root: AsarDirectoryEntry = { files: {} };
  const fileBuffers: Buffer[] = [];
  let offset = 0;

  for (const relativePath of Object.keys(files).sort()) {
    const normalized = relativePath.replace(/^\/+/u, "");
    const segments = normalized.split("/").filter((segment) => segment.length > 0);
    if (segments.length === 0) {
      throw new Error(`Invalid ASAR entry path: ${relativePath}`);
    }

    let currentDir = root;
    for (let index = 0; index < segments.length - 1; index += 1) {
      const segment = segments[index];
      const existing = currentDir.files[segment];
      if (!existing) {
        const nextDir: AsarDirectoryEntry = { files: {} };
        currentDir.files[segment] = nextDir;
        currentDir = nextDir;
      } else if ("files" in existing) {
        currentDir = existing;
      } else {
        throw new Error(`ASAR directory conflict at segment: ${segment}`);
      }
    }

    const fileName = segments[segments.length - 1];
    const contentBuffer = Buffer.from(files[relativePath], "utf8");
    if (unpackedPaths?.has(relativePath) || unpackedPaths?.has(normalized)) {
      currentDir.files[fileName] = {
        size: contentBuffer.length,
        unpacked: true,
      };
    } else {
      currentDir.files[fileName] = {
        size: contentBuffer.length,
        offset: String(offset),
      };
      fileBuffers.push(contentBuffer);
      offset += contentBuffer.length;
    }
  }

  const headerJsonBuffer = Buffer.from(JSON.stringify(root), "utf8");
  const alignedHeaderJsonSize = align4(headerJsonBuffer.length);
  const headerPayloadSize = 4 + alignedHeaderJsonSize;
  const headerPickleSize = 4 + headerPayloadSize;

  const prefixBuffer = Buffer.alloc(16 + alignedHeaderJsonSize);
  prefixBuffer.writeUInt32LE(4, 0);
  prefixBuffer.writeUInt32LE(headerPickleSize, 4);
  prefixBuffer.writeUInt32LE(headerPayloadSize, 8);
  prefixBuffer.writeUInt32LE(headerJsonBuffer.length, 12);
  headerJsonBuffer.copy(prefixBuffer, 16);

  return Buffer.concat([prefixBuffer, ...fileBuffers]);
}

function prepareCandidateFakeApp(options: {
  appDir: string;
  appVersion?: string;
  appBuild?: string;
  bundleIdentifier?: string;
  appAsarContent?: Buffer;
}): string {
  const appVersion = options.appVersion ?? CANDIDATE_APP_VERSION;
  const appBuild = options.appBuild ?? CANDIDATE_APP_BUILD;
  const bundleIdentifier = options.bundleIdentifier ?? "com.openai.codex";
  const contentsDir = join(options.appDir, "Contents");
  const macosDir = join(contentsDir, "MacOS");
  const resourcesDir = join(contentsDir, "Resources");

  mkdirSync(macosDir, { recursive: true });
  mkdirSync(resourcesDir, { recursive: true });

  writeFileSync(
    join(contentsDir, "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key>
  <string>${bundleIdentifier}</string>
  <key>CFBundleShortVersionString</key>
  <string>${appVersion}</string>
  <key>CFBundleVersion</key>
  <string>${appBuild}</string>
</dict>
</plist>
`,
    "utf8",
  );

  writeFileSync(join(macosDir, "ChatGPT"), "#!/bin/sh\nexit 0\n", "utf8");
  const asarPath = join(resourcesDir, "app.asar");
  writeFileSync(
    asarPath,
    options.appAsarContent ?? Buffer.from("fake-codex-app-asar-integrity-payload", "utf8"),
  );
  return asarPath;
}

function sha256File(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function findRendererTarget(report: BundleAdaptationReport, label: string) {
  const matches = report.rendererTargets.filter(
    (entry: BundleAdaptationReport["rendererTargets"][number]) => entry.label === label,
  );
  if (matches.length !== 1) {
    fail(
      `expected exactly 1 renderer target report for "${label}", got ${matches.length}`,
      JSON.stringify(report.rendererTargets, null, 2),
    );
  }
  return matches[0];
}

function parseJsonObject(raw: string, context: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    fail(
      `${context}: expected valid JSON output (${error instanceof Error ? error.message : String(error)})`,
      raw,
    );
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    fail(`${context}: expected JSON object output`, raw);
  }
  return parsed as Record<string, unknown>;
}

function createStaleBinFixture(sourceBinPath: string, destinationPath: string): void {
  const cliSource = readFileSync(sourceBinPath, "utf8");
  const marker = "const __PATCHER_SOURCE__ = ";
  const markerIndex = cliSource.indexOf(`\n${marker}`);
  const startIndex = cliSource.startsWith(marker)
    ? 0
    : markerIndex === -1
      ? -1
      : markerIndex + 1;
  if (startIndex === -1) {
    fail(`test fixture bug: unable to locate __PATCHER_SOURCE__ in ${sourceBinPath}`);
  }
  const literalStart = startIndex + marker.length;
  const lineEndIndex = cliSource.indexOf("\n", literalStart);
  const statement = (
    lineEndIndex === -1 ? cliSource.slice(literalStart) : cliSource.slice(literalStart, lineEndIndex)
  ).trim();
  const jsonLiteral = statement.endsWith(";") ? statement.slice(0, -1) : statement;
  const parsed: unknown = JSON.parse(jsonLiteral);
  if (typeof parsed !== "string") {
    fail(`test fixture bug: __PATCHER_SOURCE__ in ${sourceBinPath} is not a string`);
  }
  const stalePatcherSource = parsed.replace(
    "composer.speedSlashCommand.disableDescription",
    "composer.speedSlashCommand.staleMismatch",
  );
  if (stalePatcherSource === parsed) {
    fail("test fixture bug: failed to mutate embedded __PATCHER_SOURCE__ for stale-bin parity test");
  }
  writeFileSync(
    destinationPath,
    `#!/usr/bin/env node\n"use strict";\nconst __PATCHER_SOURCE__ = ${JSON.stringify(stalePatcherSource)};\n`,
    "utf8",
  );
}

function assertThrowsError(fn: () => void, expectedPattern: RegExp, context: string): void {
  let caught: unknown = null;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  if (caught === null) {
    fail(`${context}: expected function to throw matching ${String(expectedPattern)}, but it succeeded`);
  }
  const message = caught instanceof Error ? caught.message : String(caught);
  assertContains(message, expectedPattern, `${context}: unexpected error message`);
}

function runInspectCli(
  rootDir: string,
  args: string[],
): { status: number | null; stdout: string; stderr: string } {
  const localTsxBin = join(rootDir, "node_modules", ".bin", "tsx");
  const tsxBin = existsSync(localTsxBin) ? localTsxBin : "tsx";
  const inspectScript = join(rootDir, "scripts", "inspect-bundle-targets.mts");
  const result = spawnSync(tsxBin, [inspectScript, ...args], {
    cwd: rootDir,
    encoding: "utf8",
  });
  const stderr = result.error
    ? [result.stderr ?? "", result.error.message].filter((part) => part.length > 0).join("\n")
    : (result.stderr ?? "");
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr,
  };
}

export function runBundleAdaptationSuite(rootDir: string): void {
  const tmpDir = mkdtempSync(join(tmpdir(), "codexfast-adapt-test."));
  try {
    const binPath = join(rootDir, "bin", "codexfast");
    const modernFiles = createModernFixtureFiles();

    // 1. Modern candidate build (26.830.10000+7500, unwhitelisted) — extracted-dir happy path
    //    + --app-bundle read-only hash check + bin/codexfast parity
    const fakeAppDir = join(tmpDir, "CandidateApp.app");
    const fakeAppAsarPath = prepareCandidateFakeApp({ appDir: fakeAppDir });
    const fakeAppInfoPlistPath = join(fakeAppDir, "Contents", "Info.plist");
    const expectedFakeAppInfoPlistSha256 = sha256File(fakeAppInfoPlistPath);
    const expectedFakeAppAsarSha256 = sha256File(fakeAppAsarPath);
    const extractedDir = join(tmpDir, "extracted-happy");
    writeExtractedDir(extractedDir, modernFiles);

    const happyReport = verifyBundleAdaptation({
      inputPath: extractedDir,
      appBundlePath: fakeAppDir,
      binPath,
    });

    if (happyReport.verdict !== "ready-for-adaptation") {
      fail(
        `expected modern candidate extracted-dir verdict to be ready-for-adaptation, got ${happyReport.verdict}`,
        JSON.stringify(happyReport, null, 2),
      );
    }
    if (happyReport.blockingReasons.length !== 0) {
      fail(
        "expected ready-for-adaptation report to have zero blockingReasons",
        JSON.stringify(happyReport.blockingReasons, null, 2),
      );
    }
    if (happyReport.detectedVersionKey !== CANDIDATE_VERSION_KEY) {
      fail(
        `expected detectedVersionKey ${CANDIDATE_VERSION_KEY}, got ${String(happyReport.detectedVersionKey)}`,
      );
    }
    if (happyReport.whitelistStatus !== "unsupported") {
      fail(
        `expected unwhitelisted candidate build to report whitelistStatus unsupported, got ${happyReport.whitelistStatus}`,
      );
    }
    if (!happyReport.policyFallbackUsed || happyReport.policyVersionKey !== latestSupportedVersionKey()) {
      fail(
        `expected policy fallback to latestSupportedVersionKey (${latestSupportedVersionKey()}), got fallback=${String(happyReport.policyFallbackUsed)} policy=${happyReport.policyVersionKey}`,
      );
    }

    for (const label of MODERN_RENDERER_LABELS) {
      const target = findRendererTarget(happyReport, label);
      if (target.status !== "patched" || target.matchedSpecIds.length < 1) {
        fail(
          `expected modern renderer target "${label}" to be patched with >=1 winning spec, got status=${target.status} specs=${JSON.stringify(target.matchedSpecIds)}`,
          JSON.stringify(target, null, 2),
        );
      }
    }

    const unexpectedNeedleOnlyTargets = happyReport.rendererTargets.filter(
      (entry: BundleAdaptationReport["rendererTargets"][number]) => entry.status === "needle-only",
    );
    if (unexpectedNeedleOnlyTargets.length !== 0) {
      fail(
        "expected sibling suppression to prevent false needle-only targets on healthy modern candidate fixture",
        JSON.stringify(unexpectedNeedleOnlyTargets, null, 2),
      );
    }

    const speedSettingTarget = findRendererTarget(happyReport, "Speed setting");
    if (!speedSettingTarget.matchedSpecIds.includes("speed-setting-destructured-option-count")) {
      fail(
        "expected Speed setting to match speed-setting-destructured-option-count with sibling suppression",
        JSON.stringify(speedSettingTarget, null, 2),
      );
    }
    const updateSettingTarget = findRendererTarget(happyReport, "Disable automatic updates setting");
    if (!updateSettingTarget.matchedSpecIds.includes("disable-automatic-updates-setting-26818")) {
      fail(
        "expected Disable automatic updates setting to match disable-automatic-updates-setting-26818 with sibling suppression",
        JSON.stringify(updateSettingTarget, null, 2),
      );
    }

    for (const skippedLabel of ["Plugin install modal content", "GPT-5.6 model query selector"]) {
      const skippedTarget = findRendererTarget(happyReport, skippedLabel);
      if (skippedTarget.status !== "skipped-by-policy") {
        fail(
          `expected legacy target "${skippedLabel}" to have status skipped-by-policy under modern candidate policy, got ${skippedTarget.status}`,
          JSON.stringify(skippedTarget, null, 2),
        );
      }
    }

    if (happyReport.rendererParseFailures.length !== 0) {
      fail(
        "expected valid ESM renderer files to produce zero parse failures",
        JSON.stringify(happyReport.rendererParseFailures, null, 2),
      );
    }
    if (happyReport.rendererIdempotencyFailures.length !== 0) {
      fail(
        "expected patched renderer files to be idempotent on second pass",
        JSON.stringify(happyReport.rendererIdempotencyFailures, null, 2),
      );
    }
    if (happyReport.rendererFileErrors.length !== 0) {
      fail(
        "expected zero renderer file errors on modern candidate fixture",
        JSON.stringify(happyReport.rendererFileErrors, null, 2),
      );
    }
    if (!happyReport.binPatcherParityChecked || happyReport.binPatcherParityMismatches.length !== 0) {
      fail(
        "expected bin/codexfast embedded patcher parity check to pass with zero mismatches",
        JSON.stringify(
          {
            checked: happyReport.binPatcherParityChecked,
            mismatches: happyReport.binPatcherParityMismatches,
          },
          null,
          2,
        ),
      );
    }
    if (
      happyReport.mainProcess.schemaPatchedFiles.length !== 2 ||
      !happyReport.mainProcess.schemaPatchedFiles.some((file: string) => file.includes("src-TestSchema.js")) ||
      !happyReport.mainProcess.schemaPatchedFiles.some((file: string) => file.includes("worker.js"))
    ) {
      fail(
        `expected 2 patched main-process schema files (src-TestSchema.js and worker.js), got ${JSON.stringify(happyReport.mainProcess.schemaPatchedFiles)}`,
        JSON.stringify(happyReport.mainProcess, null, 2),
      );
    }
    if (happyReport.mainProcess.schemaUnpatchedCandidates.length !== 0) {
      fail(
        "expected schema reader file not to false-positive as an unpatched schema candidate",
        JSON.stringify(happyReport.mainProcess.schemaUnpatchedCandidates, null, 2),
      );
    }
    if (
      happyReport.mainProcess.updaterPatchedFiles.length !== 1 ||
      !happyReport.mainProcess.updaterPatchedFiles.some((file: string) => file.includes("window-all-closed-TestUpd.js"))
    ) {
      fail(
        `expected 1 patched main-process updater file (window-all-closed-TestUpd.js), got ${JSON.stringify(happyReport.mainProcess.updaterPatchedFiles)}`,
        JSON.stringify(happyReport.mainProcess, null, 2),
      );
    }
    if (happyReport.mainProcess.updaterUnpatchedCandidates.length !== 0) {
      fail(
        "expected IPC bridge file not to false-positive as an unpatched updater candidate",
        JSON.stringify(happyReport.mainProcess.updaterUnpatchedCandidates, null, 2),
      );
    }
    if (happyReport.mainProcess.missingUpdaterSubPatches.length !== 0) {
      fail(
        "expected zero missing updater sub-patches on healthy 26.803+ updater fixture",
        JSON.stringify(happyReport.mainProcess.missingUpdaterSubPatches, null, 2),
      );
    }
    if (
      !happyReport.integrity ||
      !happyReport.integrity.unchanged ||
      happyReport.integrity.infoPlistSha256Before !== expectedFakeAppInfoPlistSha256 ||
      happyReport.integrity.infoPlistSha256After !== expectedFakeAppInfoPlistSha256 ||
      happyReport.integrity.appAsarSha256Before !== expectedFakeAppAsarSha256 ||
      happyReport.integrity.appAsarSha256After !== expectedFakeAppAsarSha256
    ) {
      fail(
        "expected read-only --app-bundle integrity check to record exact matching Info.plist and app.asar SHA-256 hashes",
        JSON.stringify(happyReport.integrity, null, 2),
      );
    }

    const formattedHappy = formatBundleAdaptationReport(happyReport);
    assertContains(
      formattedHappy,
      "ready-for-adaptation",
      "expected formatted report to include the ready-for-adaptation verdict",
    );
    assertContains(
      formattedHappy,
      "unsupported",
      "expected formatted report to include the unsupported whitelist status",
    );
    assertContains(
      formattedHappy,
      "docs/real-app-validation.md",
      "expected formatted report to remind readers of the docs/real-app-validation.md boundary",
    );

    // 2. Direct read-only ASAR .app bundle verification (zero temp extraction needed)
    const fakeAppAsarBundle = join(tmpDir, "CandidateAsar.app");
    const asarBuffer = buildAsarArchive(modernFiles);
    const asarPath = prepareCandidateFakeApp({
      appDir: fakeAppAsarBundle,
      appAsarContent: asarBuffer,
    });
    const asarInfoPlistPath = join(fakeAppAsarBundle, "Contents", "Info.plist");
    const asarBytesBefore = readFileSync(asarPath);
    const asarInfoPlistBytesBefore = readFileSync(asarInfoPlistPath);
    const expectedAsarInfoPlistSha256 = sha256File(asarInfoPlistPath);
    const expectedAsarBundleSha256 = sha256File(asarPath);

    const asarReport = verifyBundleAdaptation({
      inputPath: fakeAppAsarBundle,
    });
    const asarBytesAfter = readFileSync(asarPath);
    const asarInfoPlistBytesAfter = readFileSync(asarInfoPlistPath);

    if (asarReport.sourceKind !== "app-bundle") {
      fail(`expected direct .app inspection sourceKind to be app-bundle, got ${asarReport.sourceKind}`);
    }
    if (asarReport.verdict !== "ready-for-adaptation") {
      fail(
        `expected direct .app ASAR verification verdict ready-for-adaptation, got ${asarReport.verdict}`,
        JSON.stringify(asarReport, null, 2),
      );
    }
    if (asarReport.blockingReasons.length !== 0) {
      fail(
        "expected direct .app ASAR verification to have zero blockingReasons",
        JSON.stringify(asarReport.blockingReasons, null, 2),
      );
    }
    if (asarReport.detectedVersionKey !== CANDIDATE_VERSION_KEY) {
      fail(
        `expected direct .app ASAR verification detectedVersionKey ${CANDIDATE_VERSION_KEY}, got ${String(asarReport.detectedVersionKey)}`,
      );
    }
    if (asarReport.whitelistStatus !== "unsupported") {
      fail(
        `expected direct .app ASAR verification whitelistStatus unsupported, got ${asarReport.whitelistStatus}`,
      );
    }
    if (!asarReport.policyFallbackUsed || asarReport.policyVersionKey !== latestSupportedVersionKey()) {
      fail(
        `expected direct .app ASAR verification to fall back to latestSupportedVersionKey (${latestSupportedVersionKey()})`,
        JSON.stringify(asarReport, null, 2),
      );
    }
    if (
      !asarReport.integrity ||
      !asarReport.integrity.unchanged ||
      asarReport.integrity.infoPlistSha256Before !== expectedAsarInfoPlistSha256 ||
      asarReport.integrity.infoPlistSha256After !== expectedAsarInfoPlistSha256 ||
      asarReport.integrity.appAsarSha256Before !== expectedAsarBundleSha256 ||
      asarReport.integrity.appAsarSha256After !== expectedAsarBundleSha256
    ) {
      fail(
        "expected direct .app ASAR verification to confirm exact matching Info.plist and app.asar SHA-256 integrity",
        JSON.stringify(asarReport.integrity, null, 2),
      );
    }
    if (Buffer.compare(asarBytesBefore, asarBytesAfter) !== 0) {
      fail("expected app.asar bytes on disk to remain byte-for-byte identical after read-only verification");
    }
    if (Buffer.compare(asarInfoPlistBytesBefore, asarInfoPlistBytesAfter) !== 0) {
      fail("expected Info.plist bytes on disk to remain byte-for-byte identical after read-only verification");
    }
    for (const label of MODERN_RENDERER_LABELS) {
      const target = findRendererTarget(asarReport, label);
      if (target.status !== "patched") {
        fail(
          `expected direct ASAR verification to patch "${label}", got ${target.status}`,
          JSON.stringify(target, null, 2),
        );
      }
    }
    for (const skippedLabel of ["Plugin install modal content", "GPT-5.6 model query selector"]) {
      const skippedTarget = findRendererTarget(asarReport, skippedLabel);
      if (skippedTarget.status !== "skipped-by-policy") {
        fail(
          `expected direct ASAR verification to skip "${skippedLabel}" by policy, got ${skippedTarget.status}`,
          JSON.stringify(skippedTarget, null, 2),
        );
      }
    }
    if (asarReport.rendererParseFailures.length !== 0 || asarReport.rendererIdempotencyFailures.length !== 0) {
      fail(
        "expected direct ASAR verification to pass renderer parse and idempotency checks",
        JSON.stringify(
          {
            parseFailures: asarReport.rendererParseFailures,
            idempotencyFailures: asarReport.rendererIdempotencyFailures,
          },
          null,
          2,
        ),
      );
    }
    if (
      asarReport.mainProcess.schemaPatchedFiles.length !== 2 ||
      asarReport.mainProcess.schemaUnpatchedCandidates.length !== 0 ||
      asarReport.mainProcess.updaterPatchedFiles.length !== 1 ||
      asarReport.mainProcess.updaterUnpatchedCandidates.length !== 0 ||
      asarReport.mainProcess.missingUpdaterSubPatches.length !== 0
    ) {
      fail(
        "expected direct ASAR verification to inspect nested .vite/build main-process files cleanly",
        JSON.stringify(asarReport.mainProcess, null, 2),
      );
    }

    // 3. Negative case — needle-only Fast request helper drift (reproducing 26.810.52044 breakage)
    const driftedRequestDir = join(tmpDir, "extracted-drifted-request");
    const driftedRequestSnippet = [
      "const requestTierErrorMessage=`Failed to read service tier for request`;",
      "async function YHr(e,t,r){let n=await KHr(e,t);if(n!==`chatgpt`)return!1;let m=await N2t(e,t,r,{priority:'critical'});return e.query.setData(rx,{authMethod:n,hostId:t},m),m.requirements?.featureRequirements?.fast_mode!==!1}",
    ].join("\n");
    writeExtractedDir(
      driftedRequestDir,
      createModernFixtureFiles({
        [APP_INITIAL_FILENAME]: buildModernAppInitialBody({
          requestAllowanceSnippet: driftedRequestSnippet,
        }),
      }),
    );

    const driftedRequestReport = verifyBundleAdaptation({
      inputPath: driftedRequestDir,
      appBundlePath: fakeAppDir,
    });
    if (driftedRequestReport.verdict !== "needs-signature-update") {
      fail(
        `expected drifted Fast request helper to fail with needs-signature-update, got ${driftedRequestReport.verdict}`,
        JSON.stringify(driftedRequestReport, null, 2),
      );
    }
    const driftedRequestTarget = findRendererTarget(
      driftedRequestReport,
      "Speed service tier request allowance",
    );
    if (driftedRequestTarget.status !== "needle-only") {
      fail(
        `expected Speed service tier request allowance to report needle-only, got ${driftedRequestTarget.status}`,
        JSON.stringify(driftedRequestTarget, null, 2),
      );
    }
    if (!driftedRequestTarget.needleFiles.some((file: string) => /app-initial-.*\.js$/u.test(file))) {
      fail(
        "expected Speed service tier request allowance needleFiles to include app-initial-*.js",
        JSON.stringify(driftedRequestTarget.needleFiles, null, 2),
      );
    }
    if (driftedRequestReport.blockingReasons.length === 0) {
      fail("expected drifted Fast request helper to populate blockingReasons");
    }

    // 4. Negative case — capture error in disable-automatic-updates-setting-26818
    //    (reproducing 26.820.60940 breakage)
    const captureErrorDir = join(tmpDir, "extracted-capture-error");
    const brokenAppNameSnippet = GENERAL_SETTINGS_26825_SNIPPET.replace(",values:{appName:Ae}", "");
    if (brokenAppNameSnippet === GENERAL_SETTINGS_26825_SNIPPET) {
      fail("test fixture bug: failed to remove values:{appName:Ae} from Ko() snippet");
    }
    writeExtractedDir(
      captureErrorDir,
      createModernFixtureFiles({
        [GENERAL_SETTINGS_FILENAME]: buildModernGeneralSettingsBody(brokenAppNameSnippet),
      }),
    );

    const captureErrorReport = verifyBundleAdaptation({
      inputPath: captureErrorDir,
      appBundlePath: fakeAppDir,
    });
    if (captureErrorReport.verdict !== "needs-signature-update") {
      fail(
        `expected capture error in 26.818 General settings target to fail with needs-signature-update, got ${captureErrorReport.verdict}`,
        JSON.stringify(captureErrorReport, null, 2),
      );
    }
    if (captureErrorReport.rendererFileErrors.length < 1) {
      fail(
        "expected capture error to record at least one entry in rendererFileErrors",
        JSON.stringify(captureErrorReport, null, 2),
      );
    }
    assertContains(
      JSON.stringify(captureErrorReport.rendererFileErrors),
      /Unable to capture app name/i,
      "expected rendererFileErrors to record the capture error message",
    );
    assertContains(
      JSON.stringify(captureErrorReport.rendererFileErrors),
      "general-settings-Test5678.js",
      "expected rendererFileErrors to identify the failing general-settings file",
    );
    assertContains(
      captureErrorReport.blockingReasons.join("\n"),
      /Unable to capture app name/i,
      "expected blockingReasons to report the capture error message",
    );

    // 5. Negative case — nested renderer path (webview/assets/async/chunk.js)
    //    rejected by runtime URL filter (reproducing live 26.1117 gap)
    const nestedSlashDir = join(tmpDir, "extracted-nested-slash");
    const nestedChunkPath = "webview/assets/async/chunk.js";
    writeExtractedDir(
      nestedSlashDir,
      createModernFixtureFiles({
        [APP_INITIAL_FILENAME]: buildModernAppInitialBody({ includeSlashCommand: false }),
        [nestedChunkPath]: [
          "import { z } from \"../dep.js\";",
          FAST_SLASH_COMMAND_SNIPPET,
          "export const nestedReady = Boolean(z);",
          "export { createSpeedSlashCommand };",
          "",
        ].join("\n"),
      }),
    );

    const nestedSlashReport = verifyBundleAdaptation({
      inputPath: nestedSlashDir,
      appBundlePath: fakeAppDir,
    });
    if (nestedSlashReport.verdict !== "needs-signature-update") {
      fail(
        `expected nested renderer asset path to fail with needs-signature-update, got ${nestedSlashReport.verdict}`,
        JSON.stringify(nestedSlashReport, null, 2),
      );
    }
    const nestedSlashTarget = findRendererTarget(nestedSlashReport, "Fast slash command");
    if (!nestedSlashTarget.uninterceptedFiles.includes(nestedChunkPath)) {
      fail(
        `expected Fast slash command uninterceptedFiles to include ${nestedChunkPath}`,
        JSON.stringify(nestedSlashTarget, null, 2),
      );
    }
    assertContains(
      nestedSlashReport.blockingReasons.join("\n"),
      /intercept|runtime URL/i,
      "expected blockingReasons to flag the runtime URL interception mismatch",
    );

    // 6a. Negative case — partial main-process updater drift (scheduleForcedUpdateInstall drifted)
    const partialUpdaterDriftDir = join(tmpDir, "extracted-partial-updater-drift");
    const driftedForcedInstallBody = MAIN_UPDATER_26803_BODY.replace(
      "this.forcedUpdateTimer&&=(clearTimeout(this.forcedUpdateTimer),null);",
      "this.forcedUpdateTimer&&(clearTimeout(this.forcedUpdateTimer),this.forcedUpdateTimer=null);",
    );
    if (driftedForcedInstallBody === MAIN_UPDATER_26803_BODY) {
      fail("test fixture bug: failed to mutate scheduleForcedUpdateInstall");
    }
    writeExtractedDir(
      partialUpdaterDriftDir,
      createModernFixtureFiles({
        [MAIN_UPDATER_FILENAME]: driftedForcedInstallBody,
      }),
    );

    const partialUpdaterDriftReport = verifyBundleAdaptation({
      inputPath: partialUpdaterDriftDir,
      appBundlePath: fakeAppDir,
    });
    if (partialUpdaterDriftReport.verdict !== "needs-signature-update") {
      fail(
        `expected drifted scheduleForcedUpdateInstall sub-patch to fail with needs-signature-update, got ${partialUpdaterDriftReport.verdict}`,
        JSON.stringify(partialUpdaterDriftReport, null, 2),
      );
    }
    if (partialUpdaterDriftReport.mainProcess.updaterPatchedFiles.length !== 1) {
      fail(
        `expected primary updater regex to still match 1 file when only scheduleForcedUpdateInstall drifted, got ${partialUpdaterDriftReport.mainProcess.updaterPatchedFiles.length}`,
        JSON.stringify(partialUpdaterDriftReport.mainProcess, null, 2),
      );
    }
    if (partialUpdaterDriftReport.mainProcess.missingUpdaterSubPatches.length === 0) {
      fail(
        "expected missingUpdaterSubPatches to report the missed scheduleForcedUpdateInstall sub-patch",
        JSON.stringify(partialUpdaterDriftReport.mainProcess, null, 2),
      );
    }
    assertContains(
      JSON.stringify(partialUpdaterDriftReport.mainProcess.missingUpdaterSubPatches),
      "scheduleForcedUpdateInstall",
      "expected missingUpdaterSubPatches to flag scheduleForcedUpdateInstall",
    );
    if (partialUpdaterDriftReport.blockingReasons.length === 0) {
      fail("expected partial updater sub-patch drift to populate blockingReasons");
    }

    // 6b. Negative case — completely drifted background updater interval signature
    const driftedUpdaterDir = join(tmpDir, "extracted-drifted-updater");
    const completelyDriftedUpdaterBody = [
      "\"use strict\";",
      "class SparkleUpdaterController{",
      "initialize(){const checkBg=async()=>{await c.checkForUpdatesInBackground();};this.timer=globalThis.setTimeout(()=>void checkBg(),60000);this.updater={checkForUpdates:async()=>{c.checkForUpdates()},installUpdatesIfAvailable:async()=>{c.installUpdatesIfAvailable()}}}",
      "}",
      "module.exports={SparkleUpdaterController};",
      "",
    ].join("\n");
    writeExtractedDir(
      driftedUpdaterDir,
      createModernFixtureFiles({
        [MAIN_UPDATER_FILENAME]: completelyDriftedUpdaterBody,
      }),
    );

    const driftedUpdaterReport = verifyBundleAdaptation({
      inputPath: driftedUpdaterDir,
      appBundlePath: fakeAppDir,
    });
    if (driftedUpdaterReport.verdict !== "needs-signature-update") {
      fail(
        `expected completely drifted updater interval to fail with needs-signature-update, got ${driftedUpdaterReport.verdict}`,
        JSON.stringify(driftedUpdaterReport, null, 2),
      );
    }
    if (driftedUpdaterReport.mainProcess.updaterPatchedFiles.length !== 0) {
      fail(
        `expected completely drifted updater interval to patch 0 updater files, got ${driftedUpdaterReport.mainProcess.updaterPatchedFiles.length}`,
        JSON.stringify(driftedUpdaterReport.mainProcess, null, 2),
      );
    }
    if (
      !driftedUpdaterReport.mainProcess.updaterUnpatchedCandidates.some((file: string) =>
        file.includes("window-all-closed-TestUpd.js"),
      )
    ) {
      fail(
        "expected updaterUnpatchedCandidates to include window-all-closed-TestUpd.js",
        JSON.stringify(driftedUpdaterReport.mainProcess, null, 2),
      );
    }
    if (driftedUpdaterReport.blockingReasons.length === 0) {
      fail("expected completely drifted updater interval to populate blockingReasons");
    }

    // 6c. ESM syntax diagnostic helper checks
    const brokenDiagnostics = parseJavaScriptSyntaxDiagnostics("broken.js", "export const x = {;");
    if (brokenDiagnostics.length < 1) {
      fail("expected parseJavaScriptSyntaxDiagnostics to report at least 1 diagnostic for broken ESM");
    }
    if (
      !brokenDiagnostics[0].message ||
      brokenDiagnostics[0].line < 1 ||
      brokenDiagnostics[0].column < 1
    ) {
      fail(
        "expected syntax diagnostic to contain non-empty message and 1-based line/column",
        JSON.stringify(brokenDiagnostics[0], null, 2),
      );
    }
    const validDiagnostics = parseJavaScriptSyntaxDiagnostics(
      "valid.js",
      "import a from './a.js'; export const x = a;",
    );
    if (validDiagnostics.length !== 0) {
      fail(
        "expected parseJavaScriptSyntaxDiagnostics to report 0 diagnostics for valid ESM",
        JSON.stringify(validDiagnostics, null, 2),
      );
    }

    // 7. Absent renderer update row (26.810.52044 shape) vs needle-only drifted update row
    const absentUpdateRowDir = join(tmpDir, "extracted-absent-update-row");
    writeExtractedDir(
      absentUpdateRowDir,
      createModernFixtureFiles({
        [GENERAL_SETTINGS_FILENAME]: buildModernGeneralSettingsBody(null),
      }),
    );

    const absentUpdateRowReport = verifyBundleAdaptation({
      inputPath: absentUpdateRowDir,
      appBundlePath: fakeAppDir,
    });
    const absentUpdateTarget = findRendererTarget(
      absentUpdateRowReport,
      "Disable automatic updates setting",
    );
    if (absentUpdateTarget.status !== "missing") {
      fail(
        `expected absent renderer update row to report status missing, got ${absentUpdateTarget.status}`,
        JSON.stringify(absentUpdateTarget, null, 2),
      );
    }
    for (const label of MODERN_RENDERER_LABELS) {
      if (label === "Disable automatic updates setting") {
        continue;
      }
      const target = findRendererTarget(absentUpdateRowReport, label);
      if (target.status !== "patched") {
        fail(
          `expected other modern renderer target "${label}" to remain patched when update row is absent, got ${target.status}`,
          JSON.stringify(target, null, 2),
        );
      }
    }
    if (absentUpdateRowReport.verdict !== "ready-for-adaptation") {
      fail(
        `expected absent renderer update row (0 needles) to remain ready-for-adaptation with warning, got ${absentUpdateRowReport.verdict}`,
        JSON.stringify(absentUpdateRowReport, null, 2),
      );
    }
    if (absentUpdateRowReport.blockingReasons.length !== 0) {
      fail(
        "expected absent renderer update row (0 needles) to have zero blockingReasons",
        JSON.stringify(absentUpdateRowReport.blockingReasons, null, 2),
      );
    }
    if (absentUpdateRowReport.warnings.length === 0) {
      fail("expected absent renderer update row to emit an explicit warning requiring confirmation");
    }
    assertContains(
      absentUpdateRowReport.warnings.join("\n"),
      /Disable automatic updates setting/i,
      "expected warning to explicitly mention Disable automatic updates setting",
    );

    const driftedUpdateRowDir = join(tmpDir, "extracted-drifted-update-row");
    const driftedUpdateRowSnippet =
      "const PreventSleepToggleRow=(props)=>({id:`settings.general.power.preventSleepWhileRunning.description`,checked:Boolean(props.preventSleep)});";
    writeExtractedDir(
      driftedUpdateRowDir,
      createModernFixtureFiles({
        [GENERAL_SETTINGS_FILENAME]: buildModernGeneralSettingsBody(driftedUpdateRowSnippet),
      }),
    );

    const driftedUpdateRowReport = verifyBundleAdaptation({
      inputPath: driftedUpdateRowDir,
      appBundlePath: fakeAppDir,
    });
    const driftedUpdateTarget = findRendererTarget(
      driftedUpdateRowReport,
      "Disable automatic updates setting",
    );
    if (driftedUpdateTarget.status !== "needle-only") {
      fail(
        `expected drifted renderer update row with needle present to report needle-only, got ${driftedUpdateTarget.status}`,
        JSON.stringify(driftedUpdateTarget, null, 2),
      );
    }
    if (!driftedUpdateTarget.needleFiles.some((file: string) => file.includes("general-settings-Test5678.js"))) {
      fail(
        "expected drifted renderer update row needleFiles to include general-settings-Test5678.js",
        JSON.stringify(driftedUpdateTarget.needleFiles, null, 2),
      );
    }
    if (driftedUpdateRowReport.verdict !== "needs-signature-update") {
      fail(
        `expected drifted renderer update row to fail with needs-signature-update, got ${driftedUpdateRowReport.verdict}`,
        JSON.stringify(driftedUpdateRowReport, null, 2),
      );
    }
    if (driftedUpdateRowReport.blockingReasons.length === 0) {
      fail("expected drifted renderer update row to populate blockingReasons");
    }

    // 8. CLI integration (scripts/inspect-bundle-targets.mts)
    const legacyCli = runInspectCli(rootDir, [extractedDir]);
    if (legacyCli.status !== 0) {
      fail(
        `expected legacy inspect-bundle-targets single-arg mode to exit 0, got ${String(legacyCli.status)}`,
        `${legacyCli.stdout}\n${legacyCli.stderr}`,
      );
    }
    assertContains(legacyCli.stdout, "Assets:", "expected legacy CLI output to print Assets:");
    assertContains(
      legacyCli.stdout,
      "JavaScript files:",
      "expected legacy CLI output to print JavaScript files:",
    );

    const verifyHappyCli = runInspectCli(rootDir, [
      "--verify",
      "--json",
      "--app-bundle",
      fakeAppDir,
      extractedDir,
    ]);
    if (verifyHappyCli.status !== 0) {
      fail(
        `expected inspect-bundle-targets --verify --json on happy fixture to exit 0, got ${String(verifyHappyCli.status)}`,
        `${verifyHappyCli.stdout}\n${verifyHappyCli.stderr}`,
      );
    }
    const parsedHappyCli = parseJsonObject(verifyHappyCli.stdout, "inspect-bundle-targets happy --verify --json");
    if (parsedHappyCli.verdict !== "ready-for-adaptation") {
      fail(
        `expected happy CLI JSON verdict ready-for-adaptation, got ${String(parsedHappyCli.verdict)}`,
        verifyHappyCli.stdout,
      );
    }
    if (
      parsedHappyCli.detectedVersionKey !== CANDIDATE_VERSION_KEY ||
      parsedHappyCli.whitelistStatus !== "unsupported"
    ) {
      fail(
        "expected happy CLI --app-bundle flag to populate detectedVersionKey and whitelistStatus in JSON output",
        verifyHappyCli.stdout,
      );
    }

    const verifyBrokenCli = runInspectCli(rootDir, ["--verify", "--json", driftedRequestDir]);
    if (verifyBrokenCli.status !== 1) {
      fail(
        `expected inspect-bundle-targets --verify --json on drifted fixture to exit 1, got ${String(verifyBrokenCli.status)}`,
        `${verifyBrokenCli.stdout}\n${verifyBrokenCli.stderr}`,
      );
    }
    const parsedBrokenCli = parseJsonObject(
      verifyBrokenCli.stdout,
      "inspect-bundle-targets broken --verify --json",
    );
    if (parsedBrokenCli.verdict !== "needs-signature-update") {
      fail(
        `expected broken CLI JSON verdict needs-signature-update, got ${String(parsedBrokenCli.verdict)}`,
        verifyBrokenCli.stdout,
      );
    }
    if (!Array.isArray(parsedBrokenCli.blockingReasons) || parsedBrokenCli.blockingReasons.length === 0) {
      fail("expected broken CLI JSON output to include non-empty blockingReasons", verifyBrokenCli.stdout);
    }

    // 9. Negative case — stale/divergent --check-bin embedded patcher parity failure
    const staleBinPath = join(tmpDir, "stale-codexfast");
    createStaleBinFixture(binPath, staleBinPath);
    const staleBinReport = verifyBundleAdaptation({
      inputPath: extractedDir,
      appBundlePath: fakeAppDir,
      binPath: staleBinPath,
    });
    if (staleBinReport.verdict !== "needs-signature-update") {
      fail(
        `expected stale bin/codexfast parity mismatch to fail with needs-signature-update, got ${staleBinReport.verdict}`,
        JSON.stringify(staleBinReport, null, 2),
      );
    }
    if (!staleBinReport.binPatcherParityChecked) {
      fail("expected binPatcherParityChecked to be true when binPath is supplied");
    }
    if (staleBinReport.binPatcherParityMismatches.length < 1) {
      fail(
        "expected stale bin/codexfast to record >= 1 binPatcherParityMismatches",
        JSON.stringify(staleBinReport.binPatcherParityMismatches, null, 2),
      );
    }
    if (
      !staleBinReport.binPatcherParityMismatches.some((entry) => entry.file === APP_INITIAL_FILENAME)
    ) {
      fail(
        `expected stale bin/codexfast parity mismatch to identify ${APP_INITIAL_FILENAME}`,
        JSON.stringify(staleBinReport.binPatcherParityMismatches, null, 2),
      );
    }
    if (staleBinReport.blockingReasons.length === 0) {
      fail("expected stale bin/codexfast parity mismatch to populate blockingReasons");
    }

    // 10. Negative case — early-guard scheduleForcedUpdateInstall drift (Finding #1 regression)
    const earlyGuardForcedInstallDir = join(tmpDir, "extracted-early-guard-forced-install");
    const earlyGuardForcedInstallBody = MAIN_UPDATER_26803_BODY.replace(
      "scheduleForcedUpdateInstall(){this.forcedUpdateTimer&&=(clearTimeout(this.forcedUpdateTimer),null);let e=this.getRelaunchNotificationPolicy();if(!this.isUpdateReady){this.setRelaunchNotice(null);return}}",
      "scheduleForcedUpdateInstall(){if(!this.isUpdateReady){this.setRelaunchNotice(null);return}this.forcedUpdateTimer&&=(clearTimeout(this.forcedUpdateTimer),null);}",
    );
    if (earlyGuardForcedInstallBody === MAIN_UPDATER_26803_BODY) {
      fail("test fixture bug: failed to mutate scheduleForcedUpdateInstall with early guard");
    }
    writeExtractedDir(
      earlyGuardForcedInstallDir,
      createModernFixtureFiles({
        [MAIN_UPDATER_FILENAME]: earlyGuardForcedInstallBody,
      }),
    );

    const earlyGuardForcedInstallReport = verifyBundleAdaptation({
      inputPath: earlyGuardForcedInstallDir,
      appBundlePath: fakeAppDir,
    });
    if (earlyGuardForcedInstallReport.verdict !== "needs-signature-update") {
      fail(
        `expected early-guard scheduleForcedUpdateInstall drift to fail with needs-signature-update, got ${earlyGuardForcedInstallReport.verdict}`,
        JSON.stringify(earlyGuardForcedInstallReport, null, 2),
      );
    }
    if (earlyGuardForcedInstallReport.mainProcess.updaterPatchedFiles.length !== 1) {
      fail(
        `expected primary updater patch to still match 1 file during early-guard drift, got ${earlyGuardForcedInstallReport.mainProcess.updaterPatchedFiles.length}`,
        JSON.stringify(earlyGuardForcedInstallReport.mainProcess, null, 2),
      );
    }
    if (
      !earlyGuardForcedInstallReport.mainProcess.missingUpdaterSubPatches.some(
        (entry) => entry.subPatch === "scheduleForcedUpdateInstall",
      )
    ) {
      fail(
        "expected missingUpdaterSubPatches to flag scheduleForcedUpdateInstall on early-guard drift",
        JSON.stringify(earlyGuardForcedInstallReport.mainProcess.missingUpdaterSubPatches, null, 2),
      );
    }
    if (earlyGuardForcedInstallReport.blockingReasons.length === 0) {
      fail("expected early-guard scheduleForcedUpdateInstall drift to populate blockingReasons");
    }

    // 10b. Negative-boundary check — scheduleForcedUpdateInstallAt(...) without scheduleForcedUpdateInstall(){...}
    //      must NOT false-positive as a missing scheduleForcedUpdateInstall sub-patch
    const renamedForcedInstallHelperDir = join(tmpDir, "extracted-forced-install-at-helper");
    const renamedForcedInstallHelperBody = MAIN_UPDATER_26803_BODY.replace(
      "scheduleForcedUpdateInstall(){this.forcedUpdateTimer&&=(clearTimeout(this.forcedUpdateTimer),null);let e=this.getRelaunchNotificationPolicy();if(!this.isUpdateReady){this.setRelaunchNotice(null);return}}",
      "scheduleForcedUpdateInstallAt(e){return e}",
    );
    if (renamedForcedInstallHelperBody === MAIN_UPDATER_26803_BODY) {
      fail("test fixture bug: failed to replace scheduleForcedUpdateInstall with scheduleForcedUpdateInstallAt");
    }
    writeExtractedDir(
      renamedForcedInstallHelperDir,
      createModernFixtureFiles({
        [MAIN_UPDATER_FILENAME]: renamedForcedInstallHelperBody,
      }),
    );
    const renamedForcedInstallHelperReport = verifyBundleAdaptation({
      inputPath: renamedForcedInstallHelperDir,
      appBundlePath: fakeAppDir,
    });
    if (renamedForcedInstallHelperReport.verdict !== "ready-for-adaptation") {
      fail(
        `expected scheduleForcedUpdateInstallAt(...) not to false-positive scheduleForcedUpdateInstall check, got ${renamedForcedInstallHelperReport.verdict}`,
        JSON.stringify(renamedForcedInstallHelperReport, null, 2),
      );
    }
    if (renamedForcedInstallHelperReport.mainProcess.missingUpdaterSubPatches.length !== 0) {
      fail(
        "expected zero missingUpdaterSubPatches when only scheduleForcedUpdateInstallAt(...) exists",
        JSON.stringify(renamedForcedInstallHelperReport.mainProcess.missingUpdaterSubPatches, null, 2),
      );
    }

    // 10c. Negative case — second unpatched scheduleForcedUpdateInstall or patched snippet in comment
    //      must NOT mask an unpatched scheduleForcedUpdateInstall method in the same file
    const secondForcedInstallUnpatchedDir = join(tmpDir, "extracted-second-forced-install-unpatched");
    const secondForcedInstallUnpatchedBody = [
      MAIN_UPDATER_26803_BODY,
      "class SecondaryUpdaterController{scheduleForcedUpdateInstall(){if(!this.isUpdateReady){this.setRelaunchNotice(null);return}this.forcedUpdateTimer&&=(clearTimeout(this.forcedUpdateTimer),null);}}",
      "",
    ].join("\n");
    writeExtractedDir(
      secondForcedInstallUnpatchedDir,
      createModernFixtureFiles({
        [MAIN_UPDATER_FILENAME]: secondForcedInstallUnpatchedBody,
      }),
    );
    const secondForcedInstallUnpatchedReport = verifyBundleAdaptation({
      inputPath: secondForcedInstallUnpatchedDir,
      appBundlePath: fakeAppDir,
    });
    if (secondForcedInstallUnpatchedReport.verdict !== "needs-signature-update") {
      fail(
        `expected second unpatched scheduleForcedUpdateInstall to fail with needs-signature-update, got ${secondForcedInstallUnpatchedReport.verdict}`,
        JSON.stringify(secondForcedInstallUnpatchedReport, null, 2),
      );
    }
    if (
      !secondForcedInstallUnpatchedReport.mainProcess.missingUpdaterSubPatches.some(
        (entry) => entry.subPatch === "scheduleForcedUpdateInstall",
      )
    ) {
      fail(
        "expected missingUpdaterSubPatches to flag second unpatched scheduleForcedUpdateInstall",
        JSON.stringify(secondForcedInstallUnpatchedReport.mainProcess.missingUpdaterSubPatches, null, 2),
      );
    }

    const commentedForcedInstallDir = join(tmpDir, "extracted-commented-forced-install");
    const commentedForcedInstallBody = earlyGuardForcedInstallBody.replace(
      "installForcedUpdate(){this.installUpdatesIfAvailable()}",
      "/* scheduleForcedUpdateInstall(){if((()=>{try{}}this.forcedUpdateTimer&&=(clearTimeout(this.forcedUpdateTimer),null),this.setRelaunchNotice(null);return}this.forcedUpdateTimer&&= */installForcedUpdate(){this.installUpdatesIfAvailable()}",
    );
    writeExtractedDir(
      commentedForcedInstallDir,
      createModernFixtureFiles({
        [MAIN_UPDATER_FILENAME]: commentedForcedInstallBody,
      }),
    );
    const commentedForcedInstallReport = verifyBundleAdaptation({
      inputPath: commentedForcedInstallDir,
      appBundlePath: fakeAppDir,
    });
    if (commentedForcedInstallReport.verdict !== "needs-signature-update") {
      fail(
        `expected commented patched snippet not to mask unpatched scheduleForcedUpdateInstall, got ${commentedForcedInstallReport.verdict}`,
        JSON.stringify(commentedForcedInstallReport, null, 2),
      );
    }
    if (
      !commentedForcedInstallReport.mainProcess.missingUpdaterSubPatches.some(
        (entry) => entry.subPatch === "scheduleForcedUpdateInstall",
      )
    ) {
      fail(
        "expected missingUpdaterSubPatches to flag unpatched scheduleForcedUpdateInstall even when a comment contains patched substrings",
        JSON.stringify(commentedForcedInstallReport.mainProcess.missingUpdaterSubPatches, null, 2),
      );
    }

    // 11. Negative case — setAutomaticBackgroundDownloadsEnabledForMac sub-patch drift
    const driftedBgDownloadsDir = join(tmpDir, "extracted-drifted-bg-downloads");
    const driftedBgDownloadsBody = MAIN_UPDATER_26803_BODY.replace("e&&!t&&p()", "e&&!t&&void p()");
    if (driftedBgDownloadsBody === MAIN_UPDATER_26803_BODY) {
      fail("test fixture bug: failed to mutate setAutomaticBackgroundDownloadsEnabledForMac callback call");
    }
    writeExtractedDir(
      driftedBgDownloadsDir,
      createModernFixtureFiles({
        [MAIN_UPDATER_FILENAME]: driftedBgDownloadsBody,
      }),
    );

    const driftedBgDownloadsReport = verifyBundleAdaptation({
      inputPath: driftedBgDownloadsDir,
      appBundlePath: fakeAppDir,
    });
    if (driftedBgDownloadsReport.verdict !== "needs-signature-update") {
      fail(
        `expected setAutomaticBackgroundDownloadsEnabledForMac sub-patch drift to fail with needs-signature-update, got ${driftedBgDownloadsReport.verdict}`,
        JSON.stringify(driftedBgDownloadsReport, null, 2),
      );
    }
    if (driftedBgDownloadsReport.mainProcess.updaterPatchedFiles.length !== 1) {
      fail(
        `expected primary updater regex to still match 1 file when setAutomaticBackgroundDownloadsEnabledForMac drifted, got ${driftedBgDownloadsReport.mainProcess.updaterPatchedFiles.length}`,
        JSON.stringify(driftedBgDownloadsReport.mainProcess, null, 2),
      );
    }
    if (
      !driftedBgDownloadsReport.mainProcess.missingUpdaterSubPatches.some(
        (entry) => entry.subPatch === "setAutomaticBackgroundDownloadsEnabledForMac",
      )
    ) {
      fail(
        "expected missingUpdaterSubPatches to flag setAutomaticBackgroundDownloadsEnabledForMac",
        JSON.stringify(driftedBgDownloadsReport.mainProcess.missingUpdaterSubPatches, null, 2),
      );
    }
    if (driftedBgDownloadsReport.blockingReasons.length === 0) {
      fail("expected setAutomaticBackgroundDownloadsEnabledForMac drift to populate blockingReasons");
    }

    // 11b. Edge cases for setAutomaticBackgroundDownloadsEnabledForMac:
    //      - class-field null initialization (including spaced `= null`) must NOT false-positive
    //      - reordered/unpatched setter before patched interval + later `,this.updater=null` MUST fail
    //      - spaced assignment drift & legacy build-5488 callback drift MUST fail
    const ctorNullInitUpdaterDir = join(tmpDir, "extracted-ctor-null-init-updater");
    const ctorNullInitUpdaterBody = MAIN_UPDATER_26803_BODY.replace(
      "class SparkleUpdaterController{",
      "class SparkleUpdaterController{constructor(){this.setAutomaticBackgroundDownloadsEnabledForMac = null,this.updater=null}",
    );
    writeExtractedDir(
      ctorNullInitUpdaterDir,
      createModernFixtureFiles({
        [MAIN_UPDATER_FILENAME]: ctorNullInitUpdaterBody,
      }),
    );
    const ctorNullInitUpdaterReport = verifyBundleAdaptation({
      inputPath: ctorNullInitUpdaterDir,
      appBundlePath: fakeAppDir,
    });
    if (
      ctorNullInitUpdaterReport.verdict !== "ready-for-adaptation" ||
      ctorNullInitUpdaterReport.mainProcess.missingUpdaterSubPatches.length !== 0
    ) {
      fail(
        "expected constructor class-field null initialization not to false-positive setAutomaticBackgroundDownloadsEnabledForMac check",
        JSON.stringify(ctorNullInitUpdaterReport, null, 2),
      );
    }

    const reorderedSetterUpdaterDir = join(tmpDir, "extracted-reordered-setter-updater");
    const reorderedSetterUpdaterBody = [
      "\"use strict\";",
      "class SparkleUpdaterController{",
      "initialize(){this.setAutomaticBackgroundDownloadsEnabledForMac=e=>{c.setAutomaticBackgroundDownloadsEnabled(e),e&&d()};let f=XB();f>0&&setInterval(d,f).unref(),d()}",
      "dispose(){this.timer=null,this.updater=null}",
      "}",
      "module.exports={SparkleUpdaterController};",
      "",
    ].join("\n");
    writeExtractedDir(
      reorderedSetterUpdaterDir,
      createModernFixtureFiles({
        [MAIN_UPDATER_FILENAME]: reorderedSetterUpdaterBody,
      }),
    );
    const reorderedSetterUpdaterReport = verifyBundleAdaptation({
      inputPath: reorderedSetterUpdaterDir,
      appBundlePath: fakeAppDir,
    });
    if (
      reorderedSetterUpdaterReport.verdict !== "needs-signature-update" ||
      !reorderedSetterUpdaterReport.mainProcess.missingUpdaterSubPatches.some(
        (entry) => entry.subPatch === "setAutomaticBackgroundDownloadsEnabledForMac",
      )
    ) {
      fail(
        "expected unpatched reordered setter followed by patched interval and later ,this.updater=null to flag setAutomaticBackgroundDownloadsEnabledForMac",
        JSON.stringify(reorderedSetterUpdaterReport, null, 2),
      );
    }

    const spacedSetterDriftDir = join(tmpDir, "extracted-spaced-setter-drift");
    const spacedSetterDriftBody = [
      "\"use strict\";",
      "class SparkleUpdaterController{",
      "initialize(){this.setAutomaticBackgroundDownloadsEnabledForMac = e=>{c.setAutomaticBackgroundDownloadsEnabled(e),e&&d()},this.updater={checkForUpdates:async()=>{c.checkForUpdates()},installUpdatesIfAvailable:async()=>{c.installUpdatesIfAvailable()}};let f=XB();f>0&&setInterval(d,f).unref(),d()}",
      "}",
      "module.exports={SparkleUpdaterController};",
      "",
    ].join("\n");
    writeExtractedDir(
      spacedSetterDriftDir,
      createModernFixtureFiles({
        [MAIN_UPDATER_FILENAME]: spacedSetterDriftBody,
      }),
    );
    const spacedSetterDriftReport = verifyBundleAdaptation({
      inputPath: spacedSetterDriftDir,
      appBundlePath: fakeAppDir,
    });
    if (
      spacedSetterDriftReport.verdict !== "needs-signature-update" ||
      !spacedSetterDriftReport.mainProcess.missingUpdaterSubPatches.some(
        (entry) => entry.subPatch === "setAutomaticBackgroundDownloadsEnabledForMac",
      )
    ) {
      fail(
        "expected whitespace drift on this.setAutomaticBackgroundDownloadsEnabledForMac = ... to flag setAutomaticBackgroundDownloadsEnabledForMac",
        JSON.stringify(spacedSetterDriftReport, null, 2),
      );
    }

    const legacyCallbackDriftedBgDir = join(tmpDir, "extracted-legacy-callback-drifted-bg");
    const legacyCallbackDriftedBgBody = [
      "\"use strict\";",
      "class SparkleUpdaterController{",
      "initialize(){let f=()=>{try{l.checkForUpdatesInBackground()}catch(e){}};if(this.setAutomaticBackgroundDownloadsEnabledForMac=e=>{l.setAutomaticBackgroundDownloadsEnabled(e),e&&!t&&void f()},this.updater={checkForUpdates:async()=>{l.checkForUpdates()},installUpdatesIfAvailable:async()=>{l.installUpdatesIfAvailable()}},!t){let e=HV();e>0&&setInterval(f,e).unref(),f()}}",
      "}",
      "module.exports={SparkleUpdaterController};",
      "",
    ].join("\n");
    writeExtractedDir(
      legacyCallbackDriftedBgDir,
      createModernFixtureFiles({
        [MAIN_UPDATER_FILENAME]: legacyCallbackDriftedBgBody,
      }),
    );
    const legacyCallbackDriftedBgReport = verifyBundleAdaptation({
      inputPath: legacyCallbackDriftedBgDir,
      appBundlePath: fakeAppDir,
    });
    if (
      legacyCallbackDriftedBgReport.verdict !== "needs-signature-update" ||
      legacyCallbackDriftedBgReport.mainProcess.updaterPatchedFiles.length !== 1 ||
      !legacyCallbackDriftedBgReport.mainProcess.missingUpdaterSubPatches.some(
        (entry) => entry.subPatch === "setAutomaticBackgroundDownloadsEnabledForMac",
      )
    ) {
      fail(
        "expected legacy build-5488 callback updater with drifted setAutomaticBackgroundDownloadsEnabledForMac to flag missingUpdaterSubPatches",
        JSON.stringify(legacyCallbackDriftedBgReport, null, 2),
      );
    }

    // 12. Non-false-positive .vite/build heuristics (Finding #2 regression) + 26.1117-style schema drift check
    const benignViteBuildDir = join(tmpDir, "extracted-benign-vite-build");
    writeExtractedDir(
      benignViteBuildDir,
      createModernFixtureFiles({
        ".vite/build/power-state.js":
          "\"use strict\";\nmodule.exports = { defaults: { preventSleepWhileRunning: false } };\n",
        ".vite/build/updater-caller.js":
          "\"use strict\";\nfunction toggle(u){ if (u.setAutomaticBackgroundDownloadsEnabledForMac === null || u.setAutomaticBackgroundDownloadsEnabledForMac == null) return; u.setAutomaticBackgroundDownloadsEnabledForMac(true); u.scheduleForcedUpdateInstall(); }\nmodule.exports = { toggle };\n",
      }),
    );

    const benignViteBuildReport = verifyBundleAdaptation({
      inputPath: benignViteBuildDir,
      appBundlePath: fakeAppDir,
    });
    if (benignViteBuildReport.verdict !== "ready-for-adaptation") {
      fail(
        `expected benign power-state.js and updater-caller.js not to break verdict, got ${benignViteBuildReport.verdict}`,
        JSON.stringify(benignViteBuildReport, null, 2),
      );
    }
    if (benignViteBuildReport.mainProcess.schemaUnpatchedCandidates.length !== 0) {
      fail(
        "expected plain object { preventSleepWhileRunning: false } not to trigger schemaUnpatchedCandidates",
        JSON.stringify(benignViteBuildReport.mainProcess.schemaUnpatchedCandidates, null, 2),
      );
    }
    if (benignViteBuildReport.mainProcess.updaterUnpatchedCandidates.length !== 0) {
      fail(
        "expected updater method call sites not to trigger updaterUnpatchedCandidates",
        JSON.stringify(benignViteBuildReport.mainProcess.updaterUnpatchedCandidates, null, 2),
      );
    }

    const drifted261117SchemaDir = join(tmpDir, "extracted-drifted-261117-schema");
    writeExtractedDir(
      drifted261117SchemaDir,
      createModernFixtureFiles({
        ".vite/build/drifted-schema-261117.js":
          "\"use strict\";\nconst s={preventSleepWhileRunning:(0,t_.IZ)({default:!1})};\nmodule.exports={s};\n",
      }),
    );
    const drifted261117SchemaReport = verifyBundleAdaptation({
      inputPath: drifted261117SchemaDir,
      appBundlePath: fakeAppDir,
    });
    if (drifted261117SchemaReport.verdict !== "needs-signature-update") {
      fail(
        `expected 26.1117-style drifted schema candidate to fail with needs-signature-update, got ${drifted261117SchemaReport.verdict}`,
        JSON.stringify(drifted261117SchemaReport, null, 2),
      );
    }
    if (
      !drifted261117SchemaReport.mainProcess.schemaUnpatchedCandidates.includes(
        ".vite/build/drifted-schema-261117.js",
      )
    ) {
      fail(
        "expected 26.1117-style (0,t_.IZ)({...}) schema definition to remain detected in schemaUnpatchedCandidates",
        JSON.stringify(drifted261117SchemaReport.mainProcess.schemaUnpatchedCandidates, null, 2),
      );
    }

    // 13. Negative case — non-direct .vite/build/nested/window-all-closed-TestUpd.js failure
    const nestedUpdaterPath = ".vite/build/nested/window-all-closed-TestUpd.js";
    const nestedUpdaterDir = join(tmpDir, "extracted-nested-updater");
    writeExtractedDir(
      nestedUpdaterDir,
      createModernFixtureFiles({
        [MAIN_UPDATER_FILENAME]: null,
        [nestedUpdaterPath]: MAIN_UPDATER_26803_BODY,
      }),
    );

    const nestedUpdaterReport = verifyBundleAdaptation({
      inputPath: nestedUpdaterDir,
      appBundlePath: fakeAppDir,
    });
    if (nestedUpdaterReport.verdict !== "needs-signature-update") {
      fail(
        `expected non-direct .vite/build nested updater to fail with needs-signature-update, got ${nestedUpdaterReport.verdict}`,
        JSON.stringify(nestedUpdaterReport, null, 2),
      );
    }
    if (!nestedUpdaterReport.mainProcess.nonDirectChildFiles.includes(nestedUpdaterPath)) {
      fail(
        `expected mainProcess.nonDirectChildFiles to include ${nestedUpdaterPath}`,
        JSON.stringify(nestedUpdaterReport.mainProcess.nonDirectChildFiles, null, 2),
      );
    }
    if (nestedUpdaterReport.blockingReasons.length === 0) {
      fail("expected non-direct .vite/build nested updater to populate blockingReasons");
    }

    // 14. Whitelisted build (.app with latestSupportedVersionKey) & standalone .asar input
    const latestSupportedKey = latestSupportedVersionKey();
    const [supportedVersion, supportedBuild] = latestSupportedKey.split("+", 2);
    if (!supportedVersion || !supportedBuild) {
      fail(`test fixture bug: unable to split latestSupportedVersionKey "${latestSupportedKey}"`);
    }
    const supportedFakeAppDir = join(tmpDir, "SupportedCodex.app");
    prepareCandidateFakeApp({
      appDir: supportedFakeAppDir,
      appVersion: supportedVersion,
      appBuild: supportedBuild,
      appAsarContent: asarBuffer,
    });

    const supportedReport = verifyBundleAdaptation({
      inputPath: supportedFakeAppDir,
    });
    if (supportedReport.verdict !== "ready-for-adaptation") {
      fail(
        `expected whitelisted build verification to pass with ready-for-adaptation, got ${supportedReport.verdict}`,
        JSON.stringify(supportedReport, null, 2),
      );
    }
    if (supportedReport.detectedVersionKey !== latestSupportedKey) {
      fail(
        `expected detectedVersionKey ${latestSupportedKey}, got ${String(supportedReport.detectedVersionKey)}`,
      );
    }
    if (supportedReport.whitelistStatus !== "supported") {
      fail(
        `expected whitelisted build to report whitelistStatus supported, got ${supportedReport.whitelistStatus}`,
      );
    }
    if (supportedReport.policyFallbackUsed || supportedReport.policyVersionKey !== latestSupportedKey) {
      fail(
        `expected whitelisted build to use exact policy without fallback, got fallback=${String(supportedReport.policyFallbackUsed)} policy=${supportedReport.policyVersionKey}`,
      );
    }

    const standaloneAsarPath = join(tmpDir, "standalone-app.asar");
    writeFileSync(standaloneAsarPath, asarBuffer);
    const expectedStandaloneAsarSha256 = sha256File(standaloneAsarPath);

    const standaloneAsarReport = verifyBundleAdaptation({
      inputPath: standaloneAsarPath,
    });
    if (standaloneAsarReport.sourceKind !== "asar") {
      fail(`expected standalone .asar sourceKind to be asar, got ${standaloneAsarReport.sourceKind}`);
    }
    if (standaloneAsarReport.verdict !== "ready-for-adaptation") {
      fail(
        `expected standalone .asar verdict ready-for-adaptation, got ${standaloneAsarReport.verdict}`,
        JSON.stringify(standaloneAsarReport, null, 2),
      );
    }
    if (standaloneAsarReport.whitelistStatus !== "unknown") {
      fail(
        `expected standalone .asar whitelistStatus unknown, got ${standaloneAsarReport.whitelistStatus}`,
      );
    }
    if (
      !standaloneAsarReport.integrity ||
      !standaloneAsarReport.integrity.unchanged ||
      standaloneAsarReport.integrity.appAsarSha256Before !== expectedStandaloneAsarSha256 ||
      standaloneAsarReport.integrity.appAsarSha256After !== expectedStandaloneAsarSha256 ||
      standaloneAsarReport.integrity.appAsarSha256Before !==
        standaloneAsarReport.integrity.appAsarSha256After
    ) {
      fail(
        "expected standalone .asar integrity to record unchanged matching appAsarSha256Before/After hashes",
        JSON.stringify(standaloneAsarReport.integrity, null, 2),
      );
    }

    // 15. Malformed/truncated ASAR bounds rejection
    const truncatedBoundsAsarPath = join(tmpDir, "truncated-bounds.asar");
    writeFileSync(truncatedBoundsAsarPath, asarBuffer.subarray(0, asarBuffer.length - 10));
    assertThrowsError(
      () => {
        verifyBundleAdaptation({ inputPath: truncatedBoundsAsarPath });
      },
      /exceeds archive bounds/i,
      "truncated ASAR bounds rejection",
    );

    const tinyCorruptAsarPath = join(tmpDir, "tiny-corrupt.asar");
    writeFileSync(tinyCorruptAsarPath, Buffer.from("not-an-asar", "utf8"));
    assertThrowsError(
      () => {
        verifyBundleAdaptation({ inputPath: tinyCorruptAsarPath });
      },
      /Invalid ASAR archive|smaller than 16 bytes/i,
      "tiny corrupt ASAR header rejection",
    );

    const invalidDimsAsarPath = join(tmpDir, "invalid-dims.asar");
    const invalidDimsBuffer = Buffer.alloc(32);
    invalidDimsBuffer.writeUInt32LE(4, 0);
    invalidDimsBuffer.writeUInt32LE(4, 4); // headerPickleSize < 8
    invalidDimsBuffer.writeUInt32LE(0, 8);
    invalidDimsBuffer.writeUInt32LE(0, 12);
    writeFileSync(invalidDimsAsarPath, invalidDimsBuffer);
    assertThrowsError(
      () => {
        verifyBundleAdaptation({ inputPath: invalidDimsAsarPath });
      },
      /Invalid ASAR header dimensions/i,
      "invalid ASAR header dimensions rejection",
    );

    const corruptJsonAsarPath = join(tmpDir, "corrupt-json.asar");
    const badJson = Buffer.from("{not-valid-json", "utf8");
    const alignedBadJson = align4(badJson.length);
    const badJsonPayloadSize = 4 + alignedBadJson;
    const badJsonPickleSize = 4 + badJsonPayloadSize;
    const corruptJsonBuffer = Buffer.alloc(16 + alignedBadJson);
    corruptJsonBuffer.writeUInt32LE(4, 0);
    corruptJsonBuffer.writeUInt32LE(badJsonPickleSize, 4);
    corruptJsonBuffer.writeUInt32LE(badJsonPayloadSize, 8);
    corruptJsonBuffer.writeUInt32LE(badJson.length, 12);
    badJson.copy(corruptJsonBuffer, 16);
    writeFileSync(corruptJsonAsarPath, corruptJsonBuffer);
    assertThrowsError(
      () => {
        verifyBundleAdaptation({ inputPath: corruptJsonAsarPath });
      },
      /Failed to parse ASAR header JSON/i,
      "corrupt ASAR header JSON rejection",
    );

    // 15b. Unpacked ASAR entry handling (present in .asar.unpacked vs missing warning)
    const unpackedAsarPath = join(tmpDir, "with-unpacked.asar");
    writeFileSync(
      unpackedAsarPath,
      buildAsarArchive(modernFiles, new Set([MAIN_UPDATER_FILENAME])),
    );
    const missingUnpackedReport = verifyBundleAdaptation({ inputPath: unpackedAsarPath });
    if (missingUnpackedReport.verdict !== "needs-signature-update") {
      fail(
        `expected missing unpacked updater ASAR entry to fail with needs-signature-update, got ${missingUnpackedReport.verdict}`,
        JSON.stringify(missingUnpackedReport, null, 2),
      );
    }
    assertContains(
      missingUnpackedReport.warnings.join("\n"),
      /Unpacked ASAR entry.*window-all-closed-TestUpd\.js/i,
      "expected missing unpacked ASAR entry to record an explicit warning",
    );

    const unpackedUpdaterFile = join(`${unpackedAsarPath}.unpacked`, MAIN_UPDATER_FILENAME);
    mkdirSync(dirname(unpackedUpdaterFile), { recursive: true });
    writeFileSync(unpackedUpdaterFile, MAIN_UPDATER_26803_BODY, "utf8");
    const presentUnpackedReport = verifyBundleAdaptation({ inputPath: unpackedAsarPath });
    if (
      presentUnpackedReport.verdict !== "ready-for-adaptation" ||
      presentUnpackedReport.mainProcess.updaterPatchedFiles.length !== 1
    ) {
      fail(
        "expected present unpacked ASAR entry to be read and verified cleanly",
        JSON.stringify(presentUnpackedReport, null, 2),
      );
    }

    // 16. Warnings on unexpected CFBundleIdentifier and unwhitelisted explicit --policy-version
    const unexpectedBundleIdAppDir = join(tmpDir, "UnexpectedBundleId.app");
    prepareCandidateFakeApp({
      appDir: unexpectedBundleIdAppDir,
      bundleIdentifier: "com.example.other-app",
      appAsarContent: asarBuffer,
    });
    const unexpectedBundleIdReport = verifyBundleAdaptation({
      inputPath: unexpectedBundleIdAppDir,
    });
    if (unexpectedBundleIdReport.verdict !== "ready-for-adaptation") {
      fail(
        `expected unexpected CFBundleIdentifier to warn without blocking, got ${unexpectedBundleIdReport.verdict}`,
        JSON.stringify(unexpectedBundleIdReport, null, 2),
      );
    }
    assertContains(
      unexpectedBundleIdReport.warnings.join("\n"),
      /CFBundleIdentifier.*com\.example\.other-app/i,
      "expected unexpected CFBundleIdentifier to emit a clear warning",
    );

    const unwhitelistedPolicyReport = verifyBundleAdaptation({
      inputPath: extractedDir,
      appBundlePath: fakeAppDir,
      policyVersionKey: CANDIDATE_VERSION_KEY,
    });
    if (
      unwhitelistedPolicyReport.policyFallbackUsed ||
      unwhitelistedPolicyReport.policyVersionKey !== CANDIDATE_VERSION_KEY
    ) {
      fail(
        `expected explicit unwhitelisted policy version to be used directly, got fallback=${String(unwhitelistedPolicyReport.policyFallbackUsed)} policy=${unwhitelistedPolicyReport.policyVersionKey}`,
      );
    }
    assertContains(
      unwhitelistedPolicyReport.warnings.join("\n"),
      /runtimePatchNoPluginTargetsVersionKeys/i,
      "expected unwhitelisted explicit --policy-version to warn about runtimePatchNoPluginTargetsVersionKeys",
    );
    assertContains(
      unwhitelistedPolicyReport.warnings.join("\n"),
      CANDIDATE_VERSION_KEY,
      "expected unwhitelisted explicit --policy-version warning to include the passed version key",
    );
    const pluginModalUnderUnwhitelistedPolicy = findRendererTarget(
      unwhitelistedPolicyReport,
      "Plugin install modal content",
    );
    if (pluginModalUnderUnwhitelistedPolicy.status === "skipped-by-policy") {
      fail(
        "expected legacy Plugins target to remain active (not skipped-by-policy) for unwhitelisted explicit --policy-version",
        JSON.stringify(pluginModalUnderUnwhitelistedPolicy, null, 2),
      );
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}
