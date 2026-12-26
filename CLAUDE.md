# SoulSync (mood-tracker) — Project Guide

Privacy-first mood tracker. 100% local (SQLite + on-device files), no account, no cloud, no tracking.
App code lives under `frontend/`. Expo SDK 56, React Native 0.85, new architecture (Fabric — now
unconditional; the legacy arch + `newArchEnabled` field were removed from RN at SDK 55),
expo-router (SDK-56 forked react-navigation internally — no `@react-navigation/*` deps), TypeScript
6 strict. (Upgraded 52→56 and **shipped as v2.0.0 on 2026-06-12** via the GitHub Actions CI lane —
device-QA'd on the Pixel 3, data-survival update-path verified. See `frontend/docs/sdk56-hop4-notes.md`
+ `frontend/docs/sdk56-endgame-notes.md`.)

Public repo: `Antimatter543/mood-tracker` (Anti's). Releases: GitHub Releases (APK).

## Features go through Anti; bug fixes do not (Anti, 2026-11-13)

- **Bug fixes** (ours, or a community PR/issue): judge it, fix it, merge, release. No ask needed.
- **Anything feature-like** (a new feature, setting, screen or option, a deliberate behaviour change, a feature-request issue, a community PR that adds one, or our own idea): **never build or merge it without Anti's yes.** Send him a Telegram the same session (`~/bin/astra-telegram-send.py`): "Potential feature request for SoulSync", one line on what it adds, and the PR/issue links. Log it in `~/ops/WAITING.md` and leave it open.
- Reviewing, running CI and telling the contributor the owner is deciding are fine. A PR that mixes a fix with a feature: the feature part waits. Unsure whether it is a bug or a feature: treat it as a feature.

## Releasing & Versioning — DETERMINISTIC

**Single source of truth: `frontend/app.json` `expo.version`** (semver). Everything else is derived.

- `android.versionCode` + iOS `buildNumber` are **DERIVED, never hand-edited**:
  `MAJOR*10000 + MINOR*100 + PATCH` (e.g. `1.2.1` -> `10201`). `scripts/bump-version.js` computes them.
- `eas.json` uses `appVersionSource: "local"` — the version lives in the repo, NOT hidden EAS server state.
- **Invariant:** `git tag == app.json version == APK versionName == GitHub release tag == asset (SoulSync-<version>.apk)`.

### ONE build lane — GitHub Actions CI (`.github/workflows/release-apk.yml`), FREE + permanent
Portfolio policy 2026-07-03: EAS cloud builds are prod/iOS-only (`eas-build-guard.sh` hook-enforced);
this app is Android-only, so the free CI gradlew lane is the ONLY build path. (The old EAS lane was
removed from `release.sh` the same day — git history has it if ever needed.)
  - **Cut a release** = ONE command: `scripts/release.sh patch|minor|major` — gates -> bump ->
    commit -> tag -> push. The `v*` tag push fires CI, which builds + signs + creates the GitHub Release.
    **Gate (since 2026-11-02):** tsc locally, but jest is NOT run on the laptop: the script requires a green
    `pr-checks.yml` run on a commit with the IDENTICAL git tree as HEAD (a squash-merge of an up-to-date PR
    matches its PR head). No match: `gh workflow run pr-checks.yml -R Antimatter543/mood-tracker --ref main`,
    wait, rerun. `LOCAL_JEST=1` restores the old local run.
  - **Community PRs (since 2026-11-02):** `.github/workflows/pr-checks.yml` runs tsc + full jest on every PR and every
    push to main (TZ pinned to Australia/Brisbane by `frontend/jest.globalSetup.js`, guarded by
    `__tests__/timezonePinned.test.ts`: ~10 suites assume it; every action is SHA-pinned); `CONTRIBUTING.md` + a PR template ask for
    screenshots. Fork runs can need approval: `gh api -X POST repos/Antimatter543/mood-tracker/actions/runs/<id>/approve`.
    Fixups go on the contributor's branch (maintainerCanModify) as new commits, never a force-push, so credit
    stays theirs. Stacked PRs conflict after the lower one is squashed: merge main into the upper branch and
    check the resolved tree against a QA'd integration build with `git diff <integration> --stat`.
    Manual equivalent (if the script itself is broken):
    ```bash
    cd frontend
    npx tsc --noEmit && npx jest --silent          # the real gate (NOT `npm run check`*)
    VERSION="$(node scripts/bump-version.js patch)" # patch|minor|major
    git add app.json && git commit -m "release: v$VERSION" && git tag "v$VERSION"
    git push origin main --tags                     # the tag push fires the CI lane
    ```
    CI then: `npm ci` -> `npx expo prebuild --platform android` (CNG; applies `withReleaseAbis` arm-only +
    R8/shrink) -> `gradlew assembleRelease` signed via `-Pandroid.injected.signing.*` from the repo-secret
    keystore -> renames to `SoulSync-<version>.apk` -> creates the GitHub Release (idempotent:
    `gh release view||create` then `upload --clobber`). Watch: `ASTRA_GH_WATCH_CAP=590 ~/bin/astra-gh-run-watch <id> -R Antimatter543/mood-tracker` (Bash timeout 600000; exit 124 = still running, re-issue; exit 1 prints the failed step).
  - ***`npm run check` also runs `expo lint`, which has ONE pre-existing non-blocking error**
    (`'__dirname' is not defined` in the Node build script `scripts/bump-version.js` — eslint-config-expo 8
    doesn't treat `scripts/*.js` as node env). `release.sh` gates on `tsc + jest` ONLY, so it does not block a
    release. (The `upgrade/sdk-56` branch carries the `.eslintrc.js` node-env override that fixes it.)
  - **Branch QA builds** (build any ref, NO release): `gh workflow run release-apk.yml
    -R Antimatter543/mood-tracker --ref <branch>` (or `-f ref=<branch>`). Uploads the APK as a **run
    artifact**.
  - **Every push to `main`** (added 2026-07-05) auto-builds the signed APK and publishes/refreshes a
    rolling **`main-latest` PRERELEASE** (`…/releases/tag/main-latest`, always the newest main) — an
    installable dev build per merge, asset `SoulSync-main.apk`. It is NOT a versioned release (app.json
    version isn't bumped between releases); `v*` tags remain the real production releases. Watch:
    `gh run list -R Antimatter543/mood-tracker --branch main`.

- **Keystore custody** (the app's PERMANENT signing identity — losing it = can never update the app):
  (1) **EAS** (`eas credentials -p android`, account `@astraedus`, slug `soulsync-mood`), (2) **GitHub repo
  secrets** on `Antimatter543/mood-tracker`: `SOULSYNC_KEYSTORE_BASE64`, `SOULSYNC_KEYSTORE_PASSWORD`,
  `SOULSYNC_KEY_ALIAS`, `SOULSYNC_KEY_PASSWORD`, (3) **Bitwarden** secure note "SoulSync Android release
  keystore". Cert SHA-256 (must match EVERY release):
  `DB:32:8A:E9:F4:88:16:44:BE:0D:40:30:21:2E:2E:65:09:38:78:F3:5E:71:9D:9D:62:E2:9B:06:3C:4E:02:AB`.
  Verify an APK with `apksigner verify --print-certs <apk>` (these APKs are v2/v3-signed only, so
  `keytool -printcert -jarfile` prints NOTHING — `apksigner` is authoritative).
- **DON'T**: hand-edit `versionCode`; `--clobber` a release's asset to "update" it (cut a new patch so the
  version visibly moves); build/release outside the two lanes; EVER write the keystore into the repo tree.
- Full doc: `frontend/docs/RELEASING.md`.

### Releasing → Google Play (automated, local push)

**AUTOMATED (tag → Play, idempotent, local cron):** `frontend/scripts/publish-on-tag.sh` is the thin
orchestrator that keeps Play in sync with GitHub WITHOUT a manual step. A laptop cron runs it every 30 min
(`7,37 * * * *`, off :00/:30 where Play's track read 503s most, logs → `~/ops/runtime/soulsync-play.log`; a failed read
is "retry next tick", never "empty track": `scripts/lib/play-track.sh`) and `release.sh` calls it as its final phase
(skippable with `NO_PLAY=1`). It is safe to run on every tick: it does ONE read-only API call in steady
state and exits 0. **The cron env now exports `GPLAY_SERVICE_ACCOUNT_JSON`** (the local admin SA key) — before
2026-07-08 it lacked the interactive profile's creds, so every stage silently failed "no credentials found"
(preflight ran, then `gplay release` died on auth). Logic ladder (each step exits 0, never crashes a poller):
**(0) HOLD gate** — if a local `.play-hold` marker exists (repo root, gitignored), log `HELD …` and stop,
staging NOTHING (a deterministic pause for policy gates — see below); (1) assert app.json version/versionCode
agree; (2) **cheap idempotent guard** — if the versionCode is already on the production track, log "already on
track — nothing to do" and stop; (3) if CI hasn't built `SoulSync-<version>.aab` yet, log "AAB not built yet —
will retry" and stop; (4) otherwise delegate to `publish-to-play.sh` (`SOURCE=run`).
- **Play state:** production = **v2.10.0 (vc 21000) PUBLISHED, completed @ 100%** (2026-09-04). The
  `.play-hold` marker is GONE; the HC policy gate lives in the BUILD, as the one env knob
  `EXPO_PUBLIC_HEALTH_CONNECT` (drives `plugins/withHealthConnect.js` for the manifest AND
  `lib/healthConnectConfig.ts` for the runtime, so the two layers agree by construction).
  **Health Connect SHIPS ON PLAY from the next release (2026-09-11):** Google's "Health Apps"
  declaration is ACTIONED (App content > Actioned, last edited 2026-07-18, 4 perms; Policy status
  "No issues found"), so the Play AAB lane now builds with the knob at `'1'` and Play gets HC exactly
  like the GitHub APK. **`'0'` is now the EMERGENCY ROLLBACK value** (both envs in
  `.github/workflows/release-apk.yml`, kept in lockstep) — every CI gate in that lane DERIVES from the
  knob, so a rollback flips the assertions instead of reddening the lane.
  **METRO-CACHE TRAP (broke v2.11.2 on Play, fixed 2026-09-11):** `EXPO_PUBLIC_*` values are NOT in Metro's
  transform cache key and the cache root (`os.tmpdir()/metro-cache`) outlives `prebuild --clean`, so the AAB
  pass reused the APK's bundle. CI wipes `${TMPDIR:-/tmp}/metro-cache` between the two gradle bundle steps
  and asserts the ARTIFACT (greps each extracted bundle for `HEALTH_CONNECT_BUILD_VARIANT`'s marker) —
  **never verify a build knob by the env or a log line**. Detail: `frontend/tasks/lessons.md` 2026-09-11;
  shape pinned by `frontend/__tests__/playVariantBundleGuard.test.ts`. The **internal track** holds a
  `2.5.0 (vc 20500) draft` with the HC perms, uploaded only to surface the declaration form in the Console.
  **The cron now publishes LIVE:** its crontab line carries `PLAY_STATUS=completed PLAY_ROLLOUT=1.0`
  (flipped 2026-07-18) — so `scripts/release.sh patch|minor|major` is the ONLY human step: tag → CI builds →
  within 30 min the cron pushes it straight to Play production (Nudge-parity). Script defaults are `completed`/`1.0` too (flipped 2026-09-19 after a hand-run pushed a forgotten draft)
  Env knobs: `PLAY_STATUS` / `PLAY_ROLLOUT` / `PLAY_TRACK` / `SOULSYNC_PLAY_LOG`
  / `SOULSYNC_PLAY_HOLD_FILE` (hold marker still honored if ever re-created).
  **Store listing (2026-07-18 refresh):** canonical text = `fastlane/metadata/android/en-US/` (emoji-led copy,
  no HC mentions until it ships on Play); framed 8-slide screenshot set + feature graphic =
  `store/play-screenshots/` + `store/feature-graphic.png`, pushed via `gplay listings update` + `gplay images`.
  Script gotcha, fixed + commented in both publish scripts: `node -p` on a bare NUMBER emits ANSI color codes
  under `FORCE_COLOR` envs (agent shells) — always `String()`-wrap numeric `node -p` reads.
- **Layout note:** `publish-on-tag.sh` lives at `frontend/scripts/` but `publish-to-play.sh` lives at the
  **repo-root** `scripts/` (one level up), so the orchestrator references `$REPO_ROOT/scripts/publish-to-play.sh`.

**Manual / low-level (what publish-on-tag delegates to):** after cutting a release (tag → CI builds the AAB),
push it to Play review with ONE local command:
```bash
scripts/publish-to-play.sh                 # stage v<app.json> as a production DRAFT (no users affected) — verify
STATUS=inProgress ROLLOUT=0.2 scripts/publish-to-play.sh   # staged, halt-able rollout to 20%
STATUS=completed  ROLLOUT=1.0 scripts/publish-to-play.sh   # full rollout once confident
```
The script (ported from Nudge) resolves the version from `frontend/app.json`, downloads the CI-built signed
AAB from the latest successful `release-apk.yml` **run artifact** `SoulSync-<version>.aab` (SoulSync's CI
uploads the AAB as a run artifact, NOT a GitHub Release asset — so `SOURCE=run` is the default; the `.apk`
is the release asset, the `.aab` is not), runs `gplay preflight` (offline secret/compliance scan), then
`gplay release` to the chosen track. Notes auto-extract from a `## [x.y.z]` section of `frontend/CHANGELOG.md`
(Play caps notes at 500 chars/locale). Verify against source of truth: `gplay status --package com.raeduslabs.soulsyncapp --pretty`.

- **Already-uploaded guard (don't re-upload a versionCode):** Play rejects re-uploading an AAB whose
  versionCode already exists. The script detects when the resolved versionCode is already on the track and,
  by default, **prints a promote-or-bump message and exits 0** (never re-uploads, never crashes). To take an
  existing draft live instead, `PROMOTE=1 STATUS=… ROLLOUT=… scripts/publish-to-play.sh` promotes it via the
  edits→tracks-update→commit flow. *(As of 2026-06-27, v2.3.4 / versionCode 20304 is staged as a production
  DRAFT — a default run correctly detects it and exits without re-uploading.)*
- **The ONLY remaining manual Play gate is the one-time content-rating IARC questionnaire** (no androidpublisher
  API → done once in the Play Console). Until the Console store-setup checklist (content rating / data safety /
  pricing) is complete, the app is a "draft app" and `--status completed` is rejected — `--status draft` (the
  default) stages the release; it goes live only after those gates clear.

**Why local, not CI (open-source security):** `Antimatter543/mood-tracker` is PUBLIC, so we **never** put the
Google Play API credential in GitHub Actions — a malicious PR or compromised action could exfiltrate it. CI
only ever holds the **upload key** (`SOULSYNC_KEYSTORE_*` repo secrets); because SoulSync is enrolled in **Play
App Signing**, the upload key ≠ the real app-signing key (Google holds that), so a leaked upload key is
**rotatable in Play Console without bricking installed users**. The powerful `gplay` **admin** service-account
key stays on the laptop only (`ops/credentials/gcp/gplay-admin-sa.json`, chmod 600, gitignored, OUTSIDE this
repo). `gplay` runs LOCALLY → zero new cloud secret. (100%-hands-off upgrade path, **optional, NOT built**:
create a **dedicated least-privilege** "Release manager" Play service account — this app only, never the account
admin key — store it as a GitHub secret, and add a CI upload step. Only then is CI-side Play upload acceptable.)
Ref: `~/ops/references/play-console-cli.md`.

## Build / test / gates
```bash
cd frontend
npx tsc --noEmit                     # L0, every commit
npx jest __tests__/<name>.test.ts    # scoped tests for the files you touched, every commit
```
**Which layer a change owes, and why: `frontend/docs/TESTING.md`** (routing table L0-L6, the injected clock,
the QA seed link, the rule that a device-found bug also gets a cheaper test). **The full suite runs in CI
only** (`pr-checks.yml`), never on the laptop; `npm run check` and bare `npx jest` run it, so don't. Emulator
runs and golden recording are CI-only too. Shared test helpers: `frontend/testing/README.md`.
**Tests are systematic (Anti, 2026-06-13): every feature/fix ships WITH matching jest tests** — bugfix =>
regression test, new behavior => new tests, prefer class-level invariant tests (e.g. validate the whole icon
catalog, not one icon). The suite only grows. **Device/manual QA is BATCHED**: Expo Go for iteration, then ONE
release pass per release from the fixed checklist `frontend/docs/device-qa-checklist.md` (only what an emulator
can't do), never per individual fix and never a fresh prose walk.
**NEVER run a LOCAL native build** (`npx expo run:android`, `gradlew`, prebuild compiles). They peg the
CPU to 100%+ and lag Anti's interactive machine (he is ON this box). **Builds go to the FREE GitHub Actions
CI lane**: `v*` tag push (via `scripts/release.sh`) = production release; `gh workflow run release-apk.yml
-f ref=<branch>` = manual test build. **EAS cloud is prod/iOS-only** (portfolio policy 2026-07-03, `eas-build-guard.sh`
hook-enforced) — this app is Android-only, so in practice EAS is never needed here. This app also can't be
relied on to build locally anyway. For fast JS-only iteration use **Expo Go** (see On-device QA) — there is
no dev-client/`eas update` wiring for this app.

APK is optimized: `eas.json` preview profile = **arm-only ABIs** (via `plugins/withReleaseAbis.js`,
drops x86/x86_64 emulator libs) **+ R8 minify + resource shrink** (`expo-build-properties`) **+ R8 optimization**
(`plugins/withR8Optimization.js`: the template's proguard-android.txt carries `-dontoptimize`; Play's DEX rule needs it
on, and `release-apk.yml` asserts it from the AAB's r8.json) **+ AGP 8.12.3** (`plugins/withPatchedAgp.js`: RN's 8.12.0 has an
R8 that overflows r8.json's stats, so Play reads none; delete the plugin once RN's catalog is >= 8.12.3). ~45MB, not ~98MB.

## On-device QA (the only reliable way to verify UI on this app)
- Pixel 3 via adb-tls (`adb devices` for the current adb-tls address, the port rotates), app `com.raeduslabs.soulsyncapp`, **unlock with ~/bin/astra-pixel-unlock.sh (holds the PIN; private, never commit it)**.
- **Iteration loop = Expo Go (Anti-directed, 2026-06-12).** Expo Go 56.0.1 is installed on the Pixel and
  version-matches the project (SDK 56+). This app is vanilla CNG with NO custom native modules, so Go runs
  it faithfully (new-arch/Fabric, gesture-handler/reanimated/sortables/sqlite all bundled or pure-JS;
  `react-native-haptic-feedback` is absent in Go but fully guarded — degrades to no-haptics).
  Loop: `cd frontend && npx expo start` (Metro is a JS bundler — light, NOT a native build, doesn't violate
  the no-local-builds rule) → `npx expo start --android` auto-opens Go on the adb-connected Pixel, or
  deep-link: `adb shell am start -a android.intent.action.VIEW -d "exp://<laptop-LAN-ip>:8081"`.
  Go keeps its OWN sandboxed SQLite DB (separate from the installed release app's data — QA data stays clean).
  Dismiss the dev menu on first launch if it overlays.
- **Ship gate = CI release APK** (`gh workflow run release-apk.yml --ref <branch>`), then `adb install`.
  R8/proguard/release shape + the signed artifact are only exercised there — every batch gets ONE release-APK
  QA pass before merge, even when Go iteration looked perfect; the pass is `frontend/docs/device-qa-checklist.md`,
  briefed to `device-tester` as is. (There is no dev-client build and no
  `eas update` wiring for this app; EAS itself is quota-bound — the CI lane is the build path.)
- **NO native `<Modal>` in this app (since v1.2.3) — use in-tree overlays.** Native `<Modal>` on RN 0.76
  Fabric routes into a second native window whose touch dispatch is broken (every in-modal control dead to a
  REAL finger, not just to automation). All modal-like UI now renders through `context/OverlayHost.tsx`
  (`OverlayProvider` / `useOverlay`) via `components/OverlayModal.tsx` (dialog + `fullScreen` variants).
  `OverlayProvider` lives in `app/(tabs)/_layout.tsx` INSIDE the SQLite/Data/Settings providers (overlay
  content reads those contexts) — never move it to the root layout. **NEVER reintroduce `react-native` `Modal`.**
- **Synthetic taps (adb/Maestro) DO drive the overlays** — no second window, so `mCurrentFocus` stays
  `MainActivity`, uiautomator reads the overlay tree, and `adb input tap`/`swipe` work inside the form,
  dropdowns, and nested pickers. The old "modal interactions are real-finger-only" rule is DEAD; full-flow
  adb/Maestro QA of the entry form + dropdowns is valid. (See frontend/tasks/lessons.md top entry.)
- **Use Maestro, not blind adb taps** (`~/.maestro/bin/maestro`; flows in `frontend/.maestro/`). RN/Fabric does
  NOT expose tab-bar labels or react-navigation text to uiautomator, so:
  - Tap tabs by **testID**: `tapOn: id: tab-home` (`tab-stats` / `tab-timeline` / `tab-insights` /
    `tab-settings`, from `lib/tabTestIds.ts`). Never by point: the lint below fails it.
  - The FAB has no text — tap it by its accessibility label: `tapOn: text: "Add mood entry"`.
  - Dismiss the expo dev menu with an optional `tapOn: text: "Continue"` after `launchApp`.
  - Screen-content Text (headers, buttons like "Continue") IS matchable; tab labels are NOT. Maestro text is a
    full-match REGEX: escape `?`, `+`, `.` (`"How were you\\?"`).
  - **Flow lint** (`__tests__/maestroFlowLint.test.ts`, in the jest gate): every flow's `appId` must equal
    app.json `expo.android.package` (`com.raeduslabs.soulsyncapp`), a `point:` tap needs a
    `# e2e-lint: point-ok <reason>` line above it, and every `id:` must be a testID the app renders.
- **CI e2e smoke** (`.github/workflows/e2e.yml`): QA APK -> API 34 emulator -> `frontend/.maestro/smoke/*`
  via `frontend/scripts/e2e-smoke.sh` (~20 min). Runs on main pushes touching frontend/, on dispatch
  (`gh workflow run e2e.yml --ref <branch> -f flows=03-timeline-delete-undo`), and on PRs labelled `run-e2e`.
  New smoke flow = add the yaml AND its name to `SMOKE_FLOWS` in the script (the lint checks they agree).
  The harness is tested device-free by `frontend/scripts/test-e2e-smoke.sh` (pr-checks). Never run
  e2e-smoke.sh locally: it drives whatever adb device is attached.
  Every smoke flow starts with `runFlow: subflows/launch.yaml` + `env: SCENARIO: <scenario>`: clearState,
  the QA seed link with a frozen `now`, then a wait on `qa-seed-status`. The lint checks both and parses the
  link with the app's own parser. The cached AVD snapshot restores whatever was on screen when it was
  saved: a poisoned cache (e.g. a baked-in ANR dialog) = bump `AVD_KEY` in e2e.yml (lessons 2026-11-03).
- **CI golden screenshots** (same workflow, a step after smoke): `frontend/.maestro/goldens/*` via
  `frontend/scripts/e2e-goldens.sh` on two device configs (gesture; 3-button + tall cutout), judged by
  `frontend/scripts/golden-diff.mjs` against `frontend/e2e/goldens/<config>/<name>.png`. Budget and status-bar
  crop: `frontend/e2e/goldens/budgets.json`. A miss turns the job red; the job summary lists each image and
  the `e2e-out` artifact holds `goldens/diff/<config>/<name>.{expected,actual,delta}.png`.
  - **A golden changes legitimately** only when the PR means to change those pixels. Look at the delta first,
    then say in the PR body which image changed and why. Never raise a budget to get a run green: a screen
    that will not hold still is a source to fix, or a screen to drop from the set with the reason in the PR.
  - **Re-record, on CI only, never on the laptop:** `gh workflow run e2e.yml -R Antimatter543/mood-tracker
    --ref <branch> -f record=true`, then `gh run download <run-id> -R Antimatter543/mood-tracker -n
    goldens-recorded -D frontend/e2e/goldens`, then look at the changed PNGs (`git status`) and commit only
    the ones you meant to change. The workflow has no write permission and never pushes. A record run skips
    smoke and the verdict, and fails on a Maestro failure so a half-finished set can't be committed.
  - **New golden** = a yaml in `.maestro/goldens/` that starts with `launch.yaml` then `subflows/settle.yaml`,
    `subflows/hold.yaml` right before each `takeScreenshot`, and its name in a `GOLDEN_FLOWS_*` list in the
    script; each image should name the bug it guards. Scroll only with `subflows/slow-scroll.yaml`, never
    `scrollUntilVisible` (where it stops depends on timing), and `cropOn` an element that ends up clear of
    the FAB and any sticky bar. The lint checks all of this, and that a golden exists for every shot.
  - Harness and verdict are tested device-free in pr-checks: `scripts/test-e2e-goldens.sh`,
    `node --test scripts/test-golden-diff.mjs`.
  - **The PR gate does not run goldens.** A PR that moves pixels needs the `run-e2e` label before merge, or the
    next push to main goes red (`release.sh` gates on `pr-checks.yml` only, so a release is not blocked). A
    fork's head can't be dispatched on: push it to a temporary branch here to record.
  - **Red with goldens at 24/24 and a flow stuck in `launch.yaml`:** grep logcat in `e2e-out` for
    `GuardedPoolAllocator::deallocate` before anything else. It is a known startup crash on the x86_64 emulator
    that hits about 11% of runs; re-run the job (`frontend/tasks/lessons.md`, 2026-11-06).
- Sideload installs may hit Play Protect: `adb shell settings put global verifier_verify_adb_installs 0`,
  then `adb install -r -g <apk>`. EAS-signed release vs debug-signed dev build differ → uninstall before swapping.
- Seed test data: Settings has `__DEV__`-only "Generate 50 Sample Entries" and "Generate 300 Timeline QA
  Entries" buttons (dev build / Expo Go only). The 300 seed clusters entries by day with mixed note lengths,
  photos and stars: use it for any Timeline scroll/fling QA (`.maestro/timeline-fling.yaml`). A release APK has no
  such button: for the Pixel pass load `node scripts/make-demo-data.js --days 300` through Settings -> Restore.
  **Scripted/CI seeding = the QA deep link** (QA builds ONLY, `EXPO_PUBLIC_QA=1`, e.g. the e2e emulator
  workflow): `adb shell am start -a android.intent.action.VIEW -d 'myapp://qa/seed?scenario=week&now=2026-06-15T12:00:00Z'`
  (Maestro: `openLink`). Scenarios `empty | week | timeline300 | yearBoundary | oneBucket | weekHealth` (`weekHealth` = `week` plus stored Health Connect rows for the Timeline day health); optional `now` (strict UTC,
  `YYYY-MM-DDTHH:MM:SS(.sss)Z`) freezes the app clock (`lib/clock.ts`) and anchors the data, and survives a
  relaunch. It WIPES the DB first, and refuses (`error foreign-data`) when the DB holds entries no seed wrote.
  Wait on testID `qa-seed-status` = `QA seed: ok <scenario> (<n>)`. Settings loads once per launch, so relaunch
  after seeding for settings-sensitive screens. **Release builds do not contain it**: the module
  (`frontend/lib/qa/`) is dead-code-eliminated when the flag is unset (guard in `app/_layout.tsx`, keep its exact
  shape). Proof: `__tests__/qaSeedGuard.test.ts` (PR gate), `.github/workflows/qa-seed-guard.yml` (release vs QA
  bundle grep per PR) and the `release-apk.yml` step that greps the real APK/AAB bundles before upload.
  Build a QA APK: set `EXPO_PUBLIC_QA: '1'` in a NON-release workflow's env (only `qa-seed-guard.yml` / `e2e*.yml`
  may set it; the guard test enforces that), never in `release-apk.yml`, `eas.json`, `app.json` or a tracked `.env`.

## Hard-won gotchas (see frontend/tasks/lessons.md for detail)
- **NEVER use `react-native` `<Modal>` here (removed v1.2.3).** It opens a second native window with broken
  touch dispatch on RN 0.76 Fabric — in-modal controls are dead to a real finger. Use the in-tree overlay
  (`OverlayModal` / `useOverlay`, see On-device QA section). This replaced BOTH the old "Fabric flex-collapse
  blank modal" and "synthetic taps can't drive the modal" gotchas — the overlay has neither problem (it
  renders full-window via `StyleSheet.absoluteFill` and IS synthetically drivable).
- **No live reanimated `useAnimatedStyle` on a container that wraps a page's content.** On Fabric +
  reanimated 4, once such children re-lay-out after mount, reanimated applies the animated props
  against a stale measured frame and shoves the whole subtree off-screen: the page goes blank with
  no JS re-render, no thrown error and nothing in logcat, a tab switch does NOT fix it (the native
  views stay displaced), and only a process restart does. It has bitten twice, Statistics 2026-07-13
  and Home 2026-09-05, and the second time only because the first fix blamed `flex: 1` and left the
  scrolling branch animated. `Layout` now owns no reanimated at all (`components/PageContainer.tsx`,
  guarded by `__tests__/layoutContentNotAnimated.test.tsx`), and the FAB's press-scale is the only
  live animatedStyle left, a leaf button, no async children. Diagnosing a blank screen: ask what is
  INSIDE the missing region versus outside it (the boundary names the component), and whether a
  re-render fixes it (if not, the failure is below JS).
- **The Timeline is a `@shopify/flash-list` v2 list (since 2026-09-28), not a SectionList.** Its
  content-position maintenance is what stops a hard fling from "teleporting" the user (RN's
  VirtualizedList places unmeasured cells at `average x index`); keep it ON, and NEVER add
  `autoscrollToTopThreshold` (Android fires it on every anchor correction near the top). Insertions at the
  top are revealed by `shouldRevealInsertion` in `components/timeline/timelineRows.ts`, and the reveal is
  `scrollToIndex` issued BEFORE the rows commit (it pauses FlashList's correction); a `scrollToOffset` after
  the commit is a view command Android runs before the correction's mount, so it loses. The list must stay
  ALONE in its `listFrame` View: flash-list 2.0.2 mis-measures its offset when it is not at its parent's
  origin (upstream #2105), which anchored the correction on the first entry. Cells are RECYCLED:
  per-item local state in a cell must be `useRecyclingState(init, [id])`, never `useState`. Photo boxes and
  the list footer are fixed-height on purpose. Jest uses the probe at `__mocks__/@shopify/flash-list.tsx`
  (reach it with `require`, not `jest.requireMock`). Detail: `frontend/tasks/lessons.md` 2026-09-28 + 2026-09-28 (b).
- **Empty-database is a real code path** — a fresh install has zero entries. Date/aggregate logic must not throw
  on empty data (a heatmap `MIN(date)=NULL` once white-screened Stats). Test empty AND the empty->first-entry
  transition (a hooks-ordering bug crashed exactly there).
- **Chart x-axis**: for `year`/`alltime`, label only ~5 sparse points with the year (`"Mon 'YY"`), else they
  overlap. Heatmap month labels append the year at year boundaries.
- Theme everything via `useThemeColors()`; never hardcode colors except semantic warn/error. No emoji-as-icons
  (use `@expo/vector-icons`). 5 themes (dark/light/cherry/midnight/forest) — check at least one light theme.
- Schema/settings changes go through `databases/migrations.ts` (+ `SETTINGS_REGISTRY` for settings). The
  `entry_media` table backs photo attachments.
- **DB writes: EVERY multi-statement write goes through `withWriteTransaction` (`databases/writeTransaction.ts`),
  statements on the `txn` arg only — NEVER expo's `withExclusiveTransactionAsync`/`withTransactionAsync`
  (they ran statements on the main connection outside any transaction = fake transactions, zero atomicity).
  `foreign_keys` is per-connection (cascades only fire on the FK-ON write connection); WAL + two connections
  (read provider + singleton writer) is now real. Full contract + PRAGMA traps: `frontend/databases/CLAUDE.md`.**

## Layout
- `frontend/app/(tabs)/` — screens (index=Home, stats, timeline, insights, settings).
- `frontend/components/visualisations/` — charts + `transforms/` (pure, unit-tested) + `queries.ts` (SQL).
- `frontend/lib/notifications.ts` — local daily-reminder scheduling (pure + testable).
- `frontend/databases/` — SQLite facade, migrations, CRUD, mediaHelpers, entry-media, `writeTransaction.ts`
  (the write primitive). **Read `frontend/databases/CLAUDE.md` before touching any write path.**
- `frontend/.maestro/` — device QA flows. `frontend/tasks/lessons.md` — project lessons. `frontend/docs/` — TESTING.md, device-qa-checklist.md, RELEASING.md + exec plans.
