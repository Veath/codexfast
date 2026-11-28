---
name: codexfast-build-adaptation
description: Use when adapting codexfast locally on macOS to a new Codex.app or ChatGPT.app build using read-only verification before adding an exact whitelist entry.
---

# Codexfast Build Adaptation

## Overview

Use this skill when a new `Codex.app` or `ChatGPT.app` (`com.openai.codex`) build is installed locally on macOS and `codexfast` needs to verify compatibility, fix any signature drift, and admit the exact version/build key safely.

The primary automated gate is the read-only verifier (`pnpm adapt:verify`), which inspects a `.app` bundle, `app.asar`, or extracted app tree without writing to the installed app.

## When To Use

- Adapting `codexfast` to a newly released `Codex.app` or `ChatGPT.app` build on macOS
- Triaging renderer, runtime-URL, or main-process Sparkle/settings-schema signature drifts on a candidate build
- Adding a validated exact `CFBundleShortVersionString` + `CFBundleVersion` entry to the strict whitelist and syncing tests and docs

Use `codexfast-development-flow` for general feature or architecture work, and use `codexfast-release-flow` for version bumps, npm publishing, and GitHub releases after adaptation is complete.

## Strict Safety & Policy Boundaries

- **Strict exact whitelist is mandatory**: Every supported build requires its own exact `<CFBundleShortVersionString>+<CFBundleVersion>` key in `src/supported-app-versions.mts`. Never relax admission to major/minor prefixes, wildcards, or open-ended version ranges. Numeric threshold rules (such as official GPT-5.6 at `26.707.41301+5103`) apply only after exact-key whitelist admission.
- **Minimal runtime-only public CLI**: Generated `bin/codexfast` remains runtime-only with minimal public commands (`launch`, `help`, `version`). Do not add public inspection, adaptation, file-patching, restore, or watcher commands, and do not reintroduce bundle unpack/repack, archive rewrite, persistent `Contents/Resources/app`, or local `codesign` mutation flows.
- **Zero bundle mutation and no unsolicited app disruption**: Never modify `/Applications/Codex.app`, `/Applications/ChatGPT.app`, `Contents/Resources/app.asar`, `Contents/Info.plist`, or app code signatures. Never quit or relaunch a currently running `Codex.app` or `ChatGPT.app` process unless the user explicitly asks.
- **Strict validation boundary**: Never claim real-app UI smoke validation from extracted-bundle or read-only ASAR verification alone. Always separate automated read-only verification (`pnpm adapt:verify`) from the live manual checklist in `docs/real-app-validation.md`.

## Verification CLI Reference

- `pnpm adapt:verify <extracted-app-dir-or-app-bundle-or-app.asar> [flags]` — alias for `tsx scripts/inspect-bundle-targets.mts --verify`
- `pnpm inspect:bundle-targets <assets-dir-or-extracted-app-dir>` — legacy quick renderer target inspection; also accepts `--verify` directly

Supported `--verify` flags:

- `--app-bundle <path>`: read-only `.app` bundle path for `Info.plist` metadata and before/after `Info.plist` & `app.asar` SHA-256 integrity checks when inspecting an extracted directory
- `--version-key <version+build>`: explicit version/build key when `Info.plist` is unavailable
- `--policy-version <version+build>`: override the target-filter policy key (defaults to the detected key if whitelisted, otherwise the latest supported build)
- `--require-intelligence-speed`: require `Composer Intelligence Speed menu` (for pre-`26.810` checks)
- `--check-bin`: verify byte-for-byte renderer patch parity against generated `bin/codexfast`'s embedded `__PATCHER_SOURCE__`
- `--json`: emit machine-readable JSON verdict (`ready-for-adaptation` vs `needs-signature-update`)

Exit codes in `--verify` mode:

- `0` when `verdict === "ready-for-adaptation"`
- `1` when `verdict === "needs-signature-update"` or on usage/IO error

## Local-Mac Adaptation Workflow

### Step 1: Read-Only Preflight

1. Read bundle metadata without writing to the app bundle, and confirm `CFBundleIdentifier` is `com.openai.codex` (distinguishing the Codex Electron `ChatGPT.app` bundle from unrelated apps):
   ```bash
   plutil -p /Applications/Codex.app/Contents/Info.plist | grep -E 'CFBundle(Identifier|ShortVersionString|Version)'
   # or /Applications/ChatGPT.app/Contents/Info.plist
   ```
   - Record the exact `<CFBundleShortVersionString>+<CFBundleVersion>` key. If both `/Applications/Codex.app` and `/Applications/ChatGPT.app` exist locally, remember `codexfast` defaults to `/Applications/Codex.app` unless `CODEXFAST_APP_BUNDLE` is set.
