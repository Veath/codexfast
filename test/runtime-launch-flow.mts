import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { assertContains, assertNotContains, fail } from "./helpers/assertions.mts";
import { prepareFakeApp as prepareFakeAppHelper } from "./helpers/fake-app.mts";
import {
  assertNoCodesignCalls as assertNoCodesignCallsHelper,
  assertNoLaunchCalls as assertNoLaunchCallsHelper,
  assertNoNpmCalls as assertNoNpmCallsHelper,
  assertNoTccutilCalls as assertNoTccutilCallsHelper,
  readOutput,
  runScript as runScriptHelper,
  setupStubs as setupStubsHelper,
} from "./helpers/script-harness.mts";
import { runBundleAdaptationSuite } from "./suites/bundle-adaptation-suite.mts";
import { runGeneratedCliSuite } from "./suites/generated-cli-suite.mts";
import { runRuntimePatchSuite } from "./suites/runtime-patch-suite.mts";

const rootDir = resolve(process.env.CODEXFAST_TEST_ROOT ?? process.cwd());
const tmpDir = mkdtempSync(join(tmpdir(), "codexfast-test."));
const stubBin = join(tmpDir, "bin");
const markerFile = join(tmpDir, "native-tools.log");
const packageVersion = JSON.parse(readFileSync(join(rootDir, "package.json"), "utf8")).version as string;

function setupStubs(): void {
  setupStubsHelper(stubBin, markerFile);
}

function prepareFakeApp(
  appDir: string,
  appVersion = "26.415.40636",
  appBuild = "1799",
): void {
  prepareFakeAppHelper({
    appDir,
    appVersion,
    appBuild,
  });
}

function runScript(
  appDir: string,
  input: string,
  outputFile: string,
  extraEnv: Record<string, string> = {},
): void {
  runScriptHelper({ rootDir, stubBin, appDir, input, outputFile, extraEnv });
}

function runScriptCommand(
  appDir: string,
  args: string[],
  outputFile: string,
  extraEnv: Record<string, string> = {},
): void {
  runScriptHelper({
    rootDir,
    stubBin,
    appDir,
    input: "",
    outputFile,
    args,
    extraEnv,
  });
}

function assertNoCodesignCalls(outputFile: string): void {
  assertNoCodesignCallsHelper(markerFile, outputFile);
}

function assertNoTccutilCalls(outputFile: string): void {
  assertNoTccutilCallsHelper(markerFile, outputFile);
}

function assertNoNpmCalls(outputFile: string): void {
  assertNoNpmCallsHelper(markerFile, outputFile);
}

function assertNoLaunchCalls(outputFile: string): void {
  assertNoLaunchCallsHelper(markerFile, outputFile);
}

function assertNoBundleMutationTools(outputFile: string): void {
  assertNoCodesignCalls(outputFile);
  assertNoNpmCalls(outputFile);
  assertNoTccutilCalls(outputFile);
}

function assertOutputOrder(
  output: string,
  earlier: string,
  later: string,
  message: string,
): void {
  const earlierIndex = output.indexOf(earlier);
  const laterIndex = output.indexOf(later);
  if (earlierIndex === -1 || laterIndex === -1 || earlierIndex >= laterIndex) {
    fail(message, output);
  }
}

function main(): void {
  runGeneratedCliSuite(rootDir);
  runRuntimePatchSuite();
  runBundleAdaptationSuite(rootDir);
  setupStubs();

  const helpOutput = join(tmpDir, "help-output.txt");
  runScriptCommand(join(tmpDir, "MissingForHelp.app"), ["help"], helpOutput);
  assertContains(readOutput(helpOutput), `codexfast ${packageVersion}`, "expected help to print the current package version", readOutput(helpOutput));
  assertContains(readOutput(helpOutput), "Commands:", "expected help to list commands", readOutput(helpOutput));
  assertContains(readOutput(helpOutput), "launch             Launch Codex with runtime patches", "expected help to list runtime launch mode", readOutput(helpOutput));
  assertContains(readOutput(helpOutput), "version", "expected help to include version command", readOutput(helpOutput));
  assertNotContains(readOutput(helpOutput), "status", "expected help not to advertise legacy status command", readOutput(helpOutput));
  assertNotContains(readOutput(helpOutput), "apply", "expected help not to advertise legacy apply command", readOutput(helpOutput));
  assertNotContains(readOutput(helpOutput), "repair", "expected help not to advertise hidden repair cleanup command", readOutput(helpOutput));
  assertNotContains(readOutput(helpOutput), "restore", "expected help not to advertise legacy restore command", readOutput(helpOutput));
  assertNotContains(readOutput(helpOutput), "watcher", "expected help not to advertise legacy watcher commands", readOutput(helpOutput));
  assertNotContains(readOutput(helpOutput), "--quiet", "expected help not to advertise the legacy quiet marker", readOutput(helpOutput));
  assertNotContains(readOutput(helpOutput), "__selftest-cdp-frame", "expected help not to list the hidden CDP self-test command", readOutput(helpOutput));
  assertNotContains(readOutput(helpOutput), "__selftest-runtime-url", "expected help not to list the hidden runtime URL self-test command", readOutput(helpOutput));
  assertNotContains(readOutput(helpOutput), "__selftest-runtime-patch-body", "expected help not to list the hidden runtime patch body self-test command", readOutput(helpOutput));
  assertNotContains(readOutput(helpOutput), "__selftest-legacy", "expected help not to list removed legacy self-test commands", readOutput(helpOutput));

  const menuOutput = join(tmpDir, "menu-output.txt");
  prepareFakeApp(join(tmpDir, "Menu.app"));
  runScript(join(tmpDir, "Menu.app"), "q\n", menuOutput);
  assertContains(readOutput(menuOutput), "1) Launch Codex with runtime patches", "expected no-arg menu to list runtime launch mode", readOutput(menuOutput));
  assertNotContains(readOutput(menuOutput), "2) Check current status", "expected no-arg menu to remove legacy status option", readOutput(menuOutput));
  assertNotContains(readOutput(menuOutput), "Apply legacy bundle patches", "expected no-arg menu to remove legacy apply option", readOutput(menuOutput));
  assertNotContains(readOutput(menuOutput), "Restore legacy bundle patch backups", "expected no-arg menu to remove legacy restore option", readOutput(menuOutput));
  assertNotContains(readOutput(menuOutput), "auto-repair watcher", "expected no-arg menu to remove watcher options", readOutput(menuOutput));
  assertNoBundleMutationTools(menuOutput);

  for (const removedCommand of ["status", "apply", "restore", "install-watcher", "uninstall-watcher", "__selftest-legacy-apply"]) {
    const removedCommandOutput = join(tmpDir, `removed-command-${removedCommand}.txt`);
    runScriptCommand(join(tmpDir, `MissingFor${removedCommand}.app`), [removedCommand], removedCommandOutput, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
    assertContains(readOutput(removedCommandOutput), "Commands:", `expected removed command ${removedCommand} to print help`, readOutput(removedCommandOutput));
    assertNotContains(readOutput(removedCommandOutput), `Action: ${removedCommand}`, `expected removed command ${removedCommand} not to run`, readOutput(removedCommandOutput));
    assertNoBundleMutationTools(removedCommandOutput);
  }

  const versionOutput = join(tmpDir, "version-output.txt");
  runScriptCommand(join(tmpDir, "MissingForVersion.app"), ["version"], versionOutput);
  if (readOutput(versionOutput).trim() !== `codexfast ${packageVersion}`) {
    fail("expected version command to print only the current package version", readOutput(versionOutput));
  }

  const cdpEncodeOutput = join(tmpDir, "cdp-encode-output.txt");
  runScriptCommand(join(tmpDir, "MissingForCdpSelfTest.app"), ["__selftest-cdp-frame"], cdpEncodeOutput);
  assertContains(readOutput(cdpEncodeOutput), "CDP frame self-test passed", "expected CDP frame self-test to cover large frames", readOutput(cdpEncodeOutput));

  const runtimeUrlOutput = join(tmpDir, "runtime-url-output.txt");
  runScriptCommand(join(tmpDir, "MissingForRuntimeUrlSelfTest.app"), ["__selftest-runtime-url"], runtimeUrlOutput);
  assertContains(readOutput(runtimeUrlOutput), "Runtime URL self-test passed", "expected runtime URL self-test to cover current and legacy asset URLs", readOutput(runtimeUrlOutput));

  const runtimePatchBodyOutput = join(tmpDir, "runtime-patch-body-output.txt");
  runScriptCommand(join(tmpDir, "MissingForRuntimePatchBodySelfTest.app"), ["__selftest-runtime-patch-body"], runtimePatchBodyOutput);
  assertContains(readOutput(runtimePatchBodyOutput), "Runtime patch body self-test passed", "expected generated CLI runtime patch engine to patch JS bodies", readOutput(runtimePatchBodyOutput));

  const repairCleanupOutput = join(tmpDir, "repair-cleanup-output.txt");
  const repairCleanupHome = join(tmpDir, "repair-cleanup-home");
  const repairCleanupPlist = join(repairCleanupHome, "Library", "LaunchAgents", "com.codexfast.watcher.plist");
  const repairCleanupRuntime = join(repairCleanupHome, "Library", "Application Support", "codexfast", "codexfast-watcher.js");
  mkdirSync(join(repairCleanupHome, "Library", "LaunchAgents"), { recursive: true });
  mkdirSync(join(repairCleanupHome, "Library", "Application Support", "codexfast"), { recursive: true });
  writeFileSync(repairCleanupPlist, "stale watcher plist");
  writeFileSync(repairCleanupRuntime, "stale watcher runtime");
  runScriptCommand(join(tmpDir, "MissingForRepairCleanup.app"), ["repair"], repairCleanupOutput, { HOME: repairCleanupHome });
  if (existsSync(repairCleanupPlist) || existsSync(repairCleanupRuntime)) {
    fail("expected hidden repair compatibility command to remove watcher files even when Codex.app is missing", readOutput(repairCleanupOutput));
  }
  assertContains(readOutput(repairCleanupOutput), "Removed legacy auto-repair watcher.", "expected hidden repair compatibility command to report watcher cleanup", readOutput(repairCleanupOutput));
  assertNotContains(readOutput(repairCleanupOutput), "Codex resources directory not found", "expected hidden repair compatibility command to skip Codex.app resource checks", readOutput(repairCleanupOutput));
  assertNoBundleMutationTools(repairCleanupOutput);

  const unsupportedLaunchApp = join(tmpDir, "UnsupportedLaunch.app");
  const unsupportedLaunchOutput = join(tmpDir, "unsupported-launch-output.txt");
  prepareFakeApp(unsupportedLaunchApp, "99.0.0", "9999");
  runScriptCommand(unsupportedLaunchApp, ["launch"], unsupportedLaunchOutput, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(unsupportedLaunchOutput), "Action: launch", "expected launch to print an action header", readOutput(unsupportedLaunchOutput));
  assertContains(readOutput(unsupportedLaunchOutput), `codexfast version: ${packageVersion}`, "expected launch to print the current codexfast version in the action header", readOutput(unsupportedLaunchOutput));
  assertContains(readOutput(unsupportedLaunchOutput), "Compatibility: unsupported", "expected unsupported launch to print compatibility", readOutput(unsupportedLaunchOutput));
  assertContains(readOutput(unsupportedLaunchOutput), "Runtime launch is blocked for this Codex.app version.", "expected unsupported launch to fail closed", readOutput(unsupportedLaunchOutput));
  assertContains(readOutput(unsupportedLaunchOutput), "Exit code: 1", "expected unsupported launch to return exit code 1", readOutput(unsupportedLaunchOutput));
  assertNoLaunchCalls(unsupportedLaunchOutput);
  assertNoBundleMutationTools(unsupportedLaunchOutput);

  const launchSuccessApp = join(tmpDir, "LaunchSuccess.app");
  const launchSuccessOutput = join(tmpDir, "launch-success-output.txt");
  prepareFakeApp(launchSuccessApp, "26.519.22136", "3003");
  runScriptCommand(launchSuccessApp, ["launch"], launchSuccessOutput, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_SUCCESS: "1",
  });
  assertContains(readOutput(launchSuccessOutput), "Runtime launch completed.", "expected launch command to report success", readOutput(launchSuccessOutput));
  assertContains(readOutput(launchSuccessOutput), "Keep this codexfast launch process running while you use Codex.", "expected launch command to describe the foreground runtime session", readOutput(launchSuccessOutput));
  assertOutputOrder(readOutput(launchSuccessOutput), "Patched targets:", "Runtime launch completed.", "expected launch output to list patched targets before session instructions");
  assertOutputOrder(readOutput(launchSuccessOutput), "  Speed setting", "Keep this codexfast launch process running while you use Codex.", "expected launch output to list patched labels before foreground-session instructions");
  assertNotContains(readOutput(launchSuccessOutput), "Browser-use native pipe peer auth", "expected launch dry-run hook not to report removed native pipe target", readOutput(launchSuccessOutput));
  assertNoBundleMutationTools(launchSuccessOutput);

  const launchPendingTargetsApp = join(tmpDir, "LaunchPendingTargets.app");
  const launchPendingTargetsOutput = join(tmpDir, "launch-pending-targets-output.txt");
  prepareFakeApp(launchPendingTargetsApp, "26.527.60818", "3437");
  runScriptCommand(launchPendingTargetsApp, ["launch"], launchPendingTargetsOutput, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargetsOutput), "Runtime launch failed: Runtime patch interception did not observe required targets:", "expected launch not to report success before required initial targets are patched", readOutput(launchPendingTargetsOutput));
  assertContains(readOutput(launchPendingTargetsOutput), "Retried renderer reload 1 time while waiting for required targets.", "expected missing required target output to document the bounded reload retry", readOutput(launchPendingTargetsOutput));
  assertContains(readOutput(launchPendingTargetsOutput), "Plugins access", "expected missing required target output to name Plugins access", readOutput(launchPendingTargetsOutput));
  assertNotContains(readOutput(launchPendingTargetsOutput), "Runtime launch completed.", "expected missing required targets not to report launch completion", readOutput(launchPendingTargetsOutput));
  assertNotContains(readOutput(launchPendingTargetsOutput), "No supported target chunks loaded yet.", "expected launch not to treat missing required initial targets as a lazy success state", readOutput(launchPendingTargetsOutput));
  assertContains(readOutput(launchPendingTargetsOutput), "Exit code: 1", "expected missing required target launch simulation to return exit code 1", readOutput(launchPendingTargetsOutput));
  assertNoBundleMutationTools(launchPendingTargetsOutput);

  const launchSessionLostApp = join(tmpDir, "LaunchSessionLost.app");
  const launchSessionLostOutput = join(tmpDir, "launch-session-lost-output.txt");
  prepareFakeApp(launchSessionLostApp, "26.519.22136", "3003");
  runScriptCommand(launchSessionLostApp, ["launch"], launchSessionLostOutput, {
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
    CODEXFAST_TEST_RUNTIME_LAUNCH_SESSION_LOST: "1",
    CODEXFAST_TEST_RUNTIME_LAUNCH_SUCCESS: "1",
  });
  assertContains(readOutput(launchSessionLostOutput), "Runtime launch completed.", "expected launch session-lost hook to reach a ready session first", readOutput(launchSessionLostOutput));
  assertContains(readOutput(launchSessionLostOutput), "Runtime patch session lost after 3 reconnect attempts:", "expected launch to report exhausted runtime reconnect attempts", readOutput(launchSessionLostOutput));
  assertContains(readOutput(launchSessionLostOutput), "Codex.app will be closed because runtime patching is no longer active.", "expected exhausted runtime reconnect attempts to fail closed instead of leaving an unpatched Codex session running", readOutput(launchSessionLostOutput));
  assertNotContains(readOutput(launchSessionLostOutput), "Codex.app will keep running without further runtime patching.", "expected exhausted runtime reconnect attempts not to describe an unpatched Codex session as usable", readOutput(launchSessionLostOutput));
  assertContains(readOutput(launchSessionLostOutput), "Exit code: 1", "expected exhausted runtime reconnect attempts to fail launch after runtime patching is lost", readOutput(launchSessionLostOutput));
  assertNoBundleMutationTools(launchSessionLostOutput);

  const menuLaunchSuccessApp = join(tmpDir, "MenuLaunchSuccess.app");
  const menuLaunchSuccessOutput = join(tmpDir, "menu-launch-success-output.txt");
  prepareFakeApp(menuLaunchSuccessApp, "26.519.22136", "3003");
  runScript(menuLaunchSuccessApp, "1\n\nq\n", menuLaunchSuccessOutput, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_SUCCESS: "1",
  });
  assertContains(readOutput(menuLaunchSuccessOutput), "Runtime launch completed.", "expected menu launch option to report success", readOutput(menuLaunchSuccessOutput));
  assertContains(readOutput(menuLaunchSuccessOutput), "Keep this codexfast launch process running while you use Codex.", "expected menu launch option to describe the foreground runtime session", readOutput(menuLaunchSuccessOutput));
  assertOutputOrder(readOutput(menuLaunchSuccessOutput), "Patched targets:", "Runtime launch completed.", "expected menu launch output to list patched targets before session instructions");
  assertOutputOrder(readOutput(menuLaunchSuccessOutput), "  Speed setting", "Keep this codexfast launch process running while you use Codex.", "expected menu launch output to list patched labels before foreground-session instructions");
  assertNotContains(readOutput(menuLaunchSuccessOutput), "Browser-use native pipe peer auth", "expected menu launch option not to report removed native pipe target", readOutput(menuLaunchSuccessOutput));
  assertNoBundleMutationTools(menuLaunchSuccessOutput);

  const nonRunningLaunchApp = join(tmpDir, "NonRunningLaunch.app");
  const nonRunningLaunchOutput = join(tmpDir, "non-running-launch-output.txt");
  prepareFakeApp(nonRunningLaunchApp, "26.527.60818", "3437");
  runScriptCommand(nonRunningLaunchApp, ["launch"], nonRunningLaunchOutput, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunchOutput), "Action: launch", "expected launch to print an action header", readOutput(nonRunningLaunchOutput));
  assertContains(readOutput(nonRunningLaunchOutput), "Compatibility: supported", "expected supported launch to print compatibility", readOutput(nonRunningLaunchOutput));
  assertContains(readOutput(nonRunningLaunchOutput), "Runtime launch failed: Codex executable not found:", "expected supported fake app launch to fail closed before app start", readOutput(nonRunningLaunchOutput));
  assertContains(readOutput(nonRunningLaunchOutput), "Exit code: 1", "expected supported non-running launch to return exit code 1", readOutput(nonRunningLaunchOutput));
  assertNoLaunchCalls(nonRunningLaunchOutput);
  assertNoBundleMutationTools(nonRunningLaunchOutput);

  const nonRunningLaunch26601App = join(tmpDir, "NonRunningLaunch26601.app");
  const nonRunningLaunch26601Output = join(tmpDir, "non-running-launch-26601-output.txt");
  prepareFakeApp(nonRunningLaunch26601App, "26.601.21317", "3511");
  runScriptCommand(nonRunningLaunch26601App, ["launch"], nonRunningLaunch26601Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch26601Output), "Compatibility: supported", "expected 26.601 launch gate to be supported", readOutput(nonRunningLaunch26601Output));
  assertContains(readOutput(nonRunningLaunch26601Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.601 fake app launch to fail closed before app start", readOutput(nonRunningLaunch26601Output));
  assertNoLaunchCalls(nonRunningLaunch26601Output);
  assertNoBundleMutationTools(nonRunningLaunch26601Output);

  const nonRunningLaunch26602App = join(tmpDir, "NonRunningLaunch26602.app");
  const nonRunningLaunch26602Output = join(tmpDir, "non-running-launch-26602-output.txt");
  prepareFakeApp(nonRunningLaunch26602App, "26.602.30954", "3575");
  runScriptCommand(nonRunningLaunch26602App, ["launch"], nonRunningLaunch26602Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch26602Output), "Compatibility: supported", "expected 26.602 launch gate to be supported", readOutput(nonRunningLaunch26602Output));
  assertContains(readOutput(nonRunningLaunch26602Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.602 fake app launch to fail closed before app start", readOutput(nonRunningLaunch26602Output));
  assertNoLaunchCalls(nonRunningLaunch26602Output);
  assertNoBundleMutationTools(nonRunningLaunch26602Output);

  const nonRunningLaunch2660240724App = join(tmpDir, "NonRunningLaunch2660240724.app");
  const nonRunningLaunch2660240724Output = join(tmpDir, "non-running-launch-26602-40724-output.txt");
  prepareFakeApp(nonRunningLaunch2660240724App, "26.602.40724", "3593");
  runScriptCommand(nonRunningLaunch2660240724App, ["launch"], nonRunningLaunch2660240724Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2660240724Output), "Compatibility: supported", "expected 26.602.40724 launch gate to be supported", readOutput(nonRunningLaunch2660240724Output));
  assertContains(readOutput(nonRunningLaunch2660240724Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.602.40724 fake app launch to fail closed before app start", readOutput(nonRunningLaunch2660240724Output));
  assertNoLaunchCalls(nonRunningLaunch2660240724Output);
  assertNoBundleMutationTools(nonRunningLaunch2660240724Output);

  const nonRunningLaunch2660271036App = join(tmpDir, "NonRunningLaunch2660271036.app");
  const nonRunningLaunch2660271036Output = join(tmpDir, "non-running-launch-26602-71036-output.txt");
  prepareFakeApp(nonRunningLaunch2660271036App, "26.602.71036", "3685");
  runScriptCommand(nonRunningLaunch2660271036App, ["launch"], nonRunningLaunch2660271036Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2660271036Output), "Compatibility: supported", "expected 26.602.71036 launch gate to be supported", readOutput(nonRunningLaunch2660271036Output));
  assertContains(readOutput(nonRunningLaunch2660271036Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.602.71036 fake app launch to fail closed before app start", readOutput(nonRunningLaunch2660271036Output));
  assertNoLaunchCalls(nonRunningLaunch2660271036Output);
  assertNoBundleMutationTools(nonRunningLaunch2660271036Output);

  const nonRunningLaunch2660812217App = join(tmpDir, "NonRunningLaunch2660812217.app");
  const nonRunningLaunch2660812217Output = join(tmpDir, "non-running-launch-26608-12217-output.txt");
  prepareFakeApp(nonRunningLaunch2660812217App, "26.608.12217", "3722");
  runScriptCommand(nonRunningLaunch2660812217App, ["launch"], nonRunningLaunch2660812217Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2660812217Output), "Compatibility: supported", "expected 26.608.12217 launch gate to be supported", readOutput(nonRunningLaunch2660812217Output));
  assertContains(readOutput(nonRunningLaunch2660812217Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.608.12217 fake app launch to fail closed before app start", readOutput(nonRunningLaunch2660812217Output));
  assertNoLaunchCalls(nonRunningLaunch2660812217Output);
  assertNoBundleMutationTools(nonRunningLaunch2660812217Output);

  const nonRunningLaunch2660930741App = join(tmpDir, "NonRunningLaunch2660930741.app");
  const nonRunningLaunch2660930741Output = join(tmpDir, "non-running-launch-26609-30741-output.txt");
  prepareFakeApp(nonRunningLaunch2660930741App, "26.609.30741", "3808");
  runScriptCommand(nonRunningLaunch2660930741App, ["launch"], nonRunningLaunch2660930741Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2660930741Output), "Compatibility: supported", "expected 26.609.30741 launch gate to be supported", readOutput(nonRunningLaunch2660930741Output));
  assertContains(readOutput(nonRunningLaunch2660930741Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.609.30741 fake app launch to fail closed before app start", readOutput(nonRunningLaunch2660930741Output));
  assertNoLaunchCalls(nonRunningLaunch2660930741Output);
  assertNoBundleMutationTools(nonRunningLaunch2660930741Output);

  const nonRunningLaunch2660941114App = join(tmpDir, "NonRunningLaunch2660941114.app");
  const nonRunningLaunch2660941114Output = join(tmpDir, "non-running-launch-26609-41114-output.txt");
  prepareFakeApp(nonRunningLaunch2660941114App, "26.609.41114", "3888");
  runScriptCommand(nonRunningLaunch2660941114App, ["launch"], nonRunningLaunch2660941114Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2660941114Output), "Compatibility: supported", "expected 26.609.41114 launch gate to be supported", readOutput(nonRunningLaunch2660941114Output));
  assertContains(readOutput(nonRunningLaunch2660941114Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.609.41114 fake app launch to fail closed before app start", readOutput(nonRunningLaunch2660941114Output));
  assertNoLaunchCalls(nonRunningLaunch2660941114Output);
  assertNoBundleMutationTools(nonRunningLaunch2660941114Output);

  const nonRunningLaunch2660971450App = join(tmpDir, "NonRunningLaunch2660971450.app");
  const nonRunningLaunch2660971450Output = join(tmpDir, "non-running-launch-26609-71450-output.txt");
  prepareFakeApp(nonRunningLaunch2660971450App, "26.609.71450", "3965");
  runScriptCommand(nonRunningLaunch2660971450App, ["launch"], nonRunningLaunch2660971450Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2660971450Output), "Compatibility: supported", "expected 26.609.71450 launch gate to be supported", readOutput(nonRunningLaunch2660971450Output));
  assertContains(readOutput(nonRunningLaunch2660971450Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.609.71450 fake app launch to fail closed before app start", readOutput(nonRunningLaunch2660971450Output));
  assertNoLaunchCalls(nonRunningLaunch2660971450Output);
  assertNoBundleMutationTools(nonRunningLaunch2660971450Output);

  const nonRunningLaunch2661161049App = join(tmpDir, "NonRunningLaunch2661161049.app");
  const nonRunningLaunch2661161049Output = join(tmpDir, "non-running-launch-26611-61049-output.txt");
  prepareFakeApp(nonRunningLaunch2661161049App, "26.611.61049", "3996");
  runScriptCommand(nonRunningLaunch2661161049App, ["launch"], nonRunningLaunch2661161049Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2661161049Output), "Compatibility: supported", "expected 26.611.61049 launch gate to be supported", readOutput(nonRunningLaunch2661161049Output));
  assertContains(readOutput(nonRunningLaunch2661161049Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.611.61049 fake app launch to fail closed before app start", readOutput(nonRunningLaunch2661161049Output));
  assertNoLaunchCalls(nonRunningLaunch2661161049Output);
  assertNoBundleMutationTools(nonRunningLaunch2661161049Output);

  const nonRunningLaunch2661161753App = join(tmpDir, "NonRunningLaunch2661161753.app");
  const nonRunningLaunch2661161753Output = join(tmpDir, "non-running-launch-26611-61753-output.txt");
  prepareFakeApp(nonRunningLaunch2661161753App, "26.611.61753", "4008");
  runScriptCommand(nonRunningLaunch2661161753App, ["launch"], nonRunningLaunch2661161753Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2661161753Output), "Compatibility: supported", "expected 26.611.61753 launch gate to be supported", readOutput(nonRunningLaunch2661161753Output));
  assertContains(readOutput(nonRunningLaunch2661161753Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.611.61753 fake app launch to fail closed before app start", readOutput(nonRunningLaunch2661161753Output));
  assertNoLaunchCalls(nonRunningLaunch2661161753Output);
  assertNoBundleMutationTools(nonRunningLaunch2661161753Output);

  const nonRunningLaunch2661162324App = join(tmpDir, "NonRunningLaunch2661162324.app");
  const nonRunningLaunch2661162324Output = join(tmpDir, "non-running-launch-26611-62324-output.txt");
  prepareFakeApp(nonRunningLaunch2661162324App, "26.611.62324", "4028");
  runScriptCommand(nonRunningLaunch2661162324App, ["launch"], nonRunningLaunch2661162324Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2661162324Output), "Compatibility: supported", "expected 26.611.62324 launch gate to be supported", readOutput(nonRunningLaunch2661162324Output));
  assertContains(readOutput(nonRunningLaunch2661162324Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.611.62324 fake app launch to fail closed before app start", readOutput(nonRunningLaunch2661162324Output));
  assertNoLaunchCalls(nonRunningLaunch2661162324Output);
  assertNoBundleMutationTools(nonRunningLaunch2661162324Output);

  const nonRunningLaunch2661631447App = join(tmpDir, "NonRunningLaunch2661631447.app");
  const nonRunningLaunch2661631447Output = join(tmpDir, "non-running-launch-26616-31447-output.txt");
  prepareFakeApp(nonRunningLaunch2661631447App, "26.616.31447", "4133");
  runScriptCommand(nonRunningLaunch2661631447App, ["launch"], nonRunningLaunch2661631447Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2661631447Output), "Compatibility: supported", "expected 26.616.31447 launch gate to be supported", readOutput(nonRunningLaunch2661631447Output));
  assertContains(readOutput(nonRunningLaunch2661631447Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.616.31447 fake app launch to fail closed before app start", readOutput(nonRunningLaunch2661631447Output));
  assertNoLaunchCalls(nonRunningLaunch2661631447Output);
  assertNoBundleMutationTools(nonRunningLaunch2661631447Output);

  const nonRunningLaunch2661651431App = join(tmpDir, "NonRunningLaunch2661651431.app");
  const nonRunningLaunch2661651431Output = join(tmpDir, "non-running-launch-26616-51431-output.txt");
  prepareFakeApp(nonRunningLaunch2661651431App, "26.616.51431", "4212");
  runScriptCommand(nonRunningLaunch2661651431App, ["launch"], nonRunningLaunch2661651431Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2661651431Output), "Compatibility: supported", "expected 26.616.51431 launch gate to be supported", readOutput(nonRunningLaunch2661651431Output));
  assertContains(readOutput(nonRunningLaunch2661651431Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.616.51431 fake app launch to fail closed before app start", readOutput(nonRunningLaunch2661651431Output));
  assertNoLaunchCalls(nonRunningLaunch2661651431Output);
  assertNoBundleMutationTools(nonRunningLaunch2661651431Output);

  const nonRunningLaunch2661671553App = join(tmpDir, "NonRunningLaunch2661671553.app");
  const nonRunningLaunch2661671553Output = join(tmpDir, "non-running-launch-26616-71553-output.txt");
  prepareFakeApp(nonRunningLaunch2661671553App, "26.616.71553", "4265");
  runScriptCommand(nonRunningLaunch2661671553App, ["launch"], nonRunningLaunch2661671553Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2661671553Output), "Compatibility: supported", "expected 26.616.71553 launch gate to be supported", readOutput(nonRunningLaunch2661671553Output));
  assertContains(readOutput(nonRunningLaunch2661671553Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.616.71553 fake app launch to fail closed before app start", readOutput(nonRunningLaunch2661671553Output));
  assertNoLaunchCalls(nonRunningLaunch2661671553Output);
  assertNoBundleMutationTools(nonRunningLaunch2661671553Output);

  const nonRunningLaunch2661681150App = join(tmpDir, "NonRunningLaunch2661681150.app");
  const nonRunningLaunch2661681150Output = join(tmpDir, "non-running-launch-26616-81150-output.txt");
  prepareFakeApp(nonRunningLaunch2661681150App, "26.616.81150", "4306");
  runScriptCommand(nonRunningLaunch2661681150App, ["launch"], nonRunningLaunch2661681150Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2661681150Output), "Compatibility: supported", "expected 26.616.81150 launch gate to be supported", readOutput(nonRunningLaunch2661681150Output));
  assertContains(readOutput(nonRunningLaunch2661681150Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.616.81150 fake app launch to fail closed before app start", readOutput(nonRunningLaunch2661681150Output));
  assertNoLaunchCalls(nonRunningLaunch2661681150Output);
  assertNoBundleMutationTools(nonRunningLaunch2661681150Output);

  const nonRunningLaunch2662331443App = join(tmpDir, "NonRunningLaunch2662331443.app");
  const nonRunningLaunch2662331443Output = join(tmpDir, "non-running-launch-26623-31443-output.txt");
  prepareFakeApp(nonRunningLaunch2662331443App, "26.623.31443", "4441");
  runScriptCommand(nonRunningLaunch2662331443App, ["launch"], nonRunningLaunch2662331443Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2662331443Output), "Compatibility: supported", "expected 26.623.31443 launch gate to be supported", readOutput(nonRunningLaunch2662331443Output));
  assertContains(readOutput(nonRunningLaunch2662331443Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.623.31443 fake app launch to fail closed before app start", readOutput(nonRunningLaunch2662331443Output));
  assertNoLaunchCalls(nonRunningLaunch2662331443Output);
  assertNoBundleMutationTools(nonRunningLaunch2662331443Output);

  const nonRunningLaunch2662331921App = join(tmpDir, "NonRunningLaunch2662331921.app");
  const nonRunningLaunch2662331921Output = join(tmpDir, "non-running-launch-26623-31921-output.txt");
  prepareFakeApp(nonRunningLaunch2662331921App, "26.623.31921", "4452");
  runScriptCommand(nonRunningLaunch2662331921App, ["launch"], nonRunningLaunch2662331921Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2662331921Output), "Compatibility: supported", "expected 26.623.31921 launch gate to be supported", readOutput(nonRunningLaunch2662331921Output));
  assertContains(readOutput(nonRunningLaunch2662331921Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.623.31921 fake app launch to fail closed before app start", readOutput(nonRunningLaunch2662331921Output));
  assertNoLaunchCalls(nonRunningLaunch2662331921Output);
  assertNoBundleMutationTools(nonRunningLaunch2662331921Output);

  const nonRunningLaunch2662342026App = join(tmpDir, "NonRunningLaunch2662342026.app");
  const nonRunningLaunch2662342026Output = join(tmpDir, "non-running-launch-26623-42026-output.txt");
  prepareFakeApp(nonRunningLaunch2662342026App, "26.623.42026", "4514");
  runScriptCommand(nonRunningLaunch2662342026App, ["launch"], nonRunningLaunch2662342026Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2662342026Output), "Compatibility: supported", "expected 26.623.42026 launch gate to be supported", readOutput(nonRunningLaunch2662342026Output));
  assertContains(readOutput(nonRunningLaunch2662342026Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.623.42026 fake app launch to fail closed before app start", readOutput(nonRunningLaunch2662342026Output));
  assertNoLaunchCalls(nonRunningLaunch2662342026Output);
  assertNoBundleMutationTools(nonRunningLaunch2662342026Output);

  const nonRunningLaunch2662361825App = join(tmpDir, "NonRunningLaunch2662361825.app");
  const nonRunningLaunch2662361825Output = join(tmpDir, "non-running-launch-26623-61825-output.txt");
  prepareFakeApp(nonRunningLaunch2662361825App, "26.623.61825", "4548");
  runScriptCommand(nonRunningLaunch2662361825App, ["launch"], nonRunningLaunch2662361825Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2662361825Output), "Compatibility: supported", "expected 26.623.61825 launch gate to be supported", readOutput(nonRunningLaunch2662361825Output));
  assertContains(readOutput(nonRunningLaunch2662361825Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.623.61825 fake app launch to fail closed before app start", readOutput(nonRunningLaunch2662361825Output));
  assertNoLaunchCalls(nonRunningLaunch2662361825Output);
  assertNoBundleMutationTools(nonRunningLaunch2662361825Output);

  const nonRunningLaunch2662370822App = join(tmpDir, "NonRunningLaunch2662370822.app");
  const nonRunningLaunch2662370822Output = join(tmpDir, "non-running-launch-26623-70822-output.txt");
  prepareFakeApp(nonRunningLaunch2662370822App, "26.623.70822", "4559");
  runScriptCommand(nonRunningLaunch2662370822App, ["launch"], nonRunningLaunch2662370822Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2662370822Output), "Compatibility: supported", "expected 26.623.70822 launch gate to be supported", readOutput(nonRunningLaunch2662370822Output));
  assertContains(readOutput(nonRunningLaunch2662370822Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.623.70822 fake app launch to fail closed before app start", readOutput(nonRunningLaunch2662370822Output));
  assertNoLaunchCalls(nonRunningLaunch2662370822Output);
  assertNoBundleMutationTools(nonRunningLaunch2662370822Output);

  const nonRunningLaunch2662381905App = join(tmpDir, "NonRunningLaunch2662381905.app");
  const nonRunningLaunch2662381905Output = join(tmpDir, "non-running-launch-26623-81905-output.txt");
  prepareFakeApp(nonRunningLaunch2662381905App, "26.623.81905", "4598");
  runScriptCommand(nonRunningLaunch2662381905App, ["launch"], nonRunningLaunch2662381905Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2662381905Output), "Compatibility: supported", "expected 26.623.81905 launch gate to be supported", readOutput(nonRunningLaunch2662381905Output));
  assertContains(readOutput(nonRunningLaunch2662381905Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.623.81905 fake app launch to fail closed before app start", readOutput(nonRunningLaunch2662381905Output));
  assertNoLaunchCalls(nonRunningLaunch2662381905Output);
  assertNoBundleMutationTools(nonRunningLaunch2662381905Output);

  const nonRunningLaunch26623101652App = join(tmpDir, "NonRunningLaunch26623101652.app");
  const nonRunningLaunch26623101652Output = join(tmpDir, "non-running-launch-26623-101652-output.txt");
  prepareFakeApp(nonRunningLaunch26623101652App, "26.623.101652", "4674");
  runScriptCommand(nonRunningLaunch26623101652App, ["launch"], nonRunningLaunch26623101652Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch26623101652Output), "Compatibility: supported", "expected 26.623.101652 launch gate to be supported", readOutput(nonRunningLaunch26623101652Output));
  assertContains(readOutput(nonRunningLaunch26623101652Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.623.101652 fake app launch to fail closed before app start", readOutput(nonRunningLaunch26623101652Output));
  assertNoLaunchCalls(nonRunningLaunch26623101652Output);
  assertNoBundleMutationTools(nonRunningLaunch26623101652Output);

  const nonRunningLaunch26623141536App = join(tmpDir, "NonRunningLaunch26623141536.app");
  const nonRunningLaunch26623141536Output = join(tmpDir, "non-running-launch-26623-141536-output.txt");
  prepareFakeApp(nonRunningLaunch26623141536App, "26.623.141536", "4753");
  runScriptCommand(nonRunningLaunch26623141536App, ["launch"], nonRunningLaunch26623141536Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch26623141536Output), "Compatibility: supported", "expected 26.623.141536 launch gate to be supported", readOutput(nonRunningLaunch26623141536Output));
  assertContains(readOutput(nonRunningLaunch26623141536Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.623.141536 fake app launch to fail closed before app start", readOutput(nonRunningLaunch26623141536Output));
  assertNoLaunchCalls(nonRunningLaunch26623141536Output);
  assertNoBundleMutationTools(nonRunningLaunch26623141536Output);

  const nonRunningLaunch2670731428App = join(tmpDir, "NonRunningLaunch2670731428.app");
  const nonRunningLaunch2670731428Output = join(tmpDir, "non-running-launch-26707-31428-output.txt");
  prepareFakeApp(nonRunningLaunch2670731428App, "26.707.31428", "5059");
  runScriptCommand(nonRunningLaunch2670731428App, ["launch"], nonRunningLaunch2670731428Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2670731428Output), "Compatibility: supported", "expected 26.707.31428 launch gate to be supported", readOutput(nonRunningLaunch2670731428Output));
  assertContains(readOutput(nonRunningLaunch2670731428Output), "Runtime launch failed: Codex executable not found:", "expected supported 26.707.31428 fake app launch to fail closed before app start", readOutput(nonRunningLaunch2670731428Output));
  assertContains(readOutput(nonRunningLaunch2670731428Output), "Contents/MacOS/ChatGPT", "expected supported 26.707.31428 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2670731428Output));
  assertNoLaunchCalls(nonRunningLaunch2670731428Output);
  assertNoBundleMutationTools(nonRunningLaunch2670731428Output);

  const nonRunningLaunch2670741301App = join(tmpDir, "NonRunningLaunch2670741301.app");
  const nonRunningLaunch2670741301Output = join(tmpDir, "non-running-launch-26707-41301-output.txt");
  prepareFakeApp(nonRunningLaunch2670741301App, "26.707.41301", "5103");
  runScriptCommand(nonRunningLaunch2670741301App, ["launch"], nonRunningLaunch2670741301Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2670741301Output), "Compatibility: supported", "expected build 5103 to pass the strict support gate", readOutput(nonRunningLaunch2670741301Output));
  assertContains(readOutput(nonRunningLaunch2670741301Output), "Runtime launch failed: Codex executable not found:", "expected supported build 5103 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2670741301Output));
  assertContains(readOutput(nonRunningLaunch2670741301Output), "Contents/MacOS/ChatGPT", "expected supported build 5103 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2670741301Output));
  assertNoLaunchCalls(nonRunningLaunch2670741301Output);
  assertNoBundleMutationTools(nonRunningLaunch2670741301Output);

  const nonRunningLaunch2670761608App = join(tmpDir, "NonRunningLaunch2670761608.app");
  const nonRunningLaunch2670761608Output = join(tmpDir, "non-running-launch-26707-61608-output.txt");
  prepareFakeApp(nonRunningLaunch2670761608App, "26.707.61608", "5200");
  runScriptCommand(nonRunningLaunch2670761608App, ["launch"], nonRunningLaunch2670761608Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2670761608Output), "Compatibility: supported", "expected build 5200 to pass the strict support gate", readOutput(nonRunningLaunch2670761608Output));
  assertContains(readOutput(nonRunningLaunch2670761608Output), "Runtime launch failed: Codex executable not found:", "expected supported build 5200 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2670761608Output));
  assertContains(readOutput(nonRunningLaunch2670761608Output), "Contents/MacOS/ChatGPT", "expected supported build 5200 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2670761608Output));
  assertNoLaunchCalls(nonRunningLaunch2670761608Output);
  assertNoBundleMutationTools(nonRunningLaunch2670761608Output);

  const nonRunningLaunch2670771524App = join(tmpDir, "NonRunningLaunch2670771524.app");
  const nonRunningLaunch2670771524Output = join(tmpDir, "non-running-launch-26707-71524-output.txt");
  prepareFakeApp(nonRunningLaunch2670771524App, "26.707.71524", "5263");
  runScriptCommand(nonRunningLaunch2670771524App, ["launch"], nonRunningLaunch2670771524Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2670771524Output), "Compatibility: supported", "expected build 5263 to pass the strict support gate", readOutput(nonRunningLaunch2670771524Output));
  assertContains(readOutput(nonRunningLaunch2670771524Output), "Runtime launch failed: Codex executable not found:", "expected supported build 5263 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2670771524Output));
  assertContains(readOutput(nonRunningLaunch2670771524Output), "Contents/MacOS/ChatGPT", "expected supported build 5263 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2670771524Output));
  assertNoLaunchCalls(nonRunningLaunch2670771524Output);
  assertNoBundleMutationTools(nonRunningLaunch2670771524Output);

  const nonRunningLaunch2670772221App = join(tmpDir, "NonRunningLaunch2670772221.app");
  const nonRunningLaunch2670772221Output = join(tmpDir, "non-running-launch-26707-72221-output.txt");
  prepareFakeApp(nonRunningLaunch2670772221App, "26.707.72221", "5307");
  runScriptCommand(nonRunningLaunch2670772221App, ["launch"], nonRunningLaunch2670772221Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2670772221Output), "Compatibility: supported", "expected build 5307 to pass the strict support gate", readOutput(nonRunningLaunch2670772221Output));
  assertContains(readOutput(nonRunningLaunch2670772221Output), "Runtime launch failed: Codex executable not found:", "expected supported build 5307 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2670772221Output));
  assertContains(readOutput(nonRunningLaunch2670772221Output), "Contents/MacOS/ChatGPT", "expected supported build 5307 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2670772221Output));
  assertNoLaunchCalls(nonRunningLaunch2670772221Output);
  assertNoBundleMutationTools(nonRunningLaunch2670772221Output);

  const nonRunningLaunch2670791948App = join(tmpDir, "NonRunningLaunch2670791948.app");
  const nonRunningLaunch2670791948Output = join(tmpDir, "non-running-launch-26707-91948-output.txt");
  prepareFakeApp(nonRunningLaunch2670791948App, "26.707.91948", "5440");
  runScriptCommand(nonRunningLaunch2670791948App, ["launch"], nonRunningLaunch2670791948Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2670791948Output), "Compatibility: supported", "expected build 5440 to pass the strict support gate", readOutput(nonRunningLaunch2670791948Output));
  assertContains(readOutput(nonRunningLaunch2670791948Output), "Runtime launch failed: Codex executable not found:", "expected supported build 5440 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2670791948Output));
  assertContains(readOutput(nonRunningLaunch2670791948Output), "Contents/MacOS/ChatGPT", "expected supported build 5440 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2670791948Output));
  assertNoLaunchCalls(nonRunningLaunch2670791948Output);
  assertNoBundleMutationTools(nonRunningLaunch2670791948Output);

  const nonRunningLaunch2671521425App = join(tmpDir, "NonRunningLaunch2671521425.app");
  const nonRunningLaunch2671521425Output = join(tmpDir, "non-running-launch-26715-21425-output.txt");
  prepareFakeApp(nonRunningLaunch2671521425App, "26.715.21425", "5488");
  runScriptCommand(nonRunningLaunch2671521425App, ["launch"], nonRunningLaunch2671521425Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2671521425Output), "Compatibility: supported", "expected build 5488 to pass the strict support gate", readOutput(nonRunningLaunch2671521425Output));
  assertContains(readOutput(nonRunningLaunch2671521425Output), "Runtime launch failed: Codex executable not found:", "expected supported build 5488 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2671521425Output));
  assertContains(readOutput(nonRunningLaunch2671521425Output), "Contents/MacOS/ChatGPT", "expected supported build 5488 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2671521425Output));
  assertNoLaunchCalls(nonRunningLaunch2671521425Output);
  assertNoBundleMutationTools(nonRunningLaunch2671521425Output);

  const nonRunningLaunch2671531925App = join(tmpDir, "NonRunningLaunch2671531925.app");
  const nonRunningLaunch2671531925Output = join(tmpDir, "non-running-launch-26715-31925-output.txt");
  prepareFakeApp(nonRunningLaunch2671531925App, "26.715.31925", "5551");
  runScriptCommand(nonRunningLaunch2671531925App, ["launch"], nonRunningLaunch2671531925Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2671531925Output), "Compatibility: supported", "expected build 5551 to pass the strict support gate", readOutput(nonRunningLaunch2671531925Output));
  assertContains(readOutput(nonRunningLaunch2671531925Output), "Runtime launch failed: Codex executable not found:", "expected supported build 5551 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2671531925Output));
  assertContains(readOutput(nonRunningLaunch2671531925Output), "Contents/MacOS/ChatGPT", "expected supported build 5551 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2671531925Output));
  assertNoLaunchCalls(nonRunningLaunch2671531925Output);
  assertNoBundleMutationTools(nonRunningLaunch2671531925Output);

  const nonRunningLaunch2671552143App = join(tmpDir, "NonRunningLaunch2671552143.app");
  const nonRunningLaunch2671552143Output = join(tmpDir, "non-running-launch-26715-52143-output.txt");
  prepareFakeApp(nonRunningLaunch2671552143App, "26.715.52143", "5591");
  runScriptCommand(nonRunningLaunch2671552143App, ["launch"], nonRunningLaunch2671552143Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2671552143Output), "Compatibility: supported", "expected build 5591 to pass the strict support gate", readOutput(nonRunningLaunch2671552143Output));
  assertContains(readOutput(nonRunningLaunch2671552143Output), "Runtime launch failed: Codex executable not found:", "expected supported build 5591 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2671552143Output));
  assertContains(readOutput(nonRunningLaunch2671552143Output), "Contents/MacOS/ChatGPT", "expected supported build 5591 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2671552143Output));
  assertNoLaunchCalls(nonRunningLaunch2671552143Output);
  assertNoBundleMutationTools(nonRunningLaunch2671552143Output);

  const nonRunningLaunch2671561943App = join(tmpDir, "NonRunningLaunch2671561943.app");
  const nonRunningLaunch2671561943Output = join(tmpDir, "non-running-launch-26715-61943-output.txt");
  prepareFakeApp(nonRunningLaunch2671561943App, "26.715.61943", "5628");
  runScriptCommand(nonRunningLaunch2671561943App, ["launch"], nonRunningLaunch2671561943Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2671561943Output), "Compatibility: supported", "expected build 5628 to pass the strict support gate", readOutput(nonRunningLaunch2671561943Output));
  assertContains(readOutput(nonRunningLaunch2671561943Output), "Runtime launch failed: Codex executable not found:", "expected supported build 5628 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2671561943Output));
  assertContains(readOutput(nonRunningLaunch2671561943Output), "Contents/MacOS/ChatGPT", "expected build 5628 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2671561943Output));
  assertNoLaunchCalls(nonRunningLaunch2671561943Output);
  assertNoBundleMutationTools(nonRunningLaunch2671561943Output);

  const nonRunningLaunch2671570719App = join(tmpDir, "NonRunningLaunch2671570719.app");
  const nonRunningLaunch2671570719Output = join(tmpDir, "non-running-launch-26715-70719-output.txt");
  prepareFakeApp(nonRunningLaunch2671570719App, "26.715.70719", "5650");
  runScriptCommand(nonRunningLaunch2671570719App, ["launch"], nonRunningLaunch2671570719Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2671570719Output), "Compatibility: supported", "expected build 5650 to pass the strict support gate", readOutput(nonRunningLaunch2671570719Output));
  assertContains(readOutput(nonRunningLaunch2671570719Output), "Runtime launch failed: Codex executable not found:", "expected supported build 5650 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2671570719Output));
  assertContains(readOutput(nonRunningLaunch2671570719Output), "Contents/MacOS/ChatGPT", "expected build 5650 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2671570719Output));
  assertNoLaunchCalls(nonRunningLaunch2671570719Output);
  assertNoBundleMutationTools(nonRunningLaunch2671570719Output);

  const nonRunningLaunch2671572028App = join(tmpDir, "NonRunningLaunch2671572028.app");
  const nonRunningLaunch2671572028Output = join(tmpDir, "non-running-launch-26715-72028-output.txt");
  prepareFakeApp(nonRunningLaunch2671572028App, "26.715.72028", "5706");
  runScriptCommand(nonRunningLaunch2671572028App, ["launch"], nonRunningLaunch2671572028Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2671572028Output), "Compatibility: supported", "expected build 5706 to pass the strict support gate", readOutput(nonRunningLaunch2671572028Output));
  assertContains(readOutput(nonRunningLaunch2671572028Output), "Runtime launch failed: Codex executable not found:", "expected supported build 5706 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2671572028Output));
  assertContains(readOutput(nonRunningLaunch2671572028Output), "Contents/MacOS/ChatGPT", "expected build 5706 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2671572028Output));
  assertNoLaunchCalls(nonRunningLaunch2671572028Output);
  assertNoBundleMutationTools(nonRunningLaunch2671572028Output);

  const nonRunningLaunch2671572359App = join(tmpDir, "NonRunningLaunch2671572359.app");
  const nonRunningLaunch2671572359Output = join(tmpDir, "non-running-launch-26715-72359-output.txt");
  prepareFakeApp(nonRunningLaunch2671572359App, "26.715.72359", "5718");
  runScriptCommand(nonRunningLaunch2671572359App, ["launch"], nonRunningLaunch2671572359Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2671572359Output), "Compatibility: supported", "expected build 5718 to pass the strict support gate", readOutput(nonRunningLaunch2671572359Output));
  assertContains(readOutput(nonRunningLaunch2671572359Output), "Runtime launch failed: Codex executable not found:", "expected supported build 5718 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2671572359Output));
  assertContains(readOutput(nonRunningLaunch2671572359Output), "Contents/MacOS/ChatGPT", "expected build 5718 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2671572359Output));
  assertNoLaunchCalls(nonRunningLaunch2671572359Output);
  assertNoBundleMutationTools(nonRunningLaunch2671572359Output);

  const nonRunningLaunch2672130844App = join(tmpDir, "NonRunningLaunch2672130844.app");
  const nonRunningLaunch2672130844Output = join(tmpDir, "non-running-launch-26721-30844-output.txt");
  prepareFakeApp(nonRunningLaunch2672130844App, "26.721.30844", "5813");
  runScriptCommand(nonRunningLaunch2672130844App, ["launch"], nonRunningLaunch2672130844Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2672130844Output), "Compatibility: supported", "expected build 5813 to pass the strict support gate", readOutput(nonRunningLaunch2672130844Output));
  assertContains(readOutput(nonRunningLaunch2672130844Output), "Runtime launch failed: Codex executable not found:", "expected supported build 5813 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2672130844Output));
  assertContains(readOutput(nonRunningLaunch2672130844Output), "Contents/MacOS/ChatGPT", "expected build 5813 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2672130844Output));
  assertNoLaunchCalls(nonRunningLaunch2672130844Output);
  assertNoBundleMutationTools(nonRunningLaunch2672130844Output);

  const nonRunningLaunch2672131836App = join(tmpDir, "NonRunningLaunch2672131836.app");
  const nonRunningLaunch2672131836Output = join(tmpDir, "non-running-launch-26721-31836-output.txt");
  prepareFakeApp(nonRunningLaunch2672131836App, "26.721.31836", "5828");
  runScriptCommand(nonRunningLaunch2672131836App, ["launch"], nonRunningLaunch2672131836Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2672131836Output), "Compatibility: supported", "expected build 5828 to pass the strict support gate", readOutput(nonRunningLaunch2672131836Output));
  assertContains(readOutput(nonRunningLaunch2672131836Output), "Runtime launch failed: Codex executable not found:", "expected supported build 5828 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2672131836Output));
  assertContains(readOutput(nonRunningLaunch2672131836Output), "Contents/MacOS/ChatGPT", "expected build 5828 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2672131836Output));
  assertNoLaunchCalls(nonRunningLaunch2672131836Output);
  assertNoBundleMutationTools(nonRunningLaunch2672131836Output);

  const nonRunningLaunch2672141059App = join(tmpDir, "NonRunningLaunch2672141059.app");
  const nonRunningLaunch2672141059Output = join(tmpDir, "non-running-launch-26721-41059-output.txt");
  prepareFakeApp(nonRunningLaunch2672141059App, "26.721.41059", "5848");
  runScriptCommand(nonRunningLaunch2672141059App, ["launch"], nonRunningLaunch2672141059Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2672141059Output), "Compatibility: supported", "expected build 5848 to pass the strict support gate", readOutput(nonRunningLaunch2672141059Output));
  assertContains(readOutput(nonRunningLaunch2672141059Output), "Runtime launch failed: Codex executable not found:", "expected supported build 5848 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2672141059Output));
  assertContains(readOutput(nonRunningLaunch2672141059Output), "Contents/MacOS/ChatGPT", "expected build 5848 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2672141059Output));
  assertNoLaunchCalls(nonRunningLaunch2672141059Output);
  assertNoBundleMutationTools(nonRunningLaunch2672141059Output);

  const nonRunningLaunch2672181911App = join(tmpDir, "NonRunningLaunch2672181911.app");
  const nonRunningLaunch2672181911Output = join(tmpDir, "non-running-launch-26721-81911-output.txt");
  prepareFakeApp(nonRunningLaunch2672181911App, "26.721.81911", "5973");
  runScriptCommand(nonRunningLaunch2672181911App, ["launch"], nonRunningLaunch2672181911Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2672181911Output), "Compatibility: supported", "expected build 5973 to pass the strict support gate", readOutput(nonRunningLaunch2672181911Output));
  assertContains(readOutput(nonRunningLaunch2672181911Output), "Runtime launch failed: Codex executable not found:", "expected supported build 5973 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2672181911Output));
  assertContains(readOutput(nonRunningLaunch2672181911Output), "Contents/MacOS/ChatGPT", "expected build 5973 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2672181911Output));
  assertNoLaunchCalls(nonRunningLaunch2672181911Output);
  assertNoBundleMutationTools(nonRunningLaunch2672181911Output);

  const nonRunningLaunch2672740816App = join(tmpDir, "NonRunningLaunch2672740816.app");
  const nonRunningLaunch2672740816Output = join(tmpDir, "non-running-launch-26727-40816-output.txt");
  prepareFakeApp(nonRunningLaunch2672740816App, "26.727.40816", "6067");
  runScriptCommand(nonRunningLaunch2672740816App, ["launch"], nonRunningLaunch2672740816Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2672740816Output), "Compatibility: supported", "expected build 6067 to pass the strict support gate", readOutput(nonRunningLaunch2672740816Output));
  assertContains(readOutput(nonRunningLaunch2672740816Output), "Runtime launch failed: Codex executable not found:", "expected supported build 6067 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2672740816Output));
  assertContains(readOutput(nonRunningLaunch2672740816Output), "Contents/MacOS/ChatGPT", "expected build 6067 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2672740816Output));
  assertNoLaunchCalls(nonRunningLaunch2672740816Output);
  assertNoBundleMutationTools(nonRunningLaunch2672740816Output);

  const nonRunningLaunch2672751351App = join(tmpDir, "NonRunningLaunch2672751351.app");
  const nonRunningLaunch2672751351Output = join(tmpDir, "non-running-launch-26727-51351-output.txt");
  prepareFakeApp(nonRunningLaunch2672751351App, "26.727.51351", "6119");
  runScriptCommand(nonRunningLaunch2672751351App, ["launch"], nonRunningLaunch2672751351Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2672751351Output), "Compatibility: supported", "expected build 6119 to pass the strict support gate", readOutput(nonRunningLaunch2672751351Output));
  assertContains(readOutput(nonRunningLaunch2672751351Output), "Runtime launch failed: Codex executable not found:", "expected supported build 6119 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2672751351Output));
  assertContains(readOutput(nonRunningLaunch2672751351Output), "Contents/MacOS/ChatGPT", "expected build 6119 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2672751351Output));
  assertNoLaunchCalls(nonRunningLaunch2672751351Output);
  assertNoBundleMutationTools(nonRunningLaunch2672751351Output);

  const nonRunningLaunch2673061309App = join(tmpDir, "NonRunningLaunch2673061309.app");
  const nonRunningLaunch2673061309Output = join(tmpDir, "non-running-launch-26730-61309-output.txt");
  prepareFakeApp(nonRunningLaunch2673061309App, "26.730.61309", "6223");
  runScriptCommand(nonRunningLaunch2673061309App, ["launch"], nonRunningLaunch2673061309Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2673061309Output), "Compatibility: supported", "expected build 6223 to pass the strict support gate", readOutput(nonRunningLaunch2673061309Output));
  assertContains(readOutput(nonRunningLaunch2673061309Output), "Runtime launch failed: Codex executable not found:", "expected supported build 6223 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2673061309Output));
  assertContains(readOutput(nonRunningLaunch2673061309Output), "Contents/MacOS/ChatGPT", "expected build 6223 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2673061309Output));
  assertNoLaunchCalls(nonRunningLaunch2673061309Output);
  assertNoBundleMutationTools(nonRunningLaunch2673061309Output);

  const nonRunningLaunch2673061639App = join(tmpDir, "NonRunningLaunch2673061639.app");
  const nonRunningLaunch2673061639Output = join(tmpDir, "non-running-launch-26730-61639-output.txt");
  prepareFakeApp(nonRunningLaunch2673061639App, "26.730.61639", "6234");
  runScriptCommand(nonRunningLaunch2673061639App, ["launch"], nonRunningLaunch2673061639Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2673061639Output), "Compatibility: supported", "expected build 6234 to pass the strict support gate", readOutput(nonRunningLaunch2673061639Output));
  assertContains(readOutput(nonRunningLaunch2673061639Output), "Runtime launch failed: Codex executable not found:", "expected supported build 6234 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2673061639Output));
  assertContains(readOutput(nonRunningLaunch2673061639Output), "Contents/MacOS/ChatGPT", "expected build 6234 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2673061639Output));
  assertNoLaunchCalls(nonRunningLaunch2673061639Output);
  assertNoBundleMutationTools(nonRunningLaunch2673061639Output);

  const nonRunningLaunch2680341515App = join(tmpDir, "NonRunningLaunch2680341515.app");
  const nonRunningLaunch2680341515Output = join(tmpDir, "non-running-launch-26803-41515-output.txt");
  prepareFakeApp(nonRunningLaunch2680341515App, "26.803.41515", "6321");
  runScriptCommand(nonRunningLaunch2680341515App, ["launch"], nonRunningLaunch2680341515Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2680341515Output), "Compatibility: supported", "expected build 6321 to pass the strict support gate", readOutput(nonRunningLaunch2680341515Output));
  assertContains(readOutput(nonRunningLaunch2680341515Output), "Runtime launch failed: Codex executable not found:", "expected supported build 6321 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2680341515Output));
  assertContains(readOutput(nonRunningLaunch2680341515Output), "Contents/MacOS/ChatGPT", "expected build 6321 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2680341515Output));
  assertNoLaunchCalls(nonRunningLaunch2680341515Output);
  assertNoBundleMutationTools(nonRunningLaunch2680341515Output);

  const nonRunningLaunch2680361601App = join(tmpDir, "NonRunningLaunch2680361601.app");
  const nonRunningLaunch2680361601Output = join(tmpDir, "non-running-launch-26803-61601-output.txt");
  prepareFakeApp(nonRunningLaunch2680361601App, "26.803.61601", "6396");
  runScriptCommand(nonRunningLaunch2680361601App, ["launch"], nonRunningLaunch2680361601Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2680361601Output), "Compatibility: supported", "expected build 6396 to pass the strict support gate", readOutput(nonRunningLaunch2680361601Output));
  assertContains(readOutput(nonRunningLaunch2680361601Output), "Runtime launch failed: Codex executable not found:", "expected supported build 6396 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2680361601Output));
  assertContains(readOutput(nonRunningLaunch2680361601Output), "Contents/MacOS/ChatGPT", "expected build 6396 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2680361601Output));
  assertNoLaunchCalls(nonRunningLaunch2680361601Output);
  assertNoBundleMutationTools(nonRunningLaunch2680361601Output);

  const nonRunningLaunch2681041047App = join(tmpDir, "NonRunningLaunch2681041047.app");
  const nonRunningLaunch2681041047Output = join(tmpDir, "non-running-launch-26810-41047-output.txt");
  prepareFakeApp(nonRunningLaunch2681041047App, "26.810.41047", "6570");
  runScriptCommand(nonRunningLaunch2681041047App, ["launch"], nonRunningLaunch2681041047Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2681041047Output), "Compatibility: supported", "expected build 6570 to pass the strict support gate", readOutput(nonRunningLaunch2681041047Output));
  assertContains(readOutput(nonRunningLaunch2681041047Output), "Runtime launch failed: Codex executable not found:", "expected supported build 6570 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2681041047Output));
  assertContains(readOutput(nonRunningLaunch2681041047Output), "Contents/MacOS/ChatGPT", "expected build 6570 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2681041047Output));
  assertNoLaunchCalls(nonRunningLaunch2681041047Output);
  assertNoBundleMutationTools(nonRunningLaunch2681041047Output);

  const nonRunningLaunch2681052044App = join(tmpDir, "NonRunningLaunch2681052044.app");
  const nonRunningLaunch2681052044Output = join(tmpDir, "non-running-launch-26810-52044-output.txt");
  prepareFakeApp(nonRunningLaunch2681052044App, "26.810.52044", "6662");
  runScriptCommand(nonRunningLaunch2681052044App, ["launch"], nonRunningLaunch2681052044Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2681052044Output), "Compatibility: supported", "expected build 6662 to pass the strict support gate", readOutput(nonRunningLaunch2681052044Output));
  assertContains(readOutput(nonRunningLaunch2681052044Output), "Runtime launch failed: Codex executable not found:", "expected supported build 6662 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2681052044Output));
  assertContains(readOutput(nonRunningLaunch2681052044Output), "Contents/MacOS/ChatGPT", "expected build 6662 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2681052044Output));
  assertNoLaunchCalls(nonRunningLaunch2681052044Output);
  assertNoBundleMutationTools(nonRunningLaunch2681052044Output);

  const nonRunningLaunch2681441407App = join(tmpDir, "NonRunningLaunch2681441407.app");
  const nonRunningLaunch2681441407Output = join(tmpDir, "non-running-launch-26814-41407-output.txt");
  prepareFakeApp(nonRunningLaunch2681441407App, "26.814.41407", "6720");
  runScriptCommand(nonRunningLaunch2681441407App, ["launch"], nonRunningLaunch2681441407Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2681441407Output), "Compatibility: supported", "expected build 6720 to pass the strict support gate", readOutput(nonRunningLaunch2681441407Output));
  assertContains(readOutput(nonRunningLaunch2681441407Output), "Runtime launch failed: Codex executable not found:", "expected supported build 6720 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2681441407Output));
  assertContains(readOutput(nonRunningLaunch2681441407Output), "Contents/MacOS/ChatGPT", "expected build 6720 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2681441407Output));
  assertNoLaunchCalls(nonRunningLaunch2681441407Output);
  assertNoBundleMutationTools(nonRunningLaunch2681441407Output);

  const nonRunningLaunch2681831338App = join(tmpDir, "NonRunningLaunch2681831338.app");
  const nonRunningLaunch2681831338Output = join(tmpDir, "non-running-launch-26818-31338-output.txt");
  prepareFakeApp(nonRunningLaunch2681831338App, "26.818.31338", "6892");
  runScriptCommand(nonRunningLaunch2681831338App, ["launch"], nonRunningLaunch2681831338Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2681831338Output), "Compatibility: supported", "expected build 6892 to pass the strict support gate", readOutput(nonRunningLaunch2681831338Output));
  assertContains(readOutput(nonRunningLaunch2681831338Output), "Runtime launch failed: Codex executable not found:", "expected supported build 6892 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2681831338Output));
  assertContains(readOutput(nonRunningLaunch2681831338Output), "Contents/MacOS/ChatGPT", "expected build 6892 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2681831338Output));
  assertNoLaunchCalls(nonRunningLaunch2681831338Output);
  assertNoBundleMutationTools(nonRunningLaunch2681831338Output);

  const nonRunningLaunch2681841509App = join(tmpDir, "NonRunningLaunch2681841509.app");
  const nonRunningLaunch2681841509Output = join(tmpDir, "non-running-launch-26818-41509-output.txt");
  prepareFakeApp(nonRunningLaunch2681841509App, "26.818.41509", "6962");
  runScriptCommand(nonRunningLaunch2681841509App, ["launch"], nonRunningLaunch2681841509Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2681841509Output), "Compatibility: supported", "expected build 6962 to pass the strict support gate", readOutput(nonRunningLaunch2681841509Output));
  assertContains(readOutput(nonRunningLaunch2681841509Output), "Runtime launch failed: Codex executable not found:", "expected supported build 6962 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2681841509Output));
  assertContains(readOutput(nonRunningLaunch2681841509Output), "Contents/MacOS/ChatGPT", "expected build 6962 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2681841509Output));
  assertNoLaunchCalls(nonRunningLaunch2681841509Output);
  assertNoBundleMutationTools(nonRunningLaunch2681841509Output);

  const nonRunningLaunch2681861809App = join(tmpDir, "NonRunningLaunch2681861809.app");
  const nonRunningLaunch2681861809Output = join(tmpDir, "non-running-launch-26818-61809-output.txt");
  prepareFakeApp(nonRunningLaunch2681861809App, "26.818.61809", "7019");
  runScriptCommand(nonRunningLaunch2681861809App, ["launch"], nonRunningLaunch2681861809Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2681861809Output), "Compatibility: supported", "expected build 7019 to pass the strict support gate", readOutput(nonRunningLaunch2681861809Output));
  assertContains(readOutput(nonRunningLaunch2681861809Output), "Runtime launch failed: Codex executable not found:", "expected supported build 7019 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2681861809Output));
  assertContains(readOutput(nonRunningLaunch2681861809Output), "Contents/MacOS/ChatGPT", "expected build 7019 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2681861809Output));
  assertNoLaunchCalls(nonRunningLaunch2681861809Output);
  assertNoBundleMutationTools(nonRunningLaunch2681861809Output);

  const nonRunningLaunch2682060940App = join(tmpDir, "NonRunningLaunch2682060940.app");
  const nonRunningLaunch2682060940Output = join(tmpDir, "non-running-launch-26820-60940-output.txt");
  prepareFakeApp(nonRunningLaunch2682060940App, "26.820.60940", "7119");
  runScriptCommand(nonRunningLaunch2682060940App, ["launch"], nonRunningLaunch2682060940Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2682060940Output), "Compatibility: supported", "expected build 7119 to pass the strict support gate", readOutput(nonRunningLaunch2682060940Output));
  assertContains(readOutput(nonRunningLaunch2682060940Output), "Runtime launch failed: Codex executable not found:", "expected supported build 7119 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2682060940Output));
  assertContains(readOutput(nonRunningLaunch2682060940Output), "Contents/MacOS/ChatGPT", "expected build 7119 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2682060940Output));
  assertNoLaunchCalls(nonRunningLaunch2682060940Output);
  assertNoBundleMutationTools(nonRunningLaunch2682060940Output);

  const nonRunningLaunch2682541651App = join(tmpDir, "NonRunningLaunch2682541651.app");
  const nonRunningLaunch2682541651Output = join(tmpDir, "non-running-launch-26825-41651-output.txt");
  prepareFakeApp(nonRunningLaunch2682541651App, "26.825.41651", "7345");
  runScriptCommand(nonRunningLaunch2682541651App, ["launch"], nonRunningLaunch2682541651Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2682541651Output), "Compatibility: supported", "expected build 7345 to pass the strict support gate", readOutput(nonRunningLaunch2682541651Output));
  assertContains(readOutput(nonRunningLaunch2682541651Output), "Runtime launch failed: Codex executable not found:", "expected supported build 7345 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2682541651Output));
  assertContains(readOutput(nonRunningLaunch2682541651Output), "Contents/MacOS/ChatGPT", "expected build 7345 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2682541651Output));
  assertNoLaunchCalls(nonRunningLaunch2682541651Output);
  assertNoBundleMutationTools(nonRunningLaunch2682541651Output);

  const nonRunningLaunch2682551511App = join(tmpDir, "NonRunningLaunch2682551511.app");
  const nonRunningLaunch2682551511Output = join(tmpDir, "non-running-launch-26825-51511-output.txt");
  prepareFakeApp(nonRunningLaunch2682551511App, "26.825.51511", "7377");
  runScriptCommand(nonRunningLaunch2682551511App, ["launch"], nonRunningLaunch2682551511Output, { CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(nonRunningLaunch2682551511Output), "Compatibility: supported", "expected build 7377 to pass the strict support gate", readOutput(nonRunningLaunch2682551511Output));
  assertContains(readOutput(nonRunningLaunch2682551511Output), "Runtime launch failed: Codex executable not found:", "expected supported build 7377 fixture to fail only at its missing executable", readOutput(nonRunningLaunch2682551511Output));
  assertContains(readOutput(nonRunningLaunch2682551511Output), "Contents/MacOS/ChatGPT", "expected build 7377 launch failure to list the ChatGPT executable fallback path", readOutput(nonRunningLaunch2682551511Output));
  assertNoLaunchCalls(nonRunningLaunch2682551511Output);
  assertNoBundleMutationTools(nonRunningLaunch2682551511Output);

  const launchPendingTargets26608App = join(tmpDir, "LaunchPendingTargets26608.app");
  const launchPendingTargets26608Output = join(tmpDir, "launch-pending-targets-26608-output.txt");
  prepareFakeApp(launchPendingTargets26608App, "26.608.12217", "3722");
  runScriptCommand(launchPendingTargets26608App, ["launch"], launchPendingTargets26608Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets26608Output), "Runtime patch interception did not observe required targets: none.", "expected 26.608 launch not to require the removed Plugins access target", readOutput(launchPendingTargets26608Output));
  assertNotContains(readOutput(launchPendingTargets26608Output), "Plugins access", "expected 26.608 missing required target output not to name Plugins access", readOutput(launchPendingTargets26608Output));
  assertNoLaunchCalls(launchPendingTargets26608Output);
  assertNoBundleMutationTools(launchPendingTargets26608Output);

  const launchPendingTargets26609App = join(tmpDir, "LaunchPendingTargets26609.app");
  const launchPendingTargets26609Output = join(tmpDir, "launch-pending-targets-26609-output.txt");
  prepareFakeApp(launchPendingTargets26609App, "26.609.30741", "3808");
  runScriptCommand(launchPendingTargets26609App, ["launch"], launchPendingTargets26609Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets26609Output), "Runtime patch interception did not observe required targets: none.", "expected 26.609 launch not to require the removed Plugins access target", readOutput(launchPendingTargets26609Output));
  assertNotContains(readOutput(launchPendingTargets26609Output), "Plugins access", "expected 26.609 missing required target output not to name Plugins access", readOutput(launchPendingTargets26609Output));
  assertNoLaunchCalls(launchPendingTargets26609Output);
  assertNoBundleMutationTools(launchPendingTargets26609Output);

  const launchPendingTargets2660941114App = join(tmpDir, "LaunchPendingTargets2660941114.app");
  const launchPendingTargets2660941114Output = join(tmpDir, "launch-pending-targets-26609-41114-output.txt");
  prepareFakeApp(launchPendingTargets2660941114App, "26.609.41114", "3888");
  runScriptCommand(launchPendingTargets2660941114App, ["launch"], launchPendingTargets2660941114Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2660941114Output), "Runtime patch interception did not observe required targets: none.", "expected 26.609.41114 launch not to require the removed Plugins access target", readOutput(launchPendingTargets2660941114Output));
  assertNotContains(readOutput(launchPendingTargets2660941114Output), "Plugins access", "expected 26.609.41114 missing required target output not to name Plugins access", readOutput(launchPendingTargets2660941114Output));
  assertNoLaunchCalls(launchPendingTargets2660941114Output);
  assertNoBundleMutationTools(launchPendingTargets2660941114Output);

  const launchPendingTargets2660971450App = join(tmpDir, "LaunchPendingTargets2660971450.app");
  const launchPendingTargets2660971450Output = join(tmpDir, "launch-pending-targets-26609-71450-output.txt");
  prepareFakeApp(launchPendingTargets2660971450App, "26.609.71450", "3965");
  runScriptCommand(launchPendingTargets2660971450App, ["launch"], launchPendingTargets2660971450Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2660971450Output), "Runtime patch interception did not observe required targets: none.", "expected 26.609.71450 launch not to require the removed Plugins access target", readOutput(launchPendingTargets2660971450Output));
  assertNotContains(readOutput(launchPendingTargets2660971450Output), "Plugins access", "expected 26.609.71450 missing required target output not to name Plugins access", readOutput(launchPendingTargets2660971450Output));
  assertNoLaunchCalls(launchPendingTargets2660971450Output);
  assertNoBundleMutationTools(launchPendingTargets2660971450Output);

  const launchPendingTargets2661161049App = join(tmpDir, "LaunchPendingTargets2661161049.app");
  const launchPendingTargets2661161049Output = join(tmpDir, "launch-pending-targets-26611-61049-output.txt");
  prepareFakeApp(launchPendingTargets2661161049App, "26.611.61049", "3996");
  runScriptCommand(launchPendingTargets2661161049App, ["launch"], launchPendingTargets2661161049Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2661161049Output), "Runtime patch interception did not observe required targets: none.", "expected 26.611.61049 launch not to require the removed Plugins access target", readOutput(launchPendingTargets2661161049Output));
  assertNotContains(readOutput(launchPendingTargets2661161049Output), "Plugins access", "expected 26.611.61049 missing required target output not to name Plugins access", readOutput(launchPendingTargets2661161049Output));
  assertNoLaunchCalls(launchPendingTargets2661161049Output);
  assertNoBundleMutationTools(launchPendingTargets2661161049Output);

  const launchPendingTargets2661161753App = join(tmpDir, "LaunchPendingTargets2661161753.app");
  const launchPendingTargets2661161753Output = join(tmpDir, "launch-pending-targets-26611-61753-output.txt");
  prepareFakeApp(launchPendingTargets2661161753App, "26.611.61753", "4008");
  runScriptCommand(launchPendingTargets2661161753App, ["launch"], launchPendingTargets2661161753Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2661161753Output), "Runtime patch interception did not observe required targets: none.", "expected 26.611.61753 launch not to require the removed Plugins access target", readOutput(launchPendingTargets2661161753Output));
  assertNotContains(readOutput(launchPendingTargets2661161753Output), "Plugins access", "expected 26.611.61753 missing required target output not to name Plugins access", readOutput(launchPendingTargets2661161753Output));
  assertNoLaunchCalls(launchPendingTargets2661161753Output);
  assertNoBundleMutationTools(launchPendingTargets2661161753Output);

  const launchPendingTargets2661162324App = join(tmpDir, "LaunchPendingTargets2661162324.app");
  const launchPendingTargets2661162324Output = join(tmpDir, "launch-pending-targets-26611-62324-output.txt");
  prepareFakeApp(launchPendingTargets2661162324App, "26.611.62324", "4028");
  runScriptCommand(launchPendingTargets2661162324App, ["launch"], launchPendingTargets2661162324Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2661162324Output), "Runtime patch interception did not observe required targets: none.", "expected 26.611.62324 launch not to require the removed Plugins access target", readOutput(launchPendingTargets2661162324Output));
  assertNotContains(readOutput(launchPendingTargets2661162324Output), "Plugins access", "expected 26.611.62324 missing required target output not to name Plugins access", readOutput(launchPendingTargets2661162324Output));
  assertNoLaunchCalls(launchPendingTargets2661162324Output);
  assertNoBundleMutationTools(launchPendingTargets2661162324Output);

  const launchPendingTargets2661631447App = join(tmpDir, "LaunchPendingTargets2661631447.app");
  const launchPendingTargets2661631447Output = join(tmpDir, "launch-pending-targets-26616-31447-output.txt");
  prepareFakeApp(launchPendingTargets2661631447App, "26.616.31447", "4133");
  runScriptCommand(launchPendingTargets2661631447App, ["launch"], launchPendingTargets2661631447Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2661631447Output), "Runtime patch interception did not observe required targets: none.", "expected 26.616.31447 launch not to require the removed Plugins access target", readOutput(launchPendingTargets2661631447Output));
  assertNotContains(readOutput(launchPendingTargets2661631447Output), "Plugins access", "expected 26.616.31447 missing required target output not to name Plugins access", readOutput(launchPendingTargets2661631447Output));
  assertNoLaunchCalls(launchPendingTargets2661631447Output);
  assertNoBundleMutationTools(launchPendingTargets2661631447Output);

  const launchPendingTargets2661651431App = join(tmpDir, "LaunchPendingTargets2661651431.app");
  const launchPendingTargets2661651431Output = join(tmpDir, "launch-pending-targets-26616-51431-output.txt");
  prepareFakeApp(launchPendingTargets2661651431App, "26.616.51431", "4212");
  runScriptCommand(launchPendingTargets2661651431App, ["launch"], launchPendingTargets2661651431Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2661651431Output), "Runtime patch interception did not observe required targets: none.", "expected 26.616.51431 launch not to require the removed Plugins access target", readOutput(launchPendingTargets2661651431Output));
  assertNotContains(readOutput(launchPendingTargets2661651431Output), "Plugins access", "expected 26.616.51431 missing required target output not to name Plugins access", readOutput(launchPendingTargets2661651431Output));
  assertNoLaunchCalls(launchPendingTargets2661651431Output);
  assertNoBundleMutationTools(launchPendingTargets2661651431Output);

  const launchPendingTargets2661671553App = join(tmpDir, "LaunchPendingTargets2661671553.app");
  const launchPendingTargets2661671553Output = join(tmpDir, "launch-pending-targets-26616-71553-output.txt");
  prepareFakeApp(launchPendingTargets2661671553App, "26.616.71553", "4265");
  runScriptCommand(launchPendingTargets2661671553App, ["launch"], launchPendingTargets2661671553Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2661671553Output), "Runtime patch interception did not observe required targets: none.", "expected 26.616.71553 launch not to require the removed Plugins access target", readOutput(launchPendingTargets2661671553Output));
  assertNotContains(readOutput(launchPendingTargets2661671553Output), "Plugins access", "expected 26.616.71553 missing required target output not to name Plugins access", readOutput(launchPendingTargets2661671553Output));
  assertNoLaunchCalls(launchPendingTargets2661671553Output);
  assertNoBundleMutationTools(launchPendingTargets2661671553Output);

  const launchPendingTargets2661681150App = join(tmpDir, "LaunchPendingTargets2661681150.app");
  const launchPendingTargets2661681150Output = join(tmpDir, "launch-pending-targets-26616-81150-output.txt");
  prepareFakeApp(launchPendingTargets2661681150App, "26.616.81150", "4306");
  runScriptCommand(launchPendingTargets2661681150App, ["launch"], launchPendingTargets2661681150Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2661681150Output), "Runtime patch interception did not observe required targets: none.", "expected 26.616.81150 launch not to require the removed Plugins access target", readOutput(launchPendingTargets2661681150Output));
  assertNotContains(readOutput(launchPendingTargets2661681150Output), "Plugins access", "expected 26.616.81150 missing required target output not to name Plugins access", readOutput(launchPendingTargets2661681150Output));
  assertNoLaunchCalls(launchPendingTargets2661681150Output);
  assertNoBundleMutationTools(launchPendingTargets2661681150Output);

  const launchPendingTargets2662331443App = join(tmpDir, "LaunchPendingTargets2662331443.app");
  const launchPendingTargets2662331443Output = join(tmpDir, "launch-pending-targets-26623-31443-output.txt");
  prepareFakeApp(launchPendingTargets2662331443App, "26.623.31443", "4441");
  runScriptCommand(launchPendingTargets2662331443App, ["launch"], launchPendingTargets2662331443Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2662331443Output), "Runtime patch interception did not observe required targets: none.", "expected 26.623.31443 launch not to require the removed Plugins access target", readOutput(launchPendingTargets2662331443Output));
  assertNotContains(readOutput(launchPendingTargets2662331443Output), "Plugins access", "expected 26.623.31443 missing required target output not to name Plugins access", readOutput(launchPendingTargets2662331443Output));
  assertNoLaunchCalls(launchPendingTargets2662331443Output);
  assertNoBundleMutationTools(launchPendingTargets2662331443Output);

  const launchPendingTargets2662331921App = join(tmpDir, "LaunchPendingTargets2662331921.app");
  const launchPendingTargets2662331921Output = join(tmpDir, "launch-pending-targets-26623-31921-output.txt");
  prepareFakeApp(launchPendingTargets2662331921App, "26.623.31921", "4452");
  runScriptCommand(launchPendingTargets2662331921App, ["launch"], launchPendingTargets2662331921Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2662331921Output), "Runtime patch interception did not observe required targets: none.", "expected 26.623.31921 launch not to require the removed Plugins access target", readOutput(launchPendingTargets2662331921Output));
  assertNotContains(readOutput(launchPendingTargets2662331921Output), "Plugins access", "expected 26.623.31921 missing required target output not to name Plugins access", readOutput(launchPendingTargets2662331921Output));
  assertNoLaunchCalls(launchPendingTargets2662331921Output);
  assertNoBundleMutationTools(launchPendingTargets2662331921Output);

  const launchPendingTargets2662342026App = join(tmpDir, "LaunchPendingTargets2662342026.app");
  const launchPendingTargets2662342026Output = join(tmpDir, "launch-pending-targets-26623-42026-output.txt");
  prepareFakeApp(launchPendingTargets2662342026App, "26.623.42026", "4514");
  runScriptCommand(launchPendingTargets2662342026App, ["launch"], launchPendingTargets2662342026Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2662342026Output), "Runtime patch interception did not observe required targets: none.", "expected 26.623.42026 launch not to require the removed Plugins access target", readOutput(launchPendingTargets2662342026Output));
  assertNotContains(readOutput(launchPendingTargets2662342026Output), "Plugins access", "expected 26.623.42026 missing required target output not to name Plugins access", readOutput(launchPendingTargets2662342026Output));
  assertNoLaunchCalls(launchPendingTargets2662342026Output);
  assertNoBundleMutationTools(launchPendingTargets2662342026Output);

  const launchPendingTargets2662361825App = join(tmpDir, "LaunchPendingTargets2662361825.app");
  const launchPendingTargets2662361825Output = join(tmpDir, "launch-pending-targets-26623-61825-output.txt");
  prepareFakeApp(launchPendingTargets2662361825App, "26.623.61825", "4548");
  runScriptCommand(launchPendingTargets2662361825App, ["launch"], launchPendingTargets2662361825Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2662361825Output), "Runtime patch interception did not observe required targets: none.", "expected 26.623.61825 launch not to require the removed Plugins access target", readOutput(launchPendingTargets2662361825Output));
  assertNotContains(readOutput(launchPendingTargets2662361825Output), "Plugins access", "expected 26.623.61825 missing required target output not to name Plugins access", readOutput(launchPendingTargets2662361825Output));
  assertNoLaunchCalls(launchPendingTargets2662361825Output);
  assertNoBundleMutationTools(launchPendingTargets2662361825Output);

  const launchPendingTargets2662370822App = join(tmpDir, "LaunchPendingTargets2662370822.app");
  const launchPendingTargets2662370822Output = join(tmpDir, "launch-pending-targets-26623-70822-output.txt");
  prepareFakeApp(launchPendingTargets2662370822App, "26.623.70822", "4559");
  runScriptCommand(launchPendingTargets2662370822App, ["launch"], launchPendingTargets2662370822Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2662370822Output), "Runtime patch interception did not observe required targets: none.", "expected 26.623.70822 launch not to require the removed Plugins access target", readOutput(launchPendingTargets2662370822Output));
  assertNotContains(readOutput(launchPendingTargets2662370822Output), "Plugins access", "expected 26.623.70822 missing required target output not to name Plugins access", readOutput(launchPendingTargets2662370822Output));
  assertNoLaunchCalls(launchPendingTargets2662370822Output);
  assertNoBundleMutationTools(launchPendingTargets2662370822Output);

  const launchPendingTargets2662381905App = join(tmpDir, "LaunchPendingTargets2662381905.app");
  const launchPendingTargets2662381905Output = join(tmpDir, "launch-pending-targets-26623-81905-output.txt");
  prepareFakeApp(launchPendingTargets2662381905App, "26.623.81905", "4598");
  runScriptCommand(launchPendingTargets2662381905App, ["launch"], launchPendingTargets2662381905Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2662381905Output), "Runtime patch interception did not observe required targets: none.", "expected 26.623.81905 launch not to require the removed Plugins access target", readOutput(launchPendingTargets2662381905Output));
  assertNotContains(readOutput(launchPendingTargets2662381905Output), "Plugins access", "expected 26.623.81905 missing required target output not to name Plugins access", readOutput(launchPendingTargets2662381905Output));
  assertNoLaunchCalls(launchPendingTargets2662381905Output);
  assertNoBundleMutationTools(launchPendingTargets2662381905Output);

  const launchPendingTargets26623101652App = join(tmpDir, "LaunchPendingTargets26623101652.app");
  const launchPendingTargets26623101652Output = join(tmpDir, "launch-pending-targets-26623-101652-output.txt");
  prepareFakeApp(launchPendingTargets26623101652App, "26.623.101652", "4674");
  runScriptCommand(launchPendingTargets26623101652App, ["launch"], launchPendingTargets26623101652Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets26623101652Output), "Runtime patch interception did not observe required targets: none.", "expected 26.623.101652 launch not to require the removed Plugins access target", readOutput(launchPendingTargets26623101652Output));
  assertNotContains(readOutput(launchPendingTargets26623101652Output), "Plugins access", "expected 26.623.101652 missing required target output not to name Plugins access", readOutput(launchPendingTargets26623101652Output));
  assertNoLaunchCalls(launchPendingTargets26623101652Output);
  assertNoBundleMutationTools(launchPendingTargets26623101652Output);

  const launchPendingTargets26623141536App = join(tmpDir, "LaunchPendingTargets26623141536.app");
  const launchPendingTargets26623141536Output = join(tmpDir, "launch-pending-targets-26623-141536-output.txt");
  prepareFakeApp(launchPendingTargets26623141536App, "26.623.141536", "4753");
  runScriptCommand(launchPendingTargets26623141536App, ["launch"], launchPendingTargets26623141536Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets26623141536Output), "Runtime patch interception did not observe required targets: none.", "expected 26.623.141536 launch not to require the removed Plugins access target", readOutput(launchPendingTargets26623141536Output));
  assertNotContains(readOutput(launchPendingTargets26623141536Output), "Plugins access", "expected 26.623.141536 missing required target output not to name Plugins access", readOutput(launchPendingTargets26623141536Output));
  assertNoLaunchCalls(launchPendingTargets26623141536Output);
  assertNoBundleMutationTools(launchPendingTargets26623141536Output);

  const launchPendingTargets2670731428App = join(tmpDir, "LaunchPendingTargets2670731428.app");
  const launchPendingTargets2670731428Output = join(tmpDir, "launch-pending-targets-26707-31428-output.txt");
  prepareFakeApp(launchPendingTargets2670731428App, "26.707.31428", "5059");
  runScriptCommand(launchPendingTargets2670731428App, ["launch"], launchPendingTargets2670731428Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2670731428Output), "Runtime patch interception did not observe required targets: none.", "expected 26.707.31428 launch not to require the removed Plugins access target", readOutput(launchPendingTargets2670731428Output));
  assertNotContains(readOutput(launchPendingTargets2670731428Output), "Plugins access", "expected 26.707.31428 missing required target output not to name Plugins access", readOutput(launchPendingTargets2670731428Output));
  assertNoLaunchCalls(launchPendingTargets2670731428Output);
  assertNoBundleMutationTools(launchPendingTargets2670731428Output);

  const launchPendingTargets2670741301App = join(tmpDir, "LaunchPendingTargets2670741301.app");
  const launchPendingTargets2670741301Output = join(tmpDir, "launch-pending-targets-26707-41301-output.txt");
  prepareFakeApp(launchPendingTargets2670741301App, "26.707.41301", "5103");
  runScriptCommand(launchPendingTargets2670741301App, ["launch"], launchPendingTargets2670741301Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2670741301Output), "Runtime patch interception did not observe required targets: none.", "expected build 5103 not to require the legacy Plugins access target", readOutput(launchPendingTargets2670741301Output));
  assertNotContains(readOutput(launchPendingTargets2670741301Output), "Plugins access", "expected build 5103 missing-target output not to name Plugins access", readOutput(launchPendingTargets2670741301Output));
  assertNoLaunchCalls(launchPendingTargets2670741301Output);
  assertNoBundleMutationTools(launchPendingTargets2670741301Output);

  const launchPendingTargets2670761608App = join(tmpDir, "LaunchPendingTargets2670761608.app");
  const launchPendingTargets2670761608Output = join(tmpDir, "launch-pending-targets-26707-61608-output.txt");
  prepareFakeApp(launchPendingTargets2670761608App, "26.707.61608", "5200");
  runScriptCommand(launchPendingTargets2670761608App, ["launch"], launchPendingTargets2670761608Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2670761608Output), "Runtime patch interception did not observe required targets: none.", "expected build 5200 not to require the legacy Plugins access target", readOutput(launchPendingTargets2670761608Output));
  assertNotContains(readOutput(launchPendingTargets2670761608Output), "Plugins access", "expected build 5200 missing-target output not to name Plugins access", readOutput(launchPendingTargets2670761608Output));
  assertNoLaunchCalls(launchPendingTargets2670761608Output);
  assertNoBundleMutationTools(launchPendingTargets2670761608Output);

  const launchPendingTargets2670771524App = join(tmpDir, "LaunchPendingTargets2670771524.app");
  const launchPendingTargets2670771524Output = join(tmpDir, "launch-pending-targets-26707-71524-output.txt");
  prepareFakeApp(launchPendingTargets2670771524App, "26.707.71524", "5263");
  runScriptCommand(launchPendingTargets2670771524App, ["launch"], launchPendingTargets2670771524Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2670771524Output), "Runtime patch interception did not observe required targets: none.", "expected build 5263 not to require the legacy Plugins access target", readOutput(launchPendingTargets2670771524Output));
  assertNotContains(readOutput(launchPendingTargets2670771524Output), "Plugins access", "expected build 5263 missing-target output not to name Plugins access", readOutput(launchPendingTargets2670771524Output));
  assertNoLaunchCalls(launchPendingTargets2670771524Output);
  assertNoBundleMutationTools(launchPendingTargets2670771524Output);

  const launchPendingTargets2670772221App = join(tmpDir, "LaunchPendingTargets2670772221.app");
  const launchPendingTargets2670772221Output = join(tmpDir, "launch-pending-targets-26707-72221-output.txt");
  prepareFakeApp(launchPendingTargets2670772221App, "26.707.72221", "5307");
  runScriptCommand(launchPendingTargets2670772221App, ["launch"], launchPendingTargets2670772221Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2670772221Output), "Runtime patch interception did not observe required targets: none.", "expected build 5307 not to require the legacy Plugins access target", readOutput(launchPendingTargets2670772221Output));
  assertNotContains(readOutput(launchPendingTargets2670772221Output), "Plugins access", "expected build 5307 missing-target output not to name Plugins access", readOutput(launchPendingTargets2670772221Output));
  assertNoLaunchCalls(launchPendingTargets2670772221Output);
  assertNoBundleMutationTools(launchPendingTargets2670772221Output);

  const launchPendingTargets2670791948App = join(tmpDir, "LaunchPendingTargets2670791948.app");
  const launchPendingTargets2670791948Output = join(tmpDir, "launch-pending-targets-26707-91948-output.txt");
  prepareFakeApp(launchPendingTargets2670791948App, "26.707.91948", "5440");
  runScriptCommand(launchPendingTargets2670791948App, ["launch"], launchPendingTargets2670791948Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2670791948Output), "Runtime patch interception did not observe required targets: none.", "expected build 5440 not to require the legacy Plugins access target", readOutput(launchPendingTargets2670791948Output));
  assertNotContains(readOutput(launchPendingTargets2670791948Output), "Plugins access", "expected build 5440 missing-target output not to name Plugins access", readOutput(launchPendingTargets2670791948Output));
  assertNoLaunchCalls(launchPendingTargets2670791948Output);
  assertNoBundleMutationTools(launchPendingTargets2670791948Output);

  const launchPendingTargets2671521425App = join(tmpDir, "LaunchPendingTargets2671521425.app");
  const launchPendingTargets2671521425Output = join(tmpDir, "launch-pending-targets-26715-21425-output.txt");
  prepareFakeApp(launchPendingTargets2671521425App, "26.715.21425", "5488");
  runScriptCommand(launchPendingTargets2671521425App, ["launch"], launchPendingTargets2671521425Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2671521425Output), "Runtime patch interception did not observe required targets: none.", "expected build 5488 not to require the legacy Plugins access target", readOutput(launchPendingTargets2671521425Output));
  assertNotContains(readOutput(launchPendingTargets2671521425Output), "Plugins access", "expected build 5488 missing-target output not to name Plugins access", readOutput(launchPendingTargets2671521425Output));
  assertNoLaunchCalls(launchPendingTargets2671521425Output);
  assertNoBundleMutationTools(launchPendingTargets2671521425Output);

  const launchPendingTargets2671531925App = join(tmpDir, "LaunchPendingTargets2671531925.app");
  const launchPendingTargets2671531925Output = join(tmpDir, "launch-pending-targets-26715-31925-output.txt");
  prepareFakeApp(launchPendingTargets2671531925App, "26.715.31925", "5551");
  runScriptCommand(launchPendingTargets2671531925App, ["launch"], launchPendingTargets2671531925Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2671531925Output), "Runtime patch interception did not observe required targets: none.", "expected build 5551 not to require the legacy Plugins access target", readOutput(launchPendingTargets2671531925Output));
  assertNotContains(readOutput(launchPendingTargets2671531925Output), "Plugins access", "expected build 5551 missing-target output not to name Plugins access", readOutput(launchPendingTargets2671531925Output));
  assertNoLaunchCalls(launchPendingTargets2671531925Output);
  assertNoBundleMutationTools(launchPendingTargets2671531925Output);

  const launchPendingTargets2671552143App = join(tmpDir, "LaunchPendingTargets2671552143.app");
  const launchPendingTargets2671552143Output = join(tmpDir, "launch-pending-targets-26715-52143-output.txt");
  prepareFakeApp(launchPendingTargets2671552143App, "26.715.52143", "5591");
  runScriptCommand(launchPendingTargets2671552143App, ["launch"], launchPendingTargets2671552143Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2671552143Output), "Runtime patch interception did not observe required targets: none.", "expected build 5591 not to require the legacy Plugins access target", readOutput(launchPendingTargets2671552143Output));
  assertNotContains(readOutput(launchPendingTargets2671552143Output), "Plugins access", "expected build 5591 missing-target output not to name Plugins access", readOutput(launchPendingTargets2671552143Output));
  assertNoLaunchCalls(launchPendingTargets2671552143Output);
  assertNoBundleMutationTools(launchPendingTargets2671552143Output);

  const launchPendingTargets2671561943App = join(tmpDir, "LaunchPendingTargets2671561943.app");
  const launchPendingTargets2671561943Output = join(tmpDir, "launch-pending-targets-26715-61943-output.txt");
  prepareFakeApp(launchPendingTargets2671561943App, "26.715.61943", "5628");
  runScriptCommand(launchPendingTargets2671561943App, ["launch"], launchPendingTargets2671561943Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2671561943Output), "Runtime patch interception did not observe required targets: none.", "expected build 5628 not to require the legacy Plugins access target", readOutput(launchPendingTargets2671561943Output));
  assertNotContains(readOutput(launchPendingTargets2671561943Output), "Plugins access", "expected build 5628 missing-target output not to name Plugins access", readOutput(launchPendingTargets2671561943Output));
  assertNoLaunchCalls(launchPendingTargets2671561943Output);
  assertNoBundleMutationTools(launchPendingTargets2671561943Output);

  const launchPendingTargets2671570719App = join(tmpDir, "LaunchPendingTargets2671570719.app");
  const launchPendingTargets2671570719Output = join(tmpDir, "launch-pending-targets-26715-70719-output.txt");
  prepareFakeApp(launchPendingTargets2671570719App, "26.715.70719", "5650");
  runScriptCommand(launchPendingTargets2671570719App, ["launch"], launchPendingTargets2671570719Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2671570719Output), "Runtime patch interception did not observe required targets: none.", "expected build 5650 not to require the legacy Plugins access target", readOutput(launchPendingTargets2671570719Output));
  assertNotContains(readOutput(launchPendingTargets2671570719Output), "Plugins access", "expected build 5650 missing-target output not to name Plugins access", readOutput(launchPendingTargets2671570719Output));
  assertNoLaunchCalls(launchPendingTargets2671570719Output);
  assertNoBundleMutationTools(launchPendingTargets2671570719Output);

  const launchPendingTargets2671572028App = join(tmpDir, "LaunchPendingTargets2671572028.app");
  const launchPendingTargets2671572028Output = join(tmpDir, "launch-pending-targets-26715-72028-output.txt");
  prepareFakeApp(launchPendingTargets2671572028App, "26.715.72028", "5706");
  runScriptCommand(launchPendingTargets2671572028App, ["launch"], launchPendingTargets2671572028Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2671572028Output), "Runtime patch interception did not observe required targets: none.", "expected build 5706 not to require the legacy Plugins access target", readOutput(launchPendingTargets2671572028Output));
  assertNotContains(readOutput(launchPendingTargets2671572028Output), "Plugins access", "expected build 5706 missing-target output not to name Plugins access", readOutput(launchPendingTargets2671572028Output));
  assertNoLaunchCalls(launchPendingTargets2671572028Output);
  assertNoBundleMutationTools(launchPendingTargets2671572028Output);

  const launchPendingTargets2671572359App = join(tmpDir, "LaunchPendingTargets2671572359.app");
  const launchPendingTargets2671572359Output = join(tmpDir, "launch-pending-targets-26715-72359-output.txt");
  prepareFakeApp(launchPendingTargets2671572359App, "26.715.72359", "5718");
  runScriptCommand(launchPendingTargets2671572359App, ["launch"], launchPendingTargets2671572359Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2671572359Output), "Runtime patch interception did not observe required targets: none.", "expected build 5718 not to require the legacy Plugins access target", readOutput(launchPendingTargets2671572359Output));
  assertNotContains(readOutput(launchPendingTargets2671572359Output), "Plugins access", "expected build 5718 missing-target output not to name Plugins access", readOutput(launchPendingTargets2671572359Output));
  assertNoLaunchCalls(launchPendingTargets2671572359Output);
  assertNoBundleMutationTools(launchPendingTargets2671572359Output);

  const launchPendingTargets2672130844App = join(tmpDir, "LaunchPendingTargets2672130844.app");
  const launchPendingTargets2672130844Output = join(tmpDir, "launch-pending-targets-26721-30844-output.txt");
  prepareFakeApp(launchPendingTargets2672130844App, "26.721.30844", "5813");
  runScriptCommand(launchPendingTargets2672130844App, ["launch"], launchPendingTargets2672130844Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2672130844Output), "Runtime patch interception did not observe required targets: none.", "expected build 5813 not to require the legacy Plugins access target", readOutput(launchPendingTargets2672130844Output));
  assertNotContains(readOutput(launchPendingTargets2672130844Output), "Plugins access", "expected build 5813 missing-target output not to name Plugins access", readOutput(launchPendingTargets2672130844Output));
  assertNoLaunchCalls(launchPendingTargets2672130844Output);
  assertNoBundleMutationTools(launchPendingTargets2672130844Output);

  const launchPendingTargets2672131836App = join(tmpDir, "LaunchPendingTargets2672131836.app");
  const launchPendingTargets2672131836Output = join(tmpDir, "launch-pending-targets-26721-31836-output.txt");
  prepareFakeApp(launchPendingTargets2672131836App, "26.721.31836", "5828");
  runScriptCommand(launchPendingTargets2672131836App, ["launch"], launchPendingTargets2672131836Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2672131836Output), "Runtime patch interception did not observe required targets: none.", "expected build 5828 not to require the legacy Plugins access target", readOutput(launchPendingTargets2672131836Output));
  assertNotContains(readOutput(launchPendingTargets2672131836Output), "Plugins access", "expected build 5828 missing-target output not to name Plugins access", readOutput(launchPendingTargets2672131836Output));
  assertNoLaunchCalls(launchPendingTargets2672131836Output);
  assertNoBundleMutationTools(launchPendingTargets2672131836Output);

  const launchPendingTargets2672141059App = join(tmpDir, "LaunchPendingTargets2672141059.app");
  const launchPendingTargets2672141059Output = join(tmpDir, "launch-pending-targets-26721-41059-output.txt");
  prepareFakeApp(launchPendingTargets2672141059App, "26.721.41059", "5848");
  runScriptCommand(launchPendingTargets2672141059App, ["launch"], launchPendingTargets2672141059Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2672141059Output), "Runtime patch interception did not observe required targets: none.", "expected build 5848 not to require the legacy Plugins access target", readOutput(launchPendingTargets2672141059Output));
  assertNotContains(readOutput(launchPendingTargets2672141059Output), "Plugins access", "expected build 5848 missing-target output not to name Plugins access", readOutput(launchPendingTargets2672141059Output));
  assertNoLaunchCalls(launchPendingTargets2672141059Output);
  assertNoBundleMutationTools(launchPendingTargets2672141059Output);

  const launchPendingTargets2672181911App = join(tmpDir, "LaunchPendingTargets2672181911.app");
  const launchPendingTargets2672181911Output = join(tmpDir, "launch-pending-targets-26721-81911-output.txt");
  prepareFakeApp(launchPendingTargets2672181911App, "26.721.81911", "5973");
  runScriptCommand(launchPendingTargets2672181911App, ["launch"], launchPendingTargets2672181911Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2672181911Output), "Runtime patch interception did not observe required targets: none.", "expected build 5973 not to require the legacy Plugins access target", readOutput(launchPendingTargets2672181911Output));
  assertNotContains(readOutput(launchPendingTargets2672181911Output), "Plugins access", "expected build 5973 missing-target output not to name Plugins access", readOutput(launchPendingTargets2672181911Output));
  assertNoLaunchCalls(launchPendingTargets2672181911Output);
  assertNoBundleMutationTools(launchPendingTargets2672181911Output);

  const launchPendingTargets2672740816App = join(tmpDir, "LaunchPendingTargets2672740816.app");
  const launchPendingTargets2672740816Output = join(tmpDir, "launch-pending-targets-26727-40816-output.txt");
  prepareFakeApp(launchPendingTargets2672740816App, "26.727.40816", "6067");
  runScriptCommand(launchPendingTargets2672740816App, ["launch"], launchPendingTargets2672740816Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2672740816Output), "Runtime patch interception did not observe required targets: none.", "expected build 6067 not to require the legacy Plugins access target", readOutput(launchPendingTargets2672740816Output));
  assertNotContains(readOutput(launchPendingTargets2672740816Output), "Plugins access", "expected build 6067 missing-target output not to name Plugins access", readOutput(launchPendingTargets2672740816Output));
  assertNoLaunchCalls(launchPendingTargets2672740816Output);
  assertNoBundleMutationTools(launchPendingTargets2672740816Output);

  const launchPendingTargets2672751351App = join(tmpDir, "LaunchPendingTargets2672751351.app");
  const launchPendingTargets2672751351Output = join(tmpDir, "launch-pending-targets-26727-51351-output.txt");
  prepareFakeApp(launchPendingTargets2672751351App, "26.727.51351", "6119");
  runScriptCommand(launchPendingTargets2672751351App, ["launch"], launchPendingTargets2672751351Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2672751351Output), "Runtime patch interception did not observe required targets: none.", "expected build 6119 not to require the legacy Plugins access target", readOutput(launchPendingTargets2672751351Output));
  assertNotContains(readOutput(launchPendingTargets2672751351Output), "Plugins access", "expected build 6119 missing-target output not to name Plugins access", readOutput(launchPendingTargets2672751351Output));
  assertNoLaunchCalls(launchPendingTargets2672751351Output);
  assertNoBundleMutationTools(launchPendingTargets2672751351Output);

  const launchPendingTargets2673061309App = join(tmpDir, "LaunchPendingTargets2673061309.app");
  const launchPendingTargets2673061309Output = join(tmpDir, "launch-pending-targets-26730-61309-output.txt");
  prepareFakeApp(launchPendingTargets2673061309App, "26.730.61309", "6223");
  runScriptCommand(launchPendingTargets2673061309App, ["launch"], launchPendingTargets2673061309Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2673061309Output), "Runtime patch interception did not observe required targets: none.", "expected build 6223 not to require the legacy Plugins access target", readOutput(launchPendingTargets2673061309Output));
  assertNotContains(readOutput(launchPendingTargets2673061309Output), "Plugins access", "expected build 6223 missing-target output not to name Plugins access", readOutput(launchPendingTargets2673061309Output));
  assertNoLaunchCalls(launchPendingTargets2673061309Output);
  assertNoBundleMutationTools(launchPendingTargets2673061309Output);

  const launchPendingTargets2673061639App = join(tmpDir, "LaunchPendingTargets2673061639.app");
  const launchPendingTargets2673061639Output = join(tmpDir, "launch-pending-targets-26730-61639-output.txt");
  prepareFakeApp(launchPendingTargets2673061639App, "26.730.61639", "6234");
  runScriptCommand(launchPendingTargets2673061639App, ["launch"], launchPendingTargets2673061639Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2673061639Output), "Runtime patch interception did not observe required targets: none.", "expected build 6234 not to require the legacy Plugins access target", readOutput(launchPendingTargets2673061639Output));
  assertNotContains(readOutput(launchPendingTargets2673061639Output), "Plugins access", "expected build 6234 missing-target output not to name Plugins access", readOutput(launchPendingTargets2673061639Output));
  assertNoLaunchCalls(launchPendingTargets2673061639Output);
  assertNoBundleMutationTools(launchPendingTargets2673061639Output);

  const launchPendingTargets2680341515App = join(tmpDir, "LaunchPendingTargets2680341515.app");
  const launchPendingTargets2680341515Output = join(tmpDir, "launch-pending-targets-26803-41515-output.txt");
  prepareFakeApp(launchPendingTargets2680341515App, "26.803.41515", "6321");
  runScriptCommand(launchPendingTargets2680341515App, ["launch"], launchPendingTargets2680341515Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2680341515Output), "Runtime patch interception did not observe required targets: none.", "expected build 6321 not to require the legacy Plugins access target", readOutput(launchPendingTargets2680341515Output));
  assertNotContains(readOutput(launchPendingTargets2680341515Output), "Plugins access", "expected build 6321 missing-target output not to name Plugins access", readOutput(launchPendingTargets2680341515Output));
  assertNoLaunchCalls(launchPendingTargets2680341515Output);
  assertNoBundleMutationTools(launchPendingTargets2680341515Output);

  const launchPendingTargets2680361601App = join(tmpDir, "LaunchPendingTargets2680361601.app");
  const launchPendingTargets2680361601Output = join(tmpDir, "launch-pending-targets-26803-61601-output.txt");
  prepareFakeApp(launchPendingTargets2680361601App, "26.803.61601", "6396");
  runScriptCommand(launchPendingTargets2680361601App, ["launch"], launchPendingTargets2680361601Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2680361601Output), "Runtime patch interception did not observe required targets: none.", "expected build 6396 not to require the legacy Plugins access target", readOutput(launchPendingTargets2680361601Output));
  assertNotContains(readOutput(launchPendingTargets2680361601Output), "Plugins access", "expected build 6396 missing-target output not to name Plugins access", readOutput(launchPendingTargets2680361601Output));
  assertNoLaunchCalls(launchPendingTargets2680361601Output);
  assertNoBundleMutationTools(launchPendingTargets2680361601Output);

  const launchPendingTargets2681041047App = join(tmpDir, "LaunchPendingTargets2681041047.app");
  const launchPendingTargets2681041047Output = join(tmpDir, "launch-pending-targets-26810-41047-output.txt");
  prepareFakeApp(launchPendingTargets2681041047App, "26.810.41047", "6570");
  runScriptCommand(launchPendingTargets2681041047App, ["launch"], launchPendingTargets2681041047Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2681041047Output), "Runtime patch interception did not observe required targets: none.", "expected build 6570 not to require the legacy Plugins access target", readOutput(launchPendingTargets2681041047Output));
  assertNotContains(readOutput(launchPendingTargets2681041047Output), "Plugins access", "expected build 6570 missing-target output not to name Plugins access", readOutput(launchPendingTargets2681041047Output));
  assertNoLaunchCalls(launchPendingTargets2681041047Output);
  assertNoBundleMutationTools(launchPendingTargets2681041047Output);

  const launchPendingTargets2681052044App = join(tmpDir, "LaunchPendingTargets2681052044.app");
  const launchPendingTargets2681052044Output = join(tmpDir, "launch-pending-targets-26810-52044-output.txt");
  prepareFakeApp(launchPendingTargets2681052044App, "26.810.52044", "6662");
  runScriptCommand(launchPendingTargets2681052044App, ["launch"], launchPendingTargets2681052044Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2681052044Output), "Runtime patch interception did not observe required targets: none.", "expected build 6662 not to require the legacy Plugins access target", readOutput(launchPendingTargets2681052044Output));
  assertNotContains(readOutput(launchPendingTargets2681052044Output), "Plugins access", "expected build 6662 missing-target output not to name Plugins access", readOutput(launchPendingTargets2681052044Output));
  assertNoLaunchCalls(launchPendingTargets2681052044Output);
  assertNoBundleMutationTools(launchPendingTargets2681052044Output);

  const launchPendingTargets2681441407App = join(tmpDir, "LaunchPendingTargets2681441407.app");
  const launchPendingTargets2681441407Output = join(tmpDir, "launch-pending-targets-26814-41407-output.txt");
  prepareFakeApp(launchPendingTargets2681441407App, "26.814.41407", "6720");
  runScriptCommand(launchPendingTargets2681441407App, ["launch"], launchPendingTargets2681441407Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2681441407Output), "Runtime patch interception did not observe required targets: none.", "expected build 6720 not to require the legacy Plugins access target", readOutput(launchPendingTargets2681441407Output));
  assertNotContains(readOutput(launchPendingTargets2681441407Output), "Plugins access", "expected build 6720 missing-target output not to name Plugins access", readOutput(launchPendingTargets2681441407Output));
  assertNoLaunchCalls(launchPendingTargets2681441407Output);
  assertNoBundleMutationTools(launchPendingTargets2681441407Output);

  const launchPendingTargets2681831338App = join(tmpDir, "LaunchPendingTargets2681831338.app");
  const launchPendingTargets2681831338Output = join(tmpDir, "launch-pending-targets-26818-31338-output.txt");
  prepareFakeApp(launchPendingTargets2681831338App, "26.818.31338", "6892");
  runScriptCommand(launchPendingTargets2681831338App, ["launch"], launchPendingTargets2681831338Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2681831338Output), "Runtime patch interception did not observe required targets: none.", "expected build 6892 not to require the legacy Plugins access target", readOutput(launchPendingTargets2681831338Output));
  assertNotContains(readOutput(launchPendingTargets2681831338Output), "Plugins access", "expected build 6892 missing-target output not to name Plugins access", readOutput(launchPendingTargets2681831338Output));
  assertNoLaunchCalls(launchPendingTargets2681831338Output);
  assertNoBundleMutationTools(launchPendingTargets2681831338Output);

  const launchPendingTargets2681841509App = join(tmpDir, "LaunchPendingTargets2681841509.app");
  const launchPendingTargets2681841509Output = join(tmpDir, "launch-pending-targets-26818-41509-output.txt");
  prepareFakeApp(launchPendingTargets2681841509App, "26.818.41509", "6962");
  runScriptCommand(launchPendingTargets2681841509App, ["launch"], launchPendingTargets2681841509Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2681841509Output), "Runtime patch interception did not observe required targets: none.", "expected build 6962 not to require the legacy Plugins access target", readOutput(launchPendingTargets2681841509Output));
  assertNotContains(readOutput(launchPendingTargets2681841509Output), "Plugins access", "expected build 6962 missing-target output not to name Plugins access", readOutput(launchPendingTargets2681841509Output));
  assertNoLaunchCalls(launchPendingTargets2681841509Output);
  assertNoBundleMutationTools(launchPendingTargets2681841509Output);

  const launchPendingTargets2681861809App = join(tmpDir, "LaunchPendingTargets2681861809.app");
  const launchPendingTargets2681861809Output = join(tmpDir, "launch-pending-targets-26818-61809-output.txt");
  prepareFakeApp(launchPendingTargets2681861809App, "26.818.61809", "7019");
  runScriptCommand(launchPendingTargets2681861809App, ["launch"], launchPendingTargets2681861809Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2681861809Output), "Runtime patch interception did not observe required targets: none.", "expected build 7019 not to require the legacy Plugins access target", readOutput(launchPendingTargets2681861809Output));
  assertNotContains(readOutput(launchPendingTargets2681861809Output), "Plugins access", "expected build 7019 missing-target output not to name Plugins access", readOutput(launchPendingTargets2681861809Output));
  assertNoLaunchCalls(launchPendingTargets2681861809Output);
  assertNoBundleMutationTools(launchPendingTargets2681861809Output);

  const launchPendingTargets2682060940App = join(tmpDir, "LaunchPendingTargets2682060940.app");
  const launchPendingTargets2682060940Output = join(tmpDir, "launch-pending-targets-26820-60940-output.txt");
  prepareFakeApp(launchPendingTargets2682060940App, "26.820.60940", "7119");
  runScriptCommand(launchPendingTargets2682060940App, ["launch"], launchPendingTargets2682060940Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2682060940Output), "Runtime patch interception did not observe required targets: none.", "expected build 7119 not to require the legacy Plugins access target", readOutput(launchPendingTargets2682060940Output));
  assertNotContains(readOutput(launchPendingTargets2682060940Output), "Plugins access", "expected build 7119 missing-target output not to name Plugins access", readOutput(launchPendingTargets2682060940Output));
  assertNoLaunchCalls(launchPendingTargets2682060940Output);
  assertNoBundleMutationTools(launchPendingTargets2682060940Output);

  const launchPendingTargets2682541651App = join(tmpDir, "LaunchPendingTargets2682541651.app");
  const launchPendingTargets2682541651Output = join(tmpDir, "launch-pending-targets-26825-41651-output.txt");
  prepareFakeApp(launchPendingTargets2682541651App, "26.825.41651", "7345");
  runScriptCommand(launchPendingTargets2682541651App, ["launch"], launchPendingTargets2682541651Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2682541651Output), "Runtime patch interception did not observe required targets: none.", "expected build 7345 not to require the legacy Plugins access target", readOutput(launchPendingTargets2682541651Output));
  assertNotContains(readOutput(launchPendingTargets2682541651Output), "Plugins access", "expected build 7345 missing-target output not to name Plugins access", readOutput(launchPendingTargets2682541651Output));
  assertNoLaunchCalls(launchPendingTargets2682541651Output);
  assertNoBundleMutationTools(launchPendingTargets2682541651Output);

  const launchPendingTargets2682551511App = join(tmpDir, "LaunchPendingTargets2682551511.app");
  const launchPendingTargets2682551511Output = join(tmpDir, "launch-pending-targets-26825-51511-output.txt");
  prepareFakeApp(launchPendingTargets2682551511App, "26.825.51511", "7377");
  runScriptCommand(launchPendingTargets2682551511App, ["launch"], launchPendingTargets2682551511Output, {
    CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS: "1",
    CODEXFAST_TEST_ALLOW_NONZERO: "1",
  });
  assertContains(readOutput(launchPendingTargets2682551511Output), "Runtime patch interception did not observe required targets: none.", "expected build 7377 not to require the legacy Plugins access target", readOutput(launchPendingTargets2682551511Output));
  assertNotContains(readOutput(launchPendingTargets2682551511Output), "Plugins access", "expected build 7377 missing-target output not to name Plugins access", readOutput(launchPendingTargets2682551511Output));
  assertNoLaunchCalls(launchPendingTargets2682551511Output);
  assertNoBundleMutationTools(launchPendingTargets2682551511Output);

  const missingPgrepLaunchApp = join(tmpDir, "MissingPgrepLaunch.app");
  const missingPgrepLaunchOutput = join(tmpDir, "missing-pgrep-launch-output.txt");
  prepareFakeApp(missingPgrepLaunchApp, "26.519.22136", "3003");
  runScriptCommand(missingPgrepLaunchApp, ["launch"], missingPgrepLaunchOutput, { CODEXFAST_TEST_ALLOW_NONZERO: "1", PATH: stubBin });
  assertContains(readOutput(missingPgrepLaunchOutput), "Action: launch", "expected launch to print an action header", readOutput(missingPgrepLaunchOutput));
  assertContains(readOutput(missingPgrepLaunchOutput), "Compatibility: supported", "expected supported launch to print compatibility", readOutput(missingPgrepLaunchOutput));
  assertContains(readOutput(missingPgrepLaunchOutput), "Cannot determine whether Codex.app is running because pgrep was not found.", "expected launch to fail closed when pgrep is unavailable", readOutput(missingPgrepLaunchOutput));
  assertContains(readOutput(missingPgrepLaunchOutput), "Exit code: 1", "expected missing-pgrep launch to return exit code 1", readOutput(missingPgrepLaunchOutput));
  assertNoLaunchCalls(missingPgrepLaunchOutput);
  assertNoBundleMutationTools(missingPgrepLaunchOutput);

  const runningLaunchApp = join(tmpDir, "RunningLaunch.app");
  const runningLaunchOutput = join(tmpDir, "running-launch-output.txt");
  prepareFakeApp(runningLaunchApp);
  runScriptCommand(runningLaunchApp, ["launch"], runningLaunchOutput, { CODEXFAST_TEST_CODEX_RUNNING: "1", CODEXFAST_TEST_ALLOW_NONZERO: "1" });
  assertContains(readOutput(runningLaunchOutput), "Action: launch", "expected launch to print an action header", readOutput(runningLaunchOutput));
  assertContains(readOutput(runningLaunchOutput), "Compatibility: supported", "expected supported launch to print compatibility", readOutput(runningLaunchOutput));
  assertContains(readOutput(runningLaunchOutput), "Codex.app is already running. Quit Codex.app before using runtime launch.", "expected launch to fail closed when Codex.app is running", readOutput(runningLaunchOutput));
  assertContains(readOutput(runningLaunchOutput), "Exit code: 1", "expected running launch to return exit code 1", readOutput(runningLaunchOutput));
  assertNoLaunchCalls(runningLaunchOutput);
  assertNoBundleMutationTools(runningLaunchOutput);

  console.log("runtime launch flow test passed");
}

try {
  main();
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}