2. Record the baseline code-signature state of the installed bundle:
   ```bash
   codesign --verify --deep --strict /Applications/Codex.app
   # or /Applications/ChatGPT.app
   ```
   - If the baseline signature already fails before you touch anything, verify the bundle's provenance (ensure it is an unmodified official upstream build, not a locally mutated copy) before trusting it for adaptation.
3. Load baseline repo context: read `docs/feature-scope.md`, `docs/patch-targets.md`, and the closest prior note under `docs/bundle-notes/`.
4. Run automated read-only verification directly against the installed bundle:
   ```bash
   pnpm adapt:verify /Applications/Codex.app --check-bin --json
   # or /Applications/ChatGPT.app
   ```
   - Pointing at a `.app` bundle reads `Contents/Info.plist` and `Contents/Resources/app.asar` directly with zero temporary extraction and zero bundle writes, and automatically records before/after `Info.plist` and `app.asar` SHA-256 hashes in `integrity`.
   - Pointing directly at a standalone `app.asar` also avoids temporary extraction and hashes `app.asar` before/after, but does not resolve `Info.plist` metadata unless `--app-bundle <path>` (or `--version-key <version+build>`) is passed.
   - If inspecting a read-only extracted directory outside the repo, pass `--app-bundle /Applications/Codex.app` (or `/Applications/ChatGPT.app`) so metadata and before/after bundle SHA-256 integrity checks still run, or pass `--version-key <version+build>` when `Info.plist` is unavailable.
   - For pre-`26.810` checks that still expect an explicit composer Intelligence Speed gate, add `--require-intelligence-speed` (and `--policy-version <version+build>` if evaluating against a historical policy).

### Step 2: Interpret the Verdict & Triage Drifts

During Step 1–2 preflight on a new, unwhitelisted candidate build, `whitelistStatus: "unsupported"` with `policyFallbackUsed: true` (`policyVersionKey` = latest supported build) is expected; it becomes `whitelistStatus: "supported"` in Step 5 after exact-key admission. (When neither a `.app` bundle nor `--version-key` is given, `whitelistStatus` is `"unknown"`.)

#### When `verdict === "needs-signature-update"` (exit code `1`)

Inspect all relevant diagnostic fields before changing code:

- `blockingReasons`: summary of every blocking check that failed.
- `rendererTargets[].needleFiles` (on renderer targets with `status: "needle-only"`): confirms the feature needle still exists in a renderer chunk whose minified shape drifted.
- `rendererFileErrors`: runtime errors thrown while applying a target replacement (for example callback capture errors in `disable-automatic-updates-setting-26818`).
- `rendererTargets[].uninterceptedFiles`: matching renderer files at paths rejected by `isRuntimeJavaScriptResource` in `src/cli-runtime-patcher.mts` (for example nested renderer paths such as `webview/assets/async/*.js`).
- `mainProcess.schemaUnpatchedCandidates`: `.vite/build/*.js` files containing settings-schema candidates not matched by `patchMainProcessSettingsSchemaSource`.
- `mainProcess.updaterUnpatchedCandidates`: `.vite/build/*.js` files containing Sparkle updater candidates not matched by `patchMainProcessAutomaticUpdateSource`.
- `mainProcess.missingUpdaterSubPatches`: updater modules where the primary background-check signature matched, but an auxiliary automatic path (such as `scheduleForcedUpdateInstall` or `setAutomaticBackgroundDownloadsEnabledForMac`) drifted.
- `mainProcess.missingManualMethods`: manual `checkForUpdates` or `installUpdatesIfAvailable` methods present in the original updater that were lost or broken in the patched updater output (manual update actions must remain intact; never disable Sparkle globally).
- `mainProcess.nonDirectChildFiles`, `mainProcess.parseFailures`, and `mainProcess.idempotencyFailures`: matched main-process files outside direct `.vite/build/*.js` children (not matched by the launcher hook's `viteBuildFilePattern`), invalid patched JS syntax, or non-idempotent main-process patches.
- `rendererParseFailures`: invalid ESM/JavaScript syntax generated by a renderer patch.
- `rendererIdempotencyFailures`: patched renderer files that fail repeated-patch idempotency on a second pass.
- `binPatcherParityMismatches` (when `--check-bin` is passed): stale or divergent generated `bin/codexfast` relative to `src/`.

Fix drifts using a strict TDD loop:

1. Write a failing fixture test in `test/suites/runtime-patch-suite.mts` first reproducing the exact drifted shape (asserting both patched output and removal of the original guard, plus parse safety and second-pass idempotency).
2. Add the narrowest signature/target fix:
   - Renderer targets: `src/targets/*` (`speed.mts`, `updates.mts`, `plugins.mts`, `models.mts`, `builders.mts`), ensuring any new exported spec list is aggregated in `src/patcher-targets.mts`.
   - Main-process schema or Sparkle hook: `src/cli-update-settings.mts` — keep BOTH `patchMainProcess*Source` (checked by `pnpm adapt:verify`) and `createMainProcessAutomaticUpdateHookSource` (executed at runtime via `NODE_OPTIONS`) in sync, and cover both in `test/suites/runtime-patch-suite.mts`.
   - Runtime URL matching: `src/cli-runtime-patcher.mts` — only if `isRuntimeJavaScriptResource` legitimately needs a new runtime URL pattern, and update `runRuntimeUrlSelfTest` in the same change.
3. Rebuild `bin/codexfast` with `pnpm build`.
4. Re-run `pnpm adapt:verify <bundle-or-dir> --check-bin` until `verdict === "ready-for-adaptation"` (exit code `0`).

#### When `verdict === "ready-for-adaptation"` with `warnings` (exit code `0`)

Do not treat exit code `0` as permission to skip warnings:

- Inspect every entry in `warnings`.
- **Absent optional renderer row**: e.g., `Disable automatic updates setting` with `status: "missing"` and 0 needles (as seen on `26.810.52044+6662` and `26.814.41407+6720`). Confirm directly against the bundle whether upstream removed the row rather than renaming its needle or moving it to another chunk, and document the exact support scope accurately in the new bundle note, `docs/feature-scope.md`, `docs/compatibility-matrix.md`, `docs/troubleshooting.md`, and READMEs.
- **Advisory target `needle-only` hits**: e.g., `Composer Intelligence Speed menu` needle hits on post-`26.810` builds where the UI is driven directly by service-tier options; confirm whether an actual UI gate returned before dismissing the warning.
- **Unchecked main process (`mainProcess.checked === false`)**: happens when an extracted directory lacks `.vite/build/`; verify against the `.app` bundle or full extracted tree so main-process schema and Sparkle hooks are actually checked.

### Step 3: Exact-Key Admission & Regression Coverage (TDD)

1. Add exact-key test coverage first in `test/runtime-launch-flow.mts` and `test/suites/runtime-patch-suite.mts`:
   - Exact-key launch gate acceptance (keeping unsupported-version blocking tests intact)
   - Pending-target (`CODEXFAST_TEST_RUNTIME_LAUNCH_PENDING_TARGETS`) expectations for the build's required initial labels
   - Official Plugins and official GPT-5.6 runtime target-filtering policy coverage (`runtimePatcherSourceForVersion`)
2. Add the exact `<CFBundleShortVersionString>+<CFBundleVersion>` key to `SUPPORTED_APP_VERSIONS` in `src/supported-app-versions.mts`.
3. Add the exact key to the required runtime policy sets in `src/cli-runtime-launch.mts` (`runtimePatchNoPluginsAccessRequiredVersionKeys` and `runtimePatchNoPluginTargetsVersionKeys` when Plugins uses the official app path; confirm the official GPT-5.6 threshold at `26.707.41301+5103` applies as expected without relaxing the whitelist).
4. Regenerate `bin/codexfast` with `pnpm build`.

### Step 4: Documentation Sync

Update all relevant documentation in the same change:

- `docs/compatibility-matrix.md`: add the exact `version`, `build`, `supported` status, feature list, verification date, and honest verification notes.
- `docs/bundle-notes/<YYYY-MM-DD>-<codex-app|chatgpt-app>-<version>-build-<build>.md`: record bundle identity, matched renderer and `.vite/build` chunks, policy skips, and verification boundaries.
- `docs/feature-scope.md`: record build-specific behavior or missing/changed UI paths.
- `docs/patch-targets.md`: record moved chunks, new needles, or added target specs.
- `docs/real-app-validation.md`: add the build's manual runtime-launch and UI smoke-test expectations.
- `docs/troubleshooting.md`: update build-specific skip lists, chunk notes, and diagnostic hints.
- `README.md` and `README.zh-CN.md`: add the verified build newest-first in both files so English and Chinese lists remain in sync.
- `CHANGELOG.md`: add the adaptation note under the active `Unreleased` (or target release) section.

### Step 5: Final Verification & Validation Boundary

1. Run the full repository verification suite:
   ```bash
   pnpm build:check
   pnpm typecheck
   pnpm check:version-drift
   pnpm test
   pnpm pack --dry-run
   ```
2. Re-run read-only verification against the installed bundle (or extracted directory with `--app-bundle`):
   ```bash
   pnpm adapt:verify /Applications/Codex.app --check-bin --json
   # or /Applications/ChatGPT.app (omit --json for the formatted human-readable report)
   ```
   Confirm all of the following:
   - `verdict === "ready-for-adaptation"` (exit code `0`)
   - `whitelistStatus === "supported"` and `policyFallbackUsed === false`
   - `binPatcherParityChecked === true` and `binPatcherParityMismatches` is empty
   - `mainProcess.checked === true`
   - `integrity.unchanged === true` (matching before/after `Info.plist` and `app.asar` SHA-256 hashes)
3. Re-check the installed bundle signature and confirm it is unchanged from Step 1:
   ```bash
   codesign --verify --deep --strict /Applications/Codex.app
   # or /Applications/ChatGPT.app
   ```
4. Explicitly record the **Validation Boundary** in docs and your final report:
   - **Automated read-only verification proves**:
     - `pnpm adapt:verify ... --check-bin`: exact bundle metadata, target matching, runtime URL interceptability, patched ESM syntax validity, second-pass idempotency, `bin/codexfast` embedded patcher parity, main-process schema and Sparkle updater hook coverage (including preserved manual update methods), and untouched `Info.plist`/`app.asar` SHA-256 integrity.
     - Repo checks (`pnpm build:check`, `pnpm typecheck`, `pnpm check:version-drift`, `pnpm test`, `pnpm pack --dry-run`): CLI build parity, TypeScript validity, supported-version doc alignment, and regression suite coverage.
   - **Manual live validation (`docs/real-app-validation.md`) is still required to claim**: real CDP startup timing, lazy-chunk interception in a live Electron window, visible Settings / Composer / Plugins UI rendering, and interactive Fast or update-suppression behavior after a full quit and relaunch.

## Stop Conditions

- Stop and do not admit the build if `pnpm adapt:verify ... --check-bin` exits non-zero or reports `verdict: "needs-signature-update"`.
- Stop if any `blockingReasons`, `rendererFileErrors`, `rendererTargets[].uninterceptedFiles`, `rendererParseFailures`, `rendererIdempotencyFailures`, `binPatcherParityMismatches`, `mainProcess.schemaUnpatchedCandidates`, `mainProcess.updaterUnpatchedCandidates`, `mainProcess.missingUpdaterSubPatches`, `mainProcess.missingManualMethods`, `mainProcess.nonDirectChildFiles`, `mainProcess.parseFailures`, or `mainProcess.idempotencyFailures` remain unresolved, or if `mainProcess.checked` is `false`.
- Stop if `integrity.unchanged` is not `true` or if `codesign --verify --deep --strict` fails or changes relative to Step 1 (if the baseline bundle signature already failed in Step 1, confirm clean official upstream provenance before adapting).
- Stop if any `warnings` (such as a missing renderer update row or advisory `needle-only` hit) have not been confirmed directly against the bundle contents.
- Stop before quitting or relaunching a running `Codex.app` or `ChatGPT.app` instance unless the user explicitly requested live launch testing.
- Stop if `pnpm build:check`, `pnpm typecheck`, `pnpm check:version-drift`, or `pnpm test` fails.

## Common Mistakes

- Relaxing `src/supported-app-versions.mts` to a prefix, wildcard, or numeric range instead of an exact `<version>+<build>` key.
- Adding a build to `src/supported-app-versions.mts` without also updating `runtimePatchNoPluginsAccessRequiredVersionKeys` and `runtimePatchNoPluginTargetsVersionKeys` in `src/cli-runtime-launch.mts`.
- Updating `patchMainProcess*Source` in `src/cli-update-settings.mts` without updating the matching regex/replacement inside `createMainProcessAutomaticUpdateHookSource`.
- Running `pnpm adapt:verify ... --check-bin` after editing `src/` without running `pnpm build` first.
- Treating `status: "needle-only"` as "feature removed" instead of signature drift, or accepting `status: "missing"` without confirming the needle was not renamed or relocated.
- Ignoring `rendererTargets[].uninterceptedFiles` when upstream moves a matched renderer chunk into a nested directory rejected by `isRuntimeJavaScriptResource`.
- Claiming real-app UI smoke validation when only read-only ASAR or extracted-bundle verification was run.
- Letting `docs/compatibility-matrix.md`, `README.md`, and `README.zh-CN.md` drift out of sync (always run `pnpm check:version-drift`).
- Committing personal machine absolute paths, extracted `app.asar` files, or temporary inspection artifacts.
