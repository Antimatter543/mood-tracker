# SoulSync — Project Lessons

## 2026-12-26: AGP 8.12.0's R8 overflows the r8.json stats, so Play Console read none (Play DEX requirement)

Play reads shrinking / optimization / obfuscation percentages from the bundle's `r8.json`, but ignores them
(falls back to heuristics, shows Optimization "-" and Shrinking "-") when R8 is one that can overflow them for a
large app: AGP 8.10.0-8.10.1, 8.11.0-8.11.1, 8.12.0-8.12.2 (R8 8.12.x earlier than 8.12.19). Patched: AGP 8.11.2+,
8.12.3+, 8.13.0+, 9.0.0+ (developer.android.com/google/play/vitals/code-optimization, "R8 version stats overflow").
We build with RN's `agp = "8.12.0"` (`@react-native/gradle-plugin/gradle/libs.versions.toml`); the 2.22.0 AAB's r8.json says
`"version": "8.12.14"` and its `app-metadata.properties` says `androidGradlePluginVersion=8.12.0`.

- **Fix:** `plugins/withPatchedAgp.js` writes `:8.12.3` onto the template's unversioned
  `classpath('com.android.tools.build:gradle')` at prebuild (a second request for the module, so Gradle's
  highest-version resolution takes it over RN's 8.12.0) and throws if the line is not in a shape it knows.
  8.12.3 is RN's own minor, the smallest change. Delete the plugin once RN's catalog is at 8.12.3 or higher.
- **Proof is the artifact, not the config:** `__tests__/patchedAgpPlugin.test.ts` and a local prebuild prove the
  LINE, only a CI build proves Gradle resolved it. Read `androidGradlePluginVersion=` from the built APK's
  `META-INF/com/android/build/gradle/app-metadata.properties` (AAB: `base/root/META-INF/...`): it must say 8.12.3.
- **Google's caution:** moving to a patched AGP can surface a "bad behavior" finding that the heuristics hid, if
  shrinking or optimization is under 25%. The `release-apk.yml` step "Assert R8 optimized the Play AAB" is the guard.

## 2026-12-16: R8 ran with its optimizer OFF in every release (Play DEX requirement)

Play (answer/18852573, enforced 2027-02-15) needs an app with > 10 MB of DEX to reach 25% coverage on
obfuscation, optimization AND shrinking. The 2.21.1 AAB's own R8 report (`BUNDLE-METADATA/com.android.tools/r8.json`)
said obfuscation and shrinking on, `isOptimizationsEnabled` false. Cause: the Expo SDK 56 template
(`node_modules/expo/template.tgz`, `android/app/build.gradle` line 119) wires the release buildType to
`getDefaultProguardFile("proguard-android.txt")`, and AGP's proguard-android.txt carries `-dontoptimize`. No
node_modules consumer rule has `-dontoptimize`. `enableProguardInReleaseBuilds` only turns R8 ON; it says nothing
about the optimizer, and `-dontoptimize` cannot be undone from proguard-rules.pro.

- **Fix:** `plugins/withR8Optimization.js` swaps the file for `proguard-android-optimize.txt` at prebuild and
  throws if the template stops naming a default ProGuard file it knows (silent loss = a Play rejection later).
- **Proof is the artifact, not the config:** `release-apk.yml` step "Assert R8 optimized the Play AAB" reads
  r8.json from the built AAB and goes red if optimization is off. `__tests__/r8OptimizationPlugin.test.ts`
  runs the swap on the installed SDK's real template at the PR gate.
- **Keep rules:** a `-keep` also blocks optimization of what it keeps, so everything reflection already needed
  (kept for shrinking/obfuscation) is untouched. What optimization newly reaches is un-kept code: release-APK
  device QA (lock, backup/restore, charts, export) before shipping it.

## 2026-12-04: Restore merged into the phone's data while its dialog said it replaced it

`applyBackupData` upserted entries by the backup's ids (`INSERT OR REPLACE`), matched groups and activities by
name, and left every other row alone. So restoring a 120-entry backup over 300 entries left 300, and an entry
logged on a new phone was silently overwritten by an unrelated backup entry with the same id. The mock-DB
tests could not see it: they asserted the SQL that ran, and one even pinned "never delete" as the contract.

- **Restore now replaces** (`replaceWithBackup`): delete entry_activities, entry_media, entries (binned too),
  activities and activity_groups, then insert the backup's rows WITH their ids, all in one
  `withWriteTransaction`. Settings: backup keys win, absent keys are kept. health_metrics is kept. Photo files
  only the old rows used are unlinked after COMMIT, and only under MEDIA_DIR. The Daylio path
  (`appendEntries`, `appendBackup`) still adds and never deletes.
- **Prove a data operation's outcome on the real engine, not its SQL on a mock.** The proof is
  `__tests__/backupRestoreReplace.integration.test.ts`: it snapshots every table, asserts the whole state
  equals the backup, and that a failure part-way leaves the old snapshot exactly.
- **Once a step deletes, every later insert must be strict.** Inside the replace, a failing insert throws so
  the rollback restores the old data; the old per-row try/catch would have committed a half-restored database.

## 2026-11-06: What made golden screenshots differ between two CI recordings of one build

Measured by diffing record runs per image with `scripts/golden-diff.mjs --no-fail`. The first pair differed on 5
of 24 images, by up to 4,158 px. With the fixes below, recordings differ by at most 15 px in any image.

- **A scroll bar mid-fade (tab-timeline, about 4,000 px).** Android awakens a list's scroll bar on layout and
  fades it about 1.5 s later, and that fade does not follow the animator scale. `waitForAnimationToEnd` calls
  the screen static long before it ends, because the bar is too few pixels to count. Every shot now goes through
  `.maestro/goldens/subflows/hold.yaml`, which also waits 2 s. Maestro has no sleep: an `extendedWaitUntil` on
  text that is never on screen, `optional: true`, is one.
- **A `cropOn` over an element that doesn't fit cleanly (Time of Day, 1296 px tall, then 1197).** The crop is the
  element's visible bounds, so where the scroll stops changes its size, and the FAB and sticky period bar land
  on it at a position that also depends on the scroll. Crop an element that ends up clear of both. Here that is
  the sentence the original bug was in.
- **`scrollUntilVisible` stops somewhere different now and then (Stats, 1 run in 6).** Its swipes fling,
  and `centerElement` gives up after a few tries with the element wherever it landed. Two recordings agreed and
  several gate runs passed before a run left the sticky period bar over both Stats crops, 99.99% of one image. A
  pair of recordings can't rule out a flake that rare, so run the gate several times in parallel before trusting
  it. Golden flows now scroll only with `subflows/slow-scroll.yaml`, a swipe that ends below Android's fling
  velocity (about 137 px/s here) and so stops where the finger stops. It runs in the page gutter, because the
  mood chart's scrub gesture takes a drag that starts on it.
- **The status bar is not 66 px on the tall cutout overlay.** It is 132 px, because the inset follows the
  cutout. `e2e-goldens.sh` reads the height from the device and fails if `budgets.json` disagrees, since a stale
  crop either hides app pixels or compares system ones.
- **What is left: the 64 px Home mood numeral.** Its edges vary by at most 4/255 between runs: 784 px in one
  comparison, 1 px in another, no animation involved. We count any change at `threshold: 0`, so the 0.1% image
  budget (about 2,200 px) is what absorbs this. No other text has done it so far. Don't chase it; if an image
  goes over budget on nothing but numeral edges, that is new information, so look at it before re-recording.
- **Goldens did not add a crash, but they make an old one show more often.** Two gate runs (42232718991,
  42232738068) went red with goldens at 24/24 and a smoke flow stuck in `launch.yaml`. Both were the GWP-ASan SIGSEGV
  from the 2026-11-04 entry below. An A/B soak of cold launches (run 42371774673) measured the rate: 11 of 1,375 with
  this branch, 11 of 1,573 on main. Of the 16 failure logs the soak kept, 15 have the stack; the other is a process
  that failed to attach seconds after boot. The rate did not move, the exposure did: e2e now launches 16 times a run
  instead of 5, so about 11% of runs hit it instead of about 4%. Six green runs on main (about 30 launches) could
  not show it, which is why it first looked like it belonged to this branch.

## 2026-11-04: "Cannot use shared object that was already released" on a LIVE statement (expo-modules-core race)

- **Symptom.** `NativeDatabase.prepareAsync` rejects: `The 2nd argument cannot be cast to type
  expo.modules.sqlite.NativeStatement (received Integer)` -> `Cannot use shared object that was already
  released`. Out of `SQLiteProvider` it is a FATAL JavascriptException; through `resetDatabase` it is
  QA seed `reset-failed`. About 2 in 20 launches on the CI emulator.
- **Root cause: a data race inside expo-modules-core, not our handle lifetime.** `SharedObjectRegistry.pairs`
  is a plain `LinkedHashMap`. `add()` writes under `synchronized(this)` on the JS thread, but `toNativeObject`
  (and `ensureWasNotRelease`) reads it WITHOUT the lock while `runOnQueue` converts arguments on
  `Dispatchers.IO`. During a `HashMap.resize()` the new empty table is published before entries move, so an
  unlocked lookup of a live object misses and the miss is reported as "released". Upstream:
  https://github.com/expo/expo/issues/50855 and the fix https://github.com/expo/expo/pull/50939 (open when
  written). Applies to expo-modules-core 56.0.16 (ours), identical through the latest SDK 56 release 56.0.27;
  a comment on #50855 reports it still on 57.0.22. **So a version bump does not fix it.**
- **Not the look-alike.** https://github.com/expo/expo/issues/49799 (fixed by PR #50513) is the JS object being
  GC'd during an async call. In `prepareAsync` the statement is read again after the await, so it stays
  reachable. We also never close a connection and make a fresh statement per call.
- **Why fresh install and reset.** Only a version-0 run hits it: migration 1's sequential seed fills the
  registry, then migration 2's `Promise.all` fires one overlapping `runAsync` per activity, each one an `add()`
  on the JS thread racing a conversion on IO, right across a resize threshold (12/24/48/96). That burst was
  ours and is gone, but other reads overlap at startup, so the map race itself had to be fixed.
- **The canonical fix we carry.** PR #50939's two locked reads, as `patches/expo-modules-core+56.0.16.patch`
  applied by `postinstall: patch-package --error-on-fail`. expo-modules-core Android compiles from source in
  CI (`:expo-modules-core:compileReleaseKotlin` in the build log), so the patch takes effect. CI's Gradle build
  cache keys on source, so it cannot serve the unpatched class. `__tests__/expoModulesCorePatch.test.ts` pins
  the compiled Kotlin and fails on a version bump: **then re-check #50939 and delete the patch if it shipped.**
- **A second bug the race exposed.** `seedActivitiesV1` is frozen and returns `{success:false}` instead of
  throwing, and migration 1 ignored it. A statement failing during the seed COMMITTED an install with a partial
  activity list, stamped as migrated, never repaired. Migration 1 now throws on it.
- **No retry, on purpose.** A retry would hide the signal we need if the race ever returns, and the failure is
  already safe: all pending migrations and their `PRAGMA user_version` stamps (transactional in SQLite) run in
  ONE transaction, so a failure rolls back to the previous version with no data touched and the next launch
  starts over. `__tests__/migrationAtomicity.integration.test.ts` proves it by failing every statement in turn
  on real SQLite, fresh and from older versions. A cold-start failure stays a crash, never an empty database.
- **Known and left alone:** migration 2 drops `activities` with foreign keys ON, and the cascade clears
  `entry_activities` for a v1 user. V1 predates every tagged release (first tag v1.2.0), so nobody is on it.
- **The same race has a second message.** `Cannot convert provided JavaScriptObject to the SharedObject, because
  it doesn't contain valid id` is the other unlocked read (`toNativeObjectOrNull`) missing, and it hits
  `NativeDatabase` as well as `NativeStatement` (`The 1st argument cannot be cast...`). Search for both strings.
- **Measuring it.** Cold-launch soak on the CI emulator (`pm clear`, then the `empty` QA seed deep link, which runs
  all migrations twice): the unfixed build failed 25 of 605 launches (18 with the exact signature), the fixed
  build 0 of 1347. e2e alone had too little power: at 1 red in 3, three green runs still pass 30% of the time.
- **A different crash, not fixed here: SIGSEGV in GWP-ASan's stack walk.** About 0.5% of launches on the x86_64 emulator,
  fixed and unfixed alike, die under 300 ms after the first `JSI interop was installed`: `android_unsafe_frame_pointer_chase`
  <- `gwp_asan::GuardedPoolAllocator::deallocate` <- `libhermesvm.so`. It looks like a flow that times out on the
  home screen, with no JS error, so search logcat for `Fatal signal 11`. Android 14+ turns on recoverable GWP-ASan
  for about 1% of launches of an app with no `gwpAsanMode` (https://developer.android.com/ndk/guides/gwp-asan), and
  that walker gives no guarantees on frames built without frame pointers. Likely x86_64 only, because Android's
  arm64 ABI keeps frame pointers. That is reasoning, not a measurement. Not seen on arm64, and Play vitals show 0
  crashes. If it ever shows on arm64, the switch is `android:gwpAsanMode="never"`.

## 2026-11-04: Encrypted backup tests: what a test of old files has to be

- **A compatibility fixture comes from the released code.** `__fixtures__/encryptedBackupV1.ts` is rebuilt
  from the format's description, which proves the spec, not what users hold. `encryptedBackupV2_16_0.ts`
  came from `git archive v2.16.0` running that tree's own export (a stored key too). Next format change:
  add one per released writer the same way, and never edit an old one.
- **A test prompt must give up.** Restore re-asks until `requestPassword` returns null, so
  `async () => 'the password'` turns broken crypto into an endless loop: a hung run, not a failed test.
  Use `mockResolvedValueOnce(pw).mockResolvedValue(null)`. Found only by breaking the AAD on purpose.
- **Pin limits with one thing wrong at a time.** `{ parallelism: 9 }` at 64 KiB passed for the wrong reason
  (the 8 KiB per lane rule refused it), and raising the lane limit went unnoticed. Break each limit once
  and watch its test fail. These tests use literal numbers: the worst a crafted file can make a phone do.
- **A long native derive holds up other native calls.** Expo `AsyncFunction`s share one background thread
  (`modulesQueue`): off the JS and UI threads, but other module calls wait behind a derive. Argon2 has no
  cancel. Above Compatibility, the warning before deriving is what protects the user.

## 2026-11-03: CI e2e: an ANR dialog saved INTO the cached AVD snapshot failed every flow

- **Symptom.** The first two e2e.yml runs failed 5/5 smoke flows on timeouts. The screenshots showed
  "Pixel Launcher isn't responding" over the app on every flow, in both runs.
- **Root cause.** The snapshot-creation step (cache miss) booted the AVD, ran `echo`, and saved the
  emulator state, with the launcher's first-boot ANR dialog on screen. Every later restore brings that
  dialog back. It is a system window that does NOT hold `mCurrentFocus`, and its ANR happened before
  the restore, so no `ANR in` line appears in this run's logcat. A focus-based dialog check saw nothing.
- **Fix.** (1) The snapshot step runs `e2e-smoke.sh --snapshot`: settle 60 s, then close any
  `Application Not Responding|Error` window before the state is saved. (2) The smoke run sets
  `hide_error_dialogs 1` and checks ALL windows (`dumpsys window windows`) before install and before
  each flow, tapping `android:id/aerr_close` from a uiautomator dump (broadcast fallback). It counts
  them as `SYSTEM_DIALOGS`. (3) `AVD_KEY` v1 -> v2 discarded the poisoned cache.
- **Also: `adb root` restarts adbd and kills any `adb logcat` started before it.** Run 1's logcat.txt
  was empty for that reason. Root first, `wait-for-device`, then start logcat (the self-test pins the order).
- **Flow selectors, two more traps from the same runs.** (a) A text selector also matches
  accessibility labels: `assertNotVisible: "Recently deleted"` failed after the panel closed because
  the Timeline's bin BUTTON is labelled exactly that when the bin is empty. Identify an overlay by a
  testID it alone renders (`bin-close`). (b) Notes is below the fold on the details step: use
  `scrollUntilVisible` before tapping anything low in the entry form.
- **OPEN BUG the smoke found (2026-11-03, expo-sqlite 56.0.5):** a cold start of a fresh install
  can CRASH. `initializeDatabase` -> `runMigrations` fails with "NativeDatabase.prepareAsync rejected
  ... Cannot use shared object that was already released", and the error escapes through
  `SQLiteProvider` as a FATAL JavascriptException (CI run 41662479999, flow 01). The same error hits
  `resetDatabase` (the QA seed's `reset-failed`, run 41659037408). It happened about 2 times in 20
  launches on the CI emulator. It is not yet root-caused, and it is not lane F's to fix.
- **Rule.** A cached emulator snapshot is a fixture: assert its screen is clean before saving it, and
  key the cache so a bad one can be thrown away with a one-line bump.

## 2026-11-03: The QA seed deep link (lib/qa): how a build flag really removes code

- **What actually removes the module from a release bundle.** babel-preset-expo's `inline-env-vars`
  plugin (prod caller, `isDev: false`) replaces `process.env.EXPO_PUBLIC_X` with its build-time value
  (`undefined` when unset). Then `@expo/metro-config`'s transform worker runs Metro's constant-folding
  pass BEFORE `collect-dependencies`, so `if (undefined === '1') { require(...) }` is deleted before
  anyone records the `require`. Hiding the UI is not enough; the `require` must be inside the folded
  block. The pipeline is reproduced in-process by `__tests__/qaSeedGuard.test.ts` (`productionDependencies`).
- **Which guard shapes fold (measured, not assumed):** dot access `process.env.EXPO_PUBLIC_QA`,
  string-literal bracket access, AND `const { EXPO_PUBLIC_QA } = process.env` all inline. Aliasing
  the object (`const env = process.env; env.EXPO_PUBLIC_QA`), a computed key (`process.env[k]`) and a
  helper function do NOT, and would ship the module. The guard test pins the exact `if` shape and
  runs those three as counterfactuals (each keeps the dependency with the flag unset).
- **EXPO_PUBLIC values are not in Metro's cache key** (the 2026-09-11 trap again): the bundle-grep
  workflow wipes `$TMPDIR/metro-*` and `node_modules/.cache` before EACH of its two passes.
- **Grep two strings, with a positive control.** CI greps the release bundle for the marker AND
  `qa/seed` (0 hits) and the QA bundle for both (>=1). A grep that "passes" on a QA bundle proves the
  strings were minified away and the absent check means nothing. The parser uses `startsWith`
  (not a regex) so `qa/seed` stays a literal.
- **Cold start from a deep link lands on `+not-found`**, so `(tabs)/_layout.tsx` (SQLiteProvider ->
  `initializeDatabase`) never mounts. The host navigates home first and the seed awaits
  `whenDatabaseInitialized()` (databases/readiness.ts) instead of polling or opening the write
  connection before WAL + migrations.
- **A frozen clock is in-memory.** The seed persists its `now` (`qa_frozen_now`) and the host
  re-applies it on every launch, else a relaunch reverts "today" while the data stays anchored.
- **A seed must not wipe a person's data:** it refuses when entries exist (bin included: a reset
  destroys those too) without the `qa_seeded` marker.
- **The shared planner skips ~20% of days**, so "N entries in the last week" needs a window filter,
  not a lucky seed (`withinDays` in lib/qa/scenarios.ts, fail-loud when they don't fit).

## 2026-11-03: The app clock (lib/clock.ts) and the future-clock CI leg

- **Every "what time is it" in app code is `now()` from `@/lib/clock`.** Pure transforms take
  `now` / `today` as a REQUIRED parameter: a hidden `today = localDateString(new Date())` default
  lets a test omit it and race the real day. `__tests__/clockInjection.test.ts` fails on any
  zero-arg `new Date()` / `Date.now()` in app source (allowlist: the clock itself and the media
  filename stamp).
- **`Date.now()` stays where it is an ID, not a time.** `buildMediaFilename` stamps filenames with
  it; routing it through a FROZEN QA clock would give every photo the same name.
- **A name clash with `now`** (`const now = now()` is a TDZ error; tsc catches it): rename the local
  (`at`, `today`) or import `{ now as clockNow }` where `now` is already an API name (healthSync's
  `options.now`, `markPasswordConfirmed(now)`).
- **Tests freeze, never bracket.** `freezeNow()` returns the instant; assert equality with it. A
  `before <= t <= after` bracket passes but races midnight for anything day-keyed.
- **The future-clock leg (`.github/workflows/future-clock.yml`)** runs the suite under libfaketime
  at +1y/+3y. Without `FAKETIME_DONT_FAKE_MONOTONIC=1` timers and `performance.now()` jump. A leg
  that never reached the jest workers passes vacuously, so `__tests__/futureClock.test.ts` checks
  the worker's clock against a floor computed from the REAL clock. Local repro without sudo:
  `apt-get download libfaketime && dpkg-deb -x libfaketime_*.deb x`, then
  `LD_PRELOAD=$PWD/x/usr/lib/x86_64-linux-gnu/faketime/libfaketime.so.1 FAKETIME=+365d FAKETIME_DONT_FAKE_MONOTONIC=1 npx jest <file>`.

## 2026-11-03: Shared test helpers (frontend/testing): three traps found while building them

- **A global reanimated stub flips gesture-handler onto its worklet path.** gesture-handler decides
  "reanimated is installed" by `require('react-native-reanimated')` + `useSharedValue`. The real
  package never loads in jest, so gesture-handler always ran its plain-JS path. A stub with
  `useSharedValue` passes the probe, and every GestureDetector then throws
  `Reanimated.useEvent is not a function`. `jest.setup.ts` mocks gesture-handler's `reanimatedWrapper`
  to `{ Reanimated: undefined }`. `testingHelpers.test.tsx` pins it.
- **A node_modules stack trace that says `src/` can be lying.** gesture-handler ships source maps.
  jest loads its `main` (`lib/commonjs/...`), but the trace prints the mapped `src/...` path. A
  `jest.mock` of the src path mocks a file nobody loads. Before mocking a package-internal module,
  `node -e "console.log(require.resolve('<pkg>'))"` shows which build jest really loads.
- **seedData holds v1 seed names; a fresh install shows the migrated ones.** Migration 6 renames
  "Event" to "Social event". `SHIPPED_SEED_RENAMES` in `testing/builders.ts` maps them, and a test
  compares `seedActivity(i)` with every row of a freshly migrated DB. A new rename migration fails
  that test until the map lists it.

## 2026-11-02: Encrypted backups: expo-crypto output traps, and "unreadable" is not "off"

- **expo-crypto AES-GCM natively ignores `ciphertext({ encoding })`** (Android reads the option under
  another name) and `AESSealedData.fromCombined(string)` is broken on Android. Write the IV with
  `sealed.iv('base64')` + `combined('base64')` (assert `combined` starts with the IV), read with
  `fromParts(iv, ctWithTag, 16)`. The jest mock is node:crypto, so it can't catch this: the frozen
  fixture in `__fixtures__/encryptedBackupV1.ts` (rebuilt from the spec with node:crypto, required
  byte-identical) is the guard. Never edit that literal; bump the envelope `version` instead.
- **A stored key that can't be read must never look like "encryption off".** That would write a PLAIN
  backup for someone who turned encryption on. `readBackupKeyState()` returns `off | on | unreadable`
  and never throws; export stops on unreadable and asks for the password again.
- **RNTL v14 `fireEvent` awaits the handler's returned promise.** A press whose handler waits on a
  dialog it opened hangs the test until timeout. Buttons that start such a flow use
  `onPress={() => { void handler(); }}`.
- **`jest.resetAllMocks()` does not remove a `jest.spyOn`.** The spy stays attached and answers
  `undefined` in every later test. Suites that spy call `jest.restoreAllMocks()` first.

## 2026-09-28 (b): A new entry "with no height" was drawn one row ABOVE the viewport, and our reveal lost a native ordering race

Device QA of the first FlashList build (Expo Go AND the release APK): add an entry via the FAB near
the top, or Undo a delete, and the day header counts it but no card appears; uiautomator gave the
card `[221,579][358,578]`. A bin restore worked; a tab switch did not fix it; a cold start did.

**`top > bottom` in a uiautomator dump is a node CLIPPED TO NOTHING, not a collapsed one.** 579 was
the list's top edge: the card was fully laid out above the viewport, under the pinned day header.
One swipe down showed it. Read a negative-height bound as "where is it clipped?", then look.

**Root cause, instrumented on the Pixel (console.log in FlashList's dist) and read out of the
sources, two faults stacked:**
1. **FlashList 2.0.2 anchored at the wrong row.** It computes `firstItemOffset` as (first child's y
   relative to the list) minus (the list's y from `measureLayout(view, view)`), and on Fabric the
   latter is the list's origin in its PARENT. The search bar shares that parent, so the offset was
   -102.9dp and every visible-index FlashList computed was ~103dp too deep: at scroll offset 0 its
   content-position anchor was the first ENTRY, not the day header, so any entry inserted at the top
   of today was "above the anchor" and got corrected away. (It also pins day headers early.)
   Upstream #2105, fixed in 2.2.3; Expo 56 pins 2.0.2. Fix: the list sits ALONE in its own
   `listFrame` View, at y=0, the geometry 2.0.2's arithmetic assumes. Logged after: offset 4 (the
   content padding), anchor = the day header, the FAB add and Undo show in place with no scroll.
2. **The reveal lost to the correction by construction, not by luck.** The reveal was
   `scrollToOffset(0)` in a rAF after the rows committed. That is a native VIEW COMMAND; FlashList's
   correction reaches native as a MOUNT (it moves its ScrollAnchor view and RN's
   `MaintainVisibleScrollPositionHelper` follows it in `didMountItems`), and Fabric's
   `MountItemDispatcher.dispatchMountItems` runs every queued view command BEFORE the batch's mount
   items ("As an optimization, execute all ViewCommands first"). So: scroll to 0 (a no-op, already
   there), then +92px. The log showed exactly `mvcp diff 92`, then `scrollToOffset 0`, and no scroll
   event at all (FlashList also drops scroll events for 100ms after a data-changed correction, so our
   offset ref never learnt it moved). The bin restore happened to split into two batches.
   Fix: the reveal (and the filter reset, same race when the anchored entry survives the filter) is
   `scrollToIndex({ index: 0, viewOffset: -getFirstItemOffset() })`, called in the committing run
   BEFORE `setEntries`. `scrollToIndex` pauses FlashList's offset correction until it lands, so the
   inserting commit is never corrected. Device log after: `jumpToTop`, `scrollToOffset 0`,
   `mvcp diff 92 paused:true`, `scroll 0`, new card at real bounds.

**General traps:**
- A programmatic scroll that must win against content-position maintenance cannot be sequenced by
  frames. Either stop the correction (FlashList: `scrollToIndex` pauses it) or move the scroll into
  the same channel. Never "one more requestAnimationFrame".
- `measureLayout(view, view)` is not (0,0) on Fabric. Any library that measures itself that way is
  wrong whenever it is not at its parent's origin; give it its own parent.
- `autoscrollToTopThreshold` would have "worked" here (the native helper applies it after the
  correction) and is still banned: it fires on every correction near the top, not just insertions.

**Tests.** `timelineRealFlashList.test.tsx` runs the REAL recycler and observes FlashList's
correction directly (its ScrollAnchor's `top` = 1_000_000 + every correction applied): an insertion
above the anchor near the top must not move it (fails on the old code: 1000000 -> 1000100 / 1000200;
also fails if the scrollToIndex is deferred a frame past the commit). The probe tests pin
`scrollToIndex` being issued while the list still held the pre-insert rows, and the list being the
frame's only child. Jest has no Fabric, so the native ordering and the frame's geometry are pinned
structurally and were verified on the Pixel.

## 2026-09-28: A fling that outruns rendering leaves cells unmeasured, and VirtualizedList places them at `average × index`

"When I scroll down hard/fast enough it's still glitchy, and if I do it fast enough it'll teleport
me back up to the most recent date or a more recent date." The 2026-09-13 fix removed the
DEPTH-dependent half of this report (a refresh that truncated the list). This is the other half, and
it is FLING-dependent: slow scrolling never shows it.

**Root cause, read out of RN 0.85's own source, not guessed.** A hard fling moves VirtualizedList's
render window past cells that never mount, so they are never measured. For an unmeasured cell at an
index BELOW the highest measured one, `ListMetricsAggregator.getCellMetricsApprox` returns
`offset = averageCellLength * index` — a flat estimate that ignores every real measured offset before
it. Spacers and window-boundary cells are then placed from those estimates, so whenever the window
later moves across the unmeasured stretch, the content above the viewport changes height by the
accumulated error, and everything under the user's finger shifts. Two things made it worse here:
(1) sticky section headers — VirtualizedList renders the active section's header at its own index on
every window update, so a boundary lands in the unmeasured region constantly; (2) the error is a
fraction of the offset, so it GROWS WITH DEPTH — deep in the list it is thousands of px, i.e. "a
more recent date". Nothing compensated, because `maintainVisibleContentPosition` had been removed on
2026-09-03 (it hid new entries at the top). The tail spacer is also clamped to the highest MEASURED
cell without `getItemLayout` (source comment: "to prevent the user for hyperscrolling into un-measured
area because otherwise content will likely jump around"), which is the stutter half of "glitchy".

**Fix: remove the mechanism, don't tune it.** The Timeline is now `@shopify/flash-list` v2:
- its layout table is CONTIGUOUS (each row's y = previous y + height, estimated or measured — never
  `average × index`), rendered cells are measured synchronously before paint on the new architecture,
  and `maintainVisibleContentPosition` (on by default in v2) corrects for any size change above the
  first visible row, anchored to that row's KEY;
- photo boxes are FIXED size (expo-image + `recyclingKey`), so an image load never changes a row;
- the footer is a constant 64px (a spinner that mounts/unmounts changed content height twice per page,
  and content that shrinks at the end makes Android clamp the offset);
- pages are 50 rows (was 20) and the prefetch starts 2 screens from the end (was 0.5), so a fling is
  still over loaded rows when the next page lands.

**The trap that nearly shipped with it: content-position maintenance HIDES insertions at the top.**
It is the 2026-09-03 bug in a new list — the anchor holds still, so a new entry lands above the
viewport. FlashList v2 offers `autoscrollToTopThreshold`, and it is the wrong tool: Android's
`MaintainVisibleScrollPositionHelper` scrolls to the top on EVERY anchor correction while the offset is
under the threshold, including a plain re-measure of a row above the viewport — a new "teleport to the
top" for anyone near it. Instead the refresh path decides with the pure `shouldRevealInsertion` (an
entry that is NEW and sits above an already-loaded one — an insertion, not an append — landed above
the first visible row, and the user is within one viewport of the top) and scrolls to 0 once the rows
have committed. A deep user keeps their place; the new back-to-top pill is one tap away.

**Traps found while doing it, each general:**
1. **A decision taken by a run that can be superseded must live in a ref the COMMITTING run consumes.**
   A filter change fires both `useDataRefresh` vectors in one commit; the first run saw
   `filterChanged === true` and was dropped by the latch, the second saw `false`, and the "start the
   new list at the top" decision vanished. Same shape as the 2026-09-13 `loadedCountRef` note.
2. **Recycled cells leak local state.** FlashList re-renders the SAME component instance with another
   entry's props, so `useState` in a cell (the photo viewer's open flag, a thumbnail's `failed`, the
   card's delete strip) carries over to whatever entry recycles into it. Use `useRecyclingState(init,
   [id])`. Test it by `rerender`ing the same element with a different entry — that IS recycling.
3. **A refresh that re-reads SQL hands back new objects for every row**, which defeats `React.memo` on
   every mounted card after every write anywhere in the app. `reuseUnchanged` carries unchanged
   entries over by reference.
4. **`jest.requireMock('pkg')` returns a SEPARATE instance of a root-`__mocks__` module.** Scripting its
   `jest.fn`s silently never reaches the copy the component imported. Use a plain `require('pkg')`.
5. **Nested buttons inside a `Pressable` are invisible to TalkBack** (a Pressable is an accessibility
   container). The card body is the edit button; star / more actions / photos are SIBLINGS of it.
6. **The contrast invariant over every theme found a pre-existing app-wide failure**: forest's
   `textSecondary` was 3.98:1 on its page (AA is 4.5). Measure all five themes from the real tokens
   (`timelineContrast.test.ts`), never one by eye.

**Testing it.** A virtualized list gets no layout under jest, so `__mocks__/@shopify/flash-list.tsx` is
a PROBE: every prop lands on the `timeline-list` host, every row renders unvirtualized, and its ref
exposes `jest.fn`s (`getFirstVisibleIndex`, `scrollToOffset`) so a test scripts the viewport and
asserts the scroll. The row model is pure and unit-tested (`timelineRows.test.ts`). Counterfactuals run
before trusting the suite — each of these mutations reddens at least one test: recycling state back to
`useState` (card, photos), no `reuseUnchanged`, no insertion reveal, reveal ignoring depth, the
toggling footer, 20-row pages, no append dedupe, one-page refresh (the 2026-09-13 bug), the lost
filter reset. The fling itself is device-only: seed with Settings → "Generate 300 Timeline QA Entries"
(`__DEV__`) and fling hard, repeatedly, at depth.

## 2026-09-26: A retrofitted display policy's `system` must reproduce THAT site's old bytes

v2.14.0 added the `date_format` setting (`lib/dateFormat.ts`) and routed "every" date display
through it. One was missed for two releases: the Statistics period header
(`transforms/periodWindow.ts#formatDayRangeLabel`), so a user who set DD/MM/YYYY got day-first
everywhere in the app and month-first on the caption over the whole Stats screen. Three general
traps, in the order they bite.

1. **The sweep for an app-wide display policy must find sites by what they PRODUCE, not by what
   they call.** The v2.14.0 migration converted the `toLocaleDateString` call sites and the one
   hardcoded `M/D` axis — which is exactly the grep you reach for. `formatDayRangeLabel` matched
   neither: it had its own private `MONTH_NAMES` array and built the string by hand, so it was
   invisible to the search that defined the work. When you introduce a policy, enumerate the
   SURFACES that show the thing (here: every screen that renders a date or a range) and check each
   one off, because the sites that already rolled their own are precisely the ones the obvious grep
   cannot see.
2. **`system` means "the bytes THIS call site used to emit", which is not the same thing at every
   call site.** Everywhere else, pre-setting behaviour was `toLocaleDateString`, so `system` =
   device locale. This function's pre-setting behaviour was hardcoded English month-first and never
   touched `Intl` — so byte-identity here means month-first, and `system` and `mdy` produce
   identical output in this one function. That asymmetry looks like an inconsistency and it is
   load-bearing: "fixing" it by routing `system` through `toLocaleDateString` would silently change
   the header for every existing user, which is the exact regression the default exists to prevent.
   The whole legacy assertion set in `periodWindow.test.ts` / `customRangeWindow.test.ts` now runs
   under `pref: 'system'` and IS that pin — don't relax it.
3. **A pure-transform test cannot tell a threaded parameter from a defaulted one.** Giving the
   transform a `pref` parameter and unit-testing all four prefs proves nothing about whether the
   user's actual setting reaches it — a provider that passed `DEFAULT_DATE_FORMAT` would be green on
   every one of them and change nothing on screen. `__tests__/periodHeaderDateFormat.test.tsx`
   renders the real `TimeframeProvider` over a mocked `SettingsContext` and asserts the header text
   per pref (plus that it RE-RENDERS when the setting changes, i.e. the pref is in the memo deps).
   Counterfactual, run before trusting it: hardcoding the pref back in the provider reddens 8 of
   those 13 and zero of the three pure suites.

Shape chosen, for anyone touching the label again: the shared month is printed once on the side the
ordering puts it (`Aug 23 – 29` vs `23 – 29 Aug`); a shared year trails the whole label and only
when it isn't the current one, spelled the way `formatDate(end, pref, 'medium')` spells that end
date; and `ymd` never abbreviates one end against the other, because a truncated ISO date stops
being sortable, which is the only reason to pick ISO. Full table in the function's doc comment.

**Running guardrail 1 properly found FOUR more, still OPEN** (the period header was only the one that
got reported). Each shows a hardcoded English month under every pref, so a `ymd` user — who sees no
month name from `formatDate` at any style — gets one anyway:
`MonthOverMonthCard.tsx:19` (Stats, "January (this month)"), `transforms/heatmap.ts:141` (Stats,
`toLocaleDateString('en-US')` column labels), `transforms/weeklyMood.ts:59` `monthYearLabel` (Stats
year/alltime x-axis — note the REST of that same file already takes `pref`, so it is a half-migrated
file, the easiest kind to miss), and `MoodMetricOverlayCard.tsx:60` (Insights, a private `MONTHS`
array that hardcodes day-FIRST "1 Jul", so it is the `mdy` user who sees the wrong order there).
Weekday-only labels (`weeklyMood.ts:95,116`, `chartUtils.ts:46`) are a lesser variant: they follow
the device locale even under an explicit pref, contra `dateFormat.ts`'s "explicit prefs are
locale-independent" contract. The fix for each is the same four lines — `useDateFormat()` in the
component, `formatDate(day, pref, …)` in place of the private array — and none is forced by `tsc`,
which is exactly why they survived two releases.

## 2026-09-13: A paginated list must never render FEWER rows than it did a moment ago

"When in timeline if i scroll too fast or too far down it like glitches me all the way up and tbh im
not sure i can even scroll down past a certain point." Reproduced on device on 2.11.1 and, crucially,
**depth-dependent rather than fling-dependent** — the slow-scroll pass jumped to the top too, on swipe
~25. That one observation kills the tempting "it is a fling-velocity race" reading and points at the
amount of loaded content instead. Three defects were stacked in `DBViewer`; each is a general trap,
not a Timeline quirk.

1. **A refresh that reads ONE page over a list that has loaded five is a silent truncation.**
   `loadInitialData` always read `ITEMS_PER_PAGE` rows and reset `page` to 0, and `useDataRefresh`
   fires the loader on every focus gain AND every `bumpDataVersion()` — so any write anywhere in the
   app (a star tap, a delete, an edit, a restore, or just leaving the tab and coming back) replaced
   100+ rendered rows with 20. RN's JS layer never repositions the scroll itself (verified in
   `VirtualizedList` source: its only self-initiated scroll is the one-shot `initialScrollIndex`), so
   what the user sees is **Android clamping the offset into content that just got shorter** — the
   "glitch to the top" — and then having to re-earn every page through `onEndReached`, which is the
   "can't get past a certain point". **The refresh contract for any paginated list: re-read the WHOLE
   loaded window (`offset 0, limit = rows on screen`), and reset the depth ONLY on an explicit user
   action that invalidates the rows (here: a filter change).** Scroll depth is state the user owns.
   Corollary trap: a filter change fires BOTH `useDataRefresh` vectors in the same commit with no
   render between them, so the "collapse the depth" branch must void the depth BOOKKEEPING too, or the
   second run reads the old depth off the ref and quietly restores it.
2. **Never keep a page counter next to a list the UI also splices.** Deleting an entry removed a row
   from `sections` but left `page` alone, so the next page's `OFFSET = page * 20` started one row too
   far in and an entry was skipped permanently. The fix is not "remember to decrement" — it is to
   **derive the offset from the rows actually loaded** (`sections.reduce(...)`), which makes the desync
   unrepresentable. Same shape as the general "two sources for one number" class.
3. **A list with no `getItemLayout` and no memoized cell is not virtualized.** RN's default
   `windowSize` is **21 viewports** — for a few hundred entry cards that exceeds the whole content, so
   nothing is ever unmounted and every mounted card takes part in every render pass. Each page append
   fires THREE parent renders (spinner on, sections in, spinner off), so one `onEndReached` rebuilt the
   native view tree for every loaded card while the user's finger was still on it. RN told us so on
   device — `VirtualizedList: You have a large list that is slow to update ... make sure your
   renderItem function renders components that follow React performance best practices` — and the
   blank-list-with-live-accessibility-tree frame the device pass caught is what that looks like.
   Fix: `React.memo` on the cell, **callbacks that take the item as an ARGUMENT instead of being bound
   per row** (an inline `onEdit={() => onEdit(entry)}` makes memo a permanent no-op while looking
   right), and a bounded `windowSize`. Keep it well above 2: without `getItemLayout` the tail spacer is
   clamped to the highest MEASURED cell, so too small a window makes the list grow in visible stutters.
   Related: read a context value through a ref before putting it in a card callback's dep list —
   whether a provider memoizes its value must not decide the list's render cost.

**One deliberate behaviour change falls out of (1), and it is the right one.** Leaving the Timeline and
coming back now KEEPS the user's place. It used to land them at the top — but only as a side effect of
the truncation: the navigator keeps the screen mounted, so the native scroll offset always survived a
tab switch, and it was the data collapsing underneath it that threw the user upward. Device-confirmed
2026-09-13. If anyone ever wants "return to top on focus" as a real feature, it has to be an explicit
`scrollToLocation`, never a short read.

**Separately, the Timeline's SectionList had no bottom content inset.** `Layout`'s ScrollView branch
pads `100 + insetBottom` so the last item clears the floating FAB; a screen that opts OUT of that
ScrollView and brings its own list gets none of it, and Timeline never added it, so the last card sat
permanently under the FAB. The clearance is now `LAYOUT_FAB_CLEARANCE` in `styles/layout.ts`, shared by
both, because the duplicated literal is what let them drift. Any new full-height scroller owes it.

**Also found while reading the query.** `ORDER BY e.date DESC` alone is a PARTIAL order (`date` is not
unique — same-instant entries, or a backup import carrying only day precision), and OFFSET pagination
over a partial order may hand back a row on two pages and never hand back another. SQLite happened to
be consistent when probed, so this was latent rather than live — but duplicate ids mean duplicate
SectionList keys and a skipped row is silent data loss, so the order is now total: `date DESC, id DESC`,
restated on the outer SELECT because `SELECT * FROM cte` does not promise the CTE's row order.

**How to test any of this.** Under jest a `VirtualizedList` never receives layout events, so it mounts
`initialNumToRender` cells no matter how many rows the data holds — counting rendered cards proves
nothing. Assert on **the `(limit, offset)` the component asks SQL for** (mock `getAllAsync` to serve a
synthetic table out of the real bind positions) and on **the prop identities the list hands its cells**.
`__tests__/timelineScrollDepth.test.tsx`, `timelineListPerf.test.tsx`, `entryCardMemo.test.tsx`,
`entriesPagination.integration.test.ts`. 18 of those 24 assertions fail on the pre-fix tree — verify
that, a regression test that also passes before the fix is measuring the wrong thing.

## 2026-09-13: The Stats window can be ANY length now — three things you may no longer infer from `timeframe`

The Statistics screen gained a custom date range (tap the period label → calendar → two days).
`periodWindow` is therefore no longer one of five fixed lengths ending today: it can be 1 day or
2,000, and it can end six months ago. Three habits that were harmless while the length came from a
five-member enum are now outright bugs, so if you are writing a chart on this screen:

1. **The consistency-style denominator is `windowDayCount` off `useTimeframe()`** — never a length
   looked up from the timeframe name. The old `daysInTimeframe()` helper is DELETED for exactly this
   reason (it also fudged `alltime` as a flat 365; `windowDayCount` measures from the user's first
   entry instead). Deriving a day count from a timeframe NAME is the bug.
2. **"Is this the present?" is `isCurrentPeriod`, never `offset === 0`.** A custom range sits at
   offset 0 while ending in the past, so the old test would have shown a LIVE logging streak next to
   last March's data (this was a real bug in StatSummaryCard, fixed here). `isCurrentPeriod` is
   `periodWindow.endDay === today` — gate every "claim about today" statistic on it.
3. **Never put a preset NAME in copy.** `timeframe` deliberately reports the *length-equivalent*
   preset while a custom range is active (`granularityForDays`) — that is what lets the nine
   timeframe-scoped charts keep their bucketing, axis-label density and moving-average width correct
   on an arbitrary range with no `'custom'` branch anywhere. It is a GRANULARITY descriptor, not a
   claim about which pill is lit, so calling a user-picked 30 days "Monthly Mood Trend" is the card
   asserting something the user never chose. Read `isCustom` and fall back to a neutral string.

Pinned by `__tests__/customRangeWindow.test.ts` (window math, label, and the round-trip invariant
that each preset's own length maps back to itself — the thing that stops the mapping drifting away
from the presets it must agree with), `__tests__/dateRangeSelection.test.ts` (the two-tap protocol)
and `__tests__/customRangeNavigation.test.tsx` (label-tap → pick → Apply, end to end).

**Test-harness notes for this screen.** A suite that renders `PeriodNavigator` now renders
`DateRangePicker` → `OverlayModal`, so it needs the same three scoped shims `overlayPopover.test.tsx`
uses (`react-native-reanimated` — worklets initialise at import time; `react-native-safe-area-context`
— `useSafeAreaInsets` throws with no provider; `@/hooks/useKeyboardHeight`) plus a `Calendar` stub,
since `react-native-calendars` sits outside `transformIgnorePatterns`. And **never assert
`toHaveTextContent` on a control that also holds an `@expo/vector-icons` glyph** — icons render as
Text nodes, so the button's text content is `"<glyph>Aug 23 – 29"` and the failure prints two
visually IDENTICAL strings. The period label's text has its own `period-nav-label-text` testID for
this reason; the outer `period-nav-label` stays the press target.

## 2026-09-11: Two bundles in one CI job, one Metro cache — the Play build shipped the APK's JS

**The bug users saw**: Google Play users were kicked out of the app the moment they tapped
Connect on the Health Connect card. That card is not supposed to EXIST in the Play build: the
`EXPO_PUBLIC_HEALTH_CONNECT=0` knob is meant to strip the four `android.permission.health.*`
permissions from the manifest (via `plugins/withHealthConnect.js`) AND hide every Health Connect
surface at runtime (via `HEALTH_CONNECT_ENABLED` in `lib/healthConnectConfig.ts`).

**Mechanism**: the manifest half worked; the JS half did not. `EXPO_PUBLIC_*` values are inlined
by babel at TRANSFORM time (`babel-preset-expo`'s `inline-env-vars` replaces
`process.env.EXPO_PUBLIC_*` with a literal in production), but **the env VALUES are not part of
Metro's transform cache key** — `@expo/metro-config`'s `metro-transform-worker.getCacheKey` and
`babel-transformer.getCacheKey` hash the transformer files and config only. The Metro FileStore
cache root is `path.join(os.tmpdir(), 'metro-cache')`, which `expo prebuild --clean` does NOT
touch (it only deletes `android/`) and which persists across both gradle runs of ONE CI job. The
release lane builds the GitHub APK first (knob unset, HC enabled) and then the Play AAB (knob
`'0'`), so the second pass got cache HITS for every unchanged file, `lib/healthConnectConfig.ts`
included, and reused the first pass's inlined `HEALTH_CONNECT_ENABLED === true`. The result in
v2.11.2: `base/assets/index.android.bundle` inside the AAB was **byte-identical** (md5
`2c8ed11f2e0f18f62e08d2264e42eeec`) to `assets/index.android.bundle` inside the APK. The card
rendered, `requestPermission()` ran in a MainActivity where the config plugin had never
registered `HealthConnectPermissionDelegate`, and the native module threw in a release build.

**Reproduced locally before fixing anything** (Metro only, no native build): two
`npx expo export:embed --platform android --dev false --bytecode` passes against the same
`TMPDIR`. Pass 2 with `EXPO_PUBLIC_HEALTH_CONNECT=0` and no cache wipe still produced the
HC-ENABLED bundle; the same pass after `rm -rf "$TMPDIR/metro-cache"` produced the excluded one.

**Rules**:
- **Two bundles in one job with different `EXPO_PUBLIC_*` values need a cache wipe between
  them.** `rm -rf "${TMPDIR:-/tmp}/metro-cache"` before the second bundle step. `--clean` on
  prebuild is not enough, and neither is `node_modules/.cache`.
- **Assert the ARTIFACT, never the env.** Every existing signal was green: the env was set on
  both steps, the log said so, the manifest assertions passed. The env was right the whole time;
  only the bundle lied. A build-time knob is unverified until something greps the built file.
- **An md5 difference between the two bundles is a weak signal, not the gate.** In the local
  reproduction the two bundles differed in md5 while the HC flag had still leaked. The marker
  grep is what actually decides; the md5 check only catches the crudest case.

**Rung**: CI + test-grade, both directions.
- `lib/healthConnectConfig.ts` exports `HEALTH_CONNECT_BUILD_VARIANT`, derived from the SAME env
  expression as the flag, so the minifier folds it to exactly ONE of
  `soulsync-hc-variant:enabled` / `soulsync-hc-variant:excluded` in the Hermes string table. It
  is the `testID` of the Settings About block — live, always-rendered code, so it cannot be
  dead-code-eliminated (the Health Connect card itself would be the wrong host: it returns
  `null` in precisely the build being inspected), and an installed build can be identified from
  its view hierarchy.
- `.github/workflows/release-apk.yml` extracts the JS bundle from both artifacts and asserts,
  with `::error::` + `exit 1`: the APK carries the enabled marker and not the excluded one, the
  AAB carries the marker for the knob it was built with (so flipping the knob to `'1'` after the
  Health Apps declaration is approved flips the assertion instead of breaking the lane), and the
  two bundles differ.
- **Same day, opposite direction:** Google's Health Apps declaration turned out to be ACTIONED, so
  the Play lane was flipped to `EXPO_PUBLIC_HEALTH_CONNECT='1'` in the same PR and Play now ships
  Health Connect. With both lanes on the same knob the marker assertions agree by construction and
  the md5 comparison is skipped, i.e. this guard is deliberately QUIET right now. It regains its
  teeth the moment anyone takes the `'0'` rollback, which is exactly when nobody will be watching,
  which is why the cache wipe and the gates stay in the lane instead of being deleted as satisfied.
- `__tests__/playVariantBundleGuard.test.ts` pins the CI shape: the wipe exists, wipes the real
  cache root, and sits BETWEEN the two gradle bundle steps; both assertions grep the exact
  literals the module emits; the AAB expectation derives from the bundle step's own knob value.
  `__tests__/healthConnectConfig.test.ts` pins the marker to the knob in both states and asserts
  it can never disagree with `HEALTH_CONNECT_ENABLED`. `__tests__/ciFailureClassifier.test.ts`
  now also asserts the reverse direction: every `::error::` the workflow emits is on the
  auto-retry deny-list, so a new guard can never be laundered into a flake.

## 2026-09-05: The stale-screen bug was never one bug, and reviewing call sites had not caught the other two

**Mistake**: "Home shows stale data after Submit" was root-caused and fixed on 2026-07-13 by
replacing a `refreshCount` threaded through `DataContext` with the external `dataRefreshStore`
(`bumpDataVersion` + `useSyncExternalStore`), because a context value provably never reached the
tab screens. That fix was correct and shipped. But it was applied as "fix the entries path", and
nobody swept the OTHER write paths for the same shape. Two were, and still are, wrong:
- `components/forms/ActivitySelector.tsx` performed SEVEN catalogue writes (add activity, add /
  rename / reorder / delete group, move activities between groups, reorder activities) and only
  ever called its own `loadActivities()`. So creating an activity while logging a mood left
  Home's "Recent activities" and "Explore your activities" on the old catalogue until the user
  left the tab and came back. Home is MOUNTED underneath the entry-form overlay the whole time,
  so this is visible immediately on cancel.
- `components/HealthConnectSection.tsx` cleared every health row on disconnect, and wrote new
  ones on sync, with no signal at all, the Statistics and Insights health charts kept drawing
  rows that no longer existed.

**Also worth recording**: a report that the July fix "never landed" was wrong, and the way to
settle it was git, not the device. The QA note recording the bug as confirmed on versionCode
20308 (v2.3.8, tagged 2026-07-08) and the commit that fixed it (`aa4732f`, 2026-07-13) are the
SAME investigation, the note is the pre-fix half of it. `git show <tag>:<path>` over v2.3.8 /
v2.10.0 / v2.11.0 / main answered "is the fix in this build" in one command. **A QA memory note
records what was true when it was written; check the tag before treating it as current.**

**Rule**:
- **A write that changes rows another screen renders must broadcast, not just reload itself.**
  Reloading local state is the trap: the component you are looking at looks correct, so the bug
  only shows on a screen you are not currently testing.
- **The signal is `refetchEntries()` from `useDataContext()`** (which bumps the external store).
  Call it after every successful write. Where a component would rather not reach for the
  context, it may take an `onChanged` prop instead, but then the mounting screen must wire that
  to a broadcast, `RecentlyDeletedPanel` does exactly this through `DBViewer`.
- **Reload-only reads stay bare.** `loadActivities()` on mount, or to resync after discovering
  reality diverged, must NOT broadcast: nothing changed, and bumping there wakes every mounted
  screen for no reason.
- **When a bug's fix is "add a call at the call site", the fix is not done until you have swept
  every other call site.** This is the second time in one day that a correct root-cause was
  scoped to the one screen that reported it (see the entry above on the reanimated blank).

**Rung**: test-grade, and this one is a real sweep rather than a spot check.
`__tests__/writesBroadcastDataRefresh.test.ts` DISCOVERS the write functions from the database
layer itself (any exported async function in `databases/` whose body contains DML or
`withWriteTransaction`), finds every file under `app/` and `components/` that calls one, and
fails unless that file broadcasts. A new write path fails the build until it does. Three details
make it non-vacuous: the discovery step asserts it found >8 writes including four known by name
(a broken regex would otherwise make the sweep pass trivially); `databases/user-settings.ts` is
excluded WITH a reason (settings propagate through SettingsContext, so demanding a data bump per
theme toggle would be wrong); and each exemption is itself asserted, so `RecentlyDeletedPanel`
must still declare and call `onChanged` and `DBViewer` must still wire it to a broadcast.
Verified fail-then-pass: against the pre-fix files it names both offenders and every function
they call, including `renameActivityGroup`, which a hand-written enumeration had missed.

**Date**: 2026-09-05

## 2026-09-05: Home went blank after Submit, and the fix for the same bug two months earlier had been scoped to the wrong ingredient

**Mistake**: on 2026-07-13 the Statistics tab blanking was root-caused to `Layout`'s reanimated
entrance animation and fixed by deleting the `useAnimatedStyle` from the `useScrollView={false}`
branch only. The commit, the comment, and the regression test all recorded the cause as "a live
animated style on a **`flex: 1`** container", and the test went further and blessed the other
branch in writing: "the content-sized Animated.View inside the ScrollView is safe to animate
(Home/Insights)". Two months later Home blanked after submitting an entry, through the same
wrapper, on the branch that had been declared safe.

`flex: 1` was a property of the first screen that happened to break, not the mechanism. The
mechanism is a live animatedStyle wrapping children that re-lay-out ASYNCHRONOUSLY after mount:
reanimated applies the animated props against a stale measured frame and displaces the subtree.
Statistics qualified because ~8 charts resolve their data over ~3s. Home qualified for a
different reason nobody re-checked when ActivityExplorer moved onto it: every card, the week
chart and the explorer each run their own async read, and a post-write refresh re-runs all of
them at once. Same ingredient, different screen.

**How it was identified without a reproduction.** 26 scripted add-entry attempts across three
device runs, on the exact reported binary and with a 150-entry dataset restored through the
app's own import, never reproduced it: the failure is a frame-timing race. Two structural facts
settled it anyway.
- **The blank has a boundary, and the boundary names the component.** Everything inside
  `Layout`'s content wrapper vanished; the FAB and the tab bar, the only Home chrome rendered
  OUTSIDE that wrapper, survived. That is not "Home failed to render", it is "this exact view
  subtree is gone".
- **A tab switch re-renders Home and did not fix it; only a process restart did.** Refocusing
  runs `useFocusEffect` -> `fetchData` -> `setState`, so any JS-state cause would have healed
  itself. A blank that survives a re-render but not a fresh mount is below JS, and the only
  things in Home's tree that write to the native view layer imperatively are reanimated and the
  ScrollView. The FAB is reanimated too, and it survived: it is outside the wrapper.

**Rule**:
- **`Layout` owns no reanimated at all, in either branch.** The entrance animation is gone from
  the app rather than moved; three screens had it and two did not, so removing it also ends that
  inconsistency. It was verified on-device in 2026-07 that the animated PROPERTY is irrelevant
  (an opacity-only animatedStyle blanked Statistics just the same), so "just fade it, don't move
  it" is not a safe re-introduction.
- **When a bug is root-caused on one screen, state the mechanism, then go find every other
  instance of the mechanism.** The 2026-07-13 fix was one grep (`useScrollView`) away from
  covering Home. Writing the narrower cause into a passing test is worse than not writing it: it
  converted an unexamined assumption into a green check for two months.
- **A blank screen with a clean logcat is a boundary question, not a data question.** Ask what
  is INSIDE the missing region and what is outside it, and ask whether a re-render fixes it.
  Those two answers pick out the responsible component without a reproduction.
- **Do not spend a fourth device run on a race.** Three runs and 26 attempts bought one genuinely
  useful fact (it is timing-dependent, not input-dependent) and cost a `pm clear` that destroyed
  the QA dataset. Past the second non-repro, reason from the structure.

**Rung**: test-grade. `__tests__/layoutContentNotAnimated.test.tsx` (renamed from
`layoutFullHeightNoTransform.test.tsx`, whose contract explicitly permitted the bug) now asserts
BOTH branches render with no `transform` and no `opacity` anywhere, and adds a source-level guard
that `components/PageContainer.tsx` imports nothing from `react-native-reanimated`. The
rendered-tree assertions rely on the jest mock resolving `useAnimatedStyle` inline, so an
animation added through `entering`/`useAnimatedProps` would drive the native view without
surfacing a plain style and would slip past them; the source guard is what makes the rung
deterministic. Proven to fail on the scrolling branch against the pre-fix file and pass after.
`__tests__/homeRendersAfterEntryAdded.test.tsx` drives the real `dataRefreshStore` +
`useDataRefresh` through a 3->4 entry transition (and four more in a row) and asserts the
greeting and every card are still rendered AND showing the new data, which covers the JS half of
the claim, the half jest can actually settle.

**Date**: 2026-09-05

## 2026-09-04: The chip label that split "Unmotivated" into "Unmotivate / d"

**Mistake**: the entry form's activity chips capped their label at `numberOfLines={2}` and left
the wrapping to the platform. Android only breaks a word mid-word when the word cannot fit a
line at all, which is exactly what a ~59dp chip cell does to any name past ~10 characters. Two
of the SEEDED emotions ("Unmotivated", "Overwhelmed") shipped shredded, and a user-created
activity name can be any length at all.

**The trap**: `adjustsFontSizeToFit` is the obvious fix and does not work here. Android's
autosize shrinks text that OVERFLOWS its line budget, and a mid-word break means the text
already "fits" two lines, so the prop never engages on the one case that is broken. (It also
has a live history of Android defects with an explicit `lineHeight`: RN #43104 "text missing and
not resized", #30717, #47045.) Reaching for it would have shipped a no-op that tests green.

**Rule**:
- **When the platform's own text layout is the thing that is wrong, compute the answer instead
  of asking the platform nicer.** The shrink is derived in JS from a per-character width
  estimate (`activityChipLabelLayout` in `components/forms/activityGridMetrics.ts`), synchronous,
  identical every render, unit-testable against numbers measured off the QA capture, and no
  measurement pass to arrive a frame late (the same reason that module reserves the grid height).
- **A shrink must not change the box.** `lineHeight` and the label's two-line `minHeight` are
  untouched, so a shrunk chip is exactly as tall as its neighbours and the grid's reserved height
  stays derivable from the item count.
- **A font-scale floor belongs on the RENDERED size, not the style's.** React Native multiplies
  `fontSize` by the OS scale, so flooring the style value makes a large-font user's label
  truncate where a smaller style value would have rendered the same 8.25dp and kept the word.
- **Test the CLASS**: `activityGridMetrics.test.ts` walks EVERY name in `seedData.ts` at five
  font scales and fails if any one of them needs a second line for a single word. The instance
  ("Unmotivated") is one case inside that sweep.

**Rung**: test-grade. `__tests__/activityChipLabelWrap.test.tsx` renders the real selector at
Pixel 3 dimensions and asserts the rendered label props (host node checked first, an RNTL 14
prop assertion on a composite passes forever), plus a source-level guard tying
`ACTIVITY_GRID_HORIZONTAL_INSET` to `EntryForm`'s own content padding, since the cell width is
derived from the window rather than measured.

## 2026-09-03: A list that hid every new entry, and an overlay that wasn't opaque — two bugs the DB got blamed for

**Mistake**: on-device QA of the recycle bin reported "restoring an entry CORRUPTS it — the card
shows only the note, no mood, no time, no activity chips, and Statistics excludes it". That reads
like a broken write, and the obvious next move is to go hunting in `restoreMoodEntry` for a
`deleted_at = ''`. The data was fine. The Timeline's `SectionList` carried
`maintainVisibleContentPosition={{ minIndexForVisible: 0 }}` (since the initial open-source
release). That prop anchors the scroll offset to the *view* of the first visible row and scrolls to
hold it still whenever a layout pass moves it. This list is date-DESC, so the restored entry was
PREPENDED, pushed the anchor row down, and the list obediently scrolled the new card
three-quarters off the top — leaving exactly its trailing note line visible under the sticky date
header. Same prop, same mechanism, is the long-standing "new entries don't appear until you pull to
refresh".

Separately, the "Recently deleted" panel showed the live Timeline through its lower half. Its own
styles were right (`flex: 1` + `colors.background`); the hole was in `OverlayModal`'s `fullScreen`
variant, which had **no surface of its own** and let the child panel's background be the only
opaque layer — inside a wrapper carrying `paddingBottom: insets.bottom + keyboardHeight`. Padding
shrinks the child's box, so the bottom strip of the WINDOW stayed transparent and touch-permeable:
~48dp always, the whole keyboard height whenever the IME was up.

**Rule**:
- **Never put `maintainVisibleContentPosition` on a newest-first list.** It exists for chat logs
  that prepend history while the user reads something below. On a feed whose newest item is at the
  top it does the precise opposite of what anyone wants: it guarantees the item the user just
  created is the one they cannot see. Pagination does not need it — `loadMoreData` appends, and
  appending never moves anything above it.
- **A full-screen overlay's opaque surface must be sized by the WINDOW, never by the padded
  content box.** Keep the safe-area/keyboard padding on the content (footers do have to clear the
  nav bar), but paint the surface on a separate unpadded `absoluteFill` layer, and make it a
  `Pressable` so it demonstrably swallows taps instead of depending on hit-test fall-through.
- **"The screen shows wrong data" is a claim about the SCREEN, not about the database.** Settle it
  at the data layer FIRST — it is minutes of work and it either finds the bug or removes half the
  search space. Here the real-SQLite test drove the exact QA sequence and came back clean, which is
  what turned the search toward the list.
- **Cover the read the SCREEN actually calls.** `entryBin.integration.test.ts` round-tripped a
  restore through `getMoodEntries` and was green — but the Timeline reads `getEntriesPage`, a
  different query (a `GROUP_CONCAT` CTE), and Statistics reads `WINDOW_SUMMARY`. Neither was
  exercised on a restored row. A restore test that doesn't use the accused screen's own query
  cannot exonerate it.

**Still open**: the undo snackbar's UNDO button did not respond to real taps at
uiautomator-verified coordinates, while the JS callback chain tests green end-to-end — i.e. the
failure is below JS, in Android touch dispatch. Not root-caused (the diagnostic device pass failed
to collect). Three structural risks were removed and locked by `undoSnackbar.test.tsx`: the
action's touch target was ~60x28dp (under the 48dp minimum, and the miss axis is the vertical one);
`pointerEvents="box-none"` sat on a reanimated `Animated.View` — the only overlay in the app that
did that, and the only dead one; and an `exiting` layout animation let reanimated own the view's
removal and keep it alive past unmount. The 6s auto-dismiss was also widened to 8s (Material's long
end for a destructive undo) because a window that expires mid-attempt fails silently and is
indistinguishable from a dead button. **Re-verify on device before shipping.**

**Rung**: test-grade. `timelineUndoDelete.test.tsx` asserts the list carries no scroll anchor
(read off the host `RCTScrollView`, verified against RNTL 14 to read back a real value when the
prop IS set — a testID-based assertion on a prop the host doesn't receive is vacuous and passes
forever); `overlayKeyboardSafeArea.test.tsx` asserts the fullScreen surface is `absoluteFill`,
opaque, and carries none of the content's padding; `entryBin.integration.test.ts` drives restore
through `getEntriesPage` + `WINDOW_SUMMARY` and includes a NEGATIVE control proving an empty-string
`deleted_at` really would hide the entry (so the `toBeNull()` assertions have teeth —
`expect('').toBeFalsy()` would have passed on the bug).

**Date**: 2026-09-03

## 2026-09-03: Two header SYSTEMS (navigator bar + in-page title) drifted the five tabs apart — and no per-screen test could see it

**Mistake**: `headerShown: false` was set on the Settings screen ONLY, so the other four tabs
rendered react-navigation's header bar pinned to the top of the display. Insights then drew its
OWN title underneath it (two competing headers); Timeline and Statistics got the bar and no
in-page title at all; Settings drew its title from a bespoke `globalStyles.header` /`headerText`
pair. Three different page-header shapes across five tabs, every one of them type-correct, all
1648 tests green. Anti had to report it by eye.

**Rule**:
- **ONE page title component: `components/PageHeader.tsx`** (glyph + title + optional subtitle),
  rendered by every tab screen inside `<Layout>`; the navigator header is OFF in the SHARED
  `screenOptions` of `app/(tabs)/_layout.tsx`, never per screen. Per-screen `title` stays — with
  the header hidden it only labels the TAB. The glyph is a **render prop**
  (`icon={p => <Ionicons name="…" {...p} />}`) so PageHeader owns size + colour and a screen can
  only choose which glyph — that's what stops five screens picking five icon sizes.
- **With the navigator header gone, top safe-area is the PAGE's job.** `Layout` already does it
  for normal renders, but anything that REPLACES a screen's content renders outside `Layout` and
  must claim the inset itself — `ScreenErrorFallback` silently lost its clearance this way (it had
  been inheriting it from the header bar), which is the general trap: removing chrome removes
  whatever padding that chrome was accidentally providing. Grep for what else renders outside the
  container before deleting a navigator-level element.
- **One gutter**: `LAYOUT_CONTENT_PADDING` (`styles/layout.ts`, dependency-free so importing it
  can't drag reanimated into a leaf component). Screens that opt out of `Layout`'s ScrollView
  (`useScrollView={false}`: Statistics, Timeline) get NO padding from it and must apply it —
  they'd been eyeballing 16 against the scrolling screens' 20, which showed up as a 4dp seam the
  moment a title sat above that content.

(2026-11-06: that scan is deleted. The `tab-*` golden screenshots now guard this, and removing this
inset's top padding turned them red on Statistics and Timeline only, run 42218341429.)

**Rung**: hook-grade — `__tests__/pageHeaderUniformity.test.ts` is a CLASS-level invariant over the
source of every file in `app/(tabs)/`: each screen must import + render `<PageHeader/>`, none may
re-enable the navigator header, none may define a bespoke page-title style, and the layout must
carry no dead header-styling options. A NEW tab screen fails the build until it adopts the
convention. Negative-tested (reverting `headerShown` + dropping one screen's PageHeader → 3
failures). Per-screen render tests could never have caught this: the defect was the DIFFERENCE
between screens, which only a test that enumerates them all can see.

**Date**: 2026-09-03

## 2026-09-03: A placeholder that looks like a value turned an empty field into a "display bug" — and a mocked settings write hid it

**Mistake**: on-device QA (Pixel 3, Expo Go) reported that a new reminder's typed name never appeared in its list row — the row showed the generic `Reminder` fallback — while "the data saved fine, because reopening the editor shows the name". It was filed as a display bug in `RemindersSection`'s row (wrong field / `reminderDisplayLabel` applied unconditionally). It was neither: the row was correct, and the saved reminder genuinely had NO name. The reminder editor was the only text dialog in this app WITHOUT `autoFocus` (`GroupManageDialogs`, `ActivityEditModal`, `ActivitySelector` all have it), so the keyboard never opened on it and nothing was typed; its placeholder was a plausible value, `"Morning check-in"`, so an empty field read as a filled one both at save time and on reopen. The "proof the data saved" WAS the placeholder.

**How it was settled (reusable)**: the QA screenshots are the source of truth, and colour makes this decidable. Placeholder text renders `colors.textSecondary` (~rgb 211), a real value renders `colors.text` (pure white). Peak-pixel sampling over the field gave 243 in the reminder editor vs 255 for a genuinely typed value in the sibling rename dialog. **Sample the pixels before believing a screenshot's text is data** — "the dialog shows the right name" is exactly the claim a placeholder satisfies.

**Rule**:
- A dialog whose whole job is capturing one value **autoFocuses that field**. Anything else makes the first keystroke depend on the user finding a tap target — and makes an ADB/Maestro harness (which types without tapping, because every other dialog here autofocuses) silently type into nothing.
- **Placeholders name the field or start with `e.g.`** (`"Group name"`, `"Activity Name"`, `"e.g. Morning check-in"`). A placeholder that is a plausible value is indistinguishable from data at a glance, in a screenshot, and to a QA agent.
- A `getByText('X')` render assertion proves a component renders its prop; it says nothing about whether that prop is what the user's gesture produced. When a component's only output is a settings write, **feed the write back**: `renderLiveSection()` in `__tests__/remindersSection.test.tsx` makes `updateSetting` mutate the settings value and re-render (what `SettingsProvider` really does), so "save, then look at the list" is testable. With a static `mockSettings` and a black-hole `mockUpdateSetting`, no test in a green 14-test suite could have caught this.
- `fireEvent.changeText` types into a field whether or not it could ever hold focus, so focusability is invisible to RNTL — assert the props that make it typeable (`autoFocus`, placeholder shape) explicitly.

**Rung**: rule (locked by `__tests__/remindersSection.test.tsx` — the round-trip describe plus the autoFocus/placeholder cases; all three were negative-tested by reverting the component fix)

**Date**: 2026-09-03

## 2026-09-03: `Sortable.Grid` reserves NO layout height until it has measured itself — so a sibling below it gets drawn on

**Symptom** (Pixel 3 QA, worst in light theme): in the entry form's activity selector, each group's
header ("Emotions", "Social", …) sat ON TOP of the icon row of the group above it. Measured off the
capture: all five group headers were a uniform 72.7dp apart regardless of whether the group above had
4 chips or 11 — i.e. every grid contributed **0.7dp** of layout height where one row of chips needs 78dp.

**Root cause**: a regression from `6a120c8`, which replaced the self-sizing flex-wrap `View` of chips
with `react-native-sortables`' `Sortable.Grid`. That component lays its items out **absolutely** and
takes its height from a shared value that only exists after a full async measurement pass
(`containerHeight` starts null; the flip into absolute layout is on a 100ms timer). Its default
`overflow` is `'visible'`, so in that window it paints chips it is not reserving space for. Two things
made the window reachable and long-lived:
1. `loadActivities` awaited `getActivityGroups` and `getActivities` **separately**. React does not
   batch across an `await`, so there was a committed render with the groups present and their
   activities missing — every group mounted an EMPTY grid, which is exactly what pins the container
   height at 0 before the chips arrive.
2. Chip heights were ragged (a 1-line label vs a 2-line label), so nothing about the layout was
   derivable without measuring.

**Rules**:
- **A component that sizes itself asynchronously must not be the only thing holding a section's
  height open.** Reserve the space at the call site from data you have synchronously.
  `components/forms/activityGridMetrics.ts` is the single source of truth: the chip's own styles AND
  the grid's reserved `minHeight` are both built from those constants, so they cannot drift.
- Reserve with `minHeight`, never `height` — a floor, not a cap.
- Font scale is part of the reservation: the label box is floored by a dp `minHeight` (which the OS
  font scale does not grow) and capped by `numberOfLines`, so the reservation scales the label block
  by `Math.max(1, fontScale)` from the live `useWindowDimensions()`.
- Row spacing lives in the grid's `rowGap` ONLY. A `marginBottom` on the chip sits outside the
  measured item and silently desyncs "what we reserved" from "what the grid measured".
- **Two `setState`s that describe ONE consistent view must share one continuation.** Read with
  `Promise.all`, then set both. A render of "parents without children" is not a cosmetic blink when a
  child component treats its first render as a measurement baseline.

**Rung**: tests. `__tests__/activityGridMetrics.test.ts` locks the arithmetic with class-level
invariants (never shrinks as chips are added, never reserves less than the chips stack into, 0..60).
`__tests__/activitySelectorGridLayout.test.tsx` locks the wiring: each group's grid carries the
reserved `minHeight`, the rendered chip styles still match the constants the reservation assumes, and
— with the activities read deliberately made slower than the groups read — no populated group ever
mounts an empty grid. All three failed against the pre-fix component and pass after. The overlap
itself is only observable on a device (it needs the library's real absolute layout); the two causes
are both structural and are what the tests pin.

**Date**: 2026-09-03

## 2026-09-03: Soft delete is a WHOLE-CODEBASE read hazard, and the dangerous queries are the ones that never named `entries`

**Context**: migration 12 turned "delete an entry" into a stamp on `entries.deleted_at` (recycle bin + undo). The schema change is trivial; the risk is entirely in the READ audit. Every pre-existing query silently started including binned entries, and a miss is invisible to `tsc`, invisible to `jest`, and invisible on a device with an empty bin. It only surfaces weeks later as a deleted entry haunting the heatmap.

**The non-obvious half**: the two queries that needed the most thought (`CO_OCCURRING_ACTIVITIES`, `ACTIVITY_ENTRY_COUNTS`) did **not mention the `entries` table at all**. They aggregate `entry_activities`, and a soft delete deliberately PRESERVES those link rows (that is exactly what makes a restore lossless). Grepping `FROM entries` would have missed both. Each needed a 1:1 `JOIN entries e` added purely to carry `e.deleted_at IS NULL`; the join changes no count.

**Rules**:
- The exclusion is baked into `getEntriesPage`'s CTE (`WHERE e.deleted_at IS NULL AND (<userFilter>)`), NOT into `buildEntryFilter`. A UI filter builder must not be the thing standing between a deleted entry and the Timeline; no filter state can then leak one. The user filter is parenthesised so its internal `OR` can't escape the `AND`.
- Deliberate INCLUSIONS are documented at the call site: the data export EXCLUDES binned entries; `ActivityEditModal`'s "used in N entries" and `groups.getGroupDeletionImpact` count LIVE entries only (the number must match what the user can see); `generateData.clearAllEntries` stays a blanket `DELETE` (dev-only, means to nuke everything).
- The soft delete carries `AND deleted_at IS NULL`; the restore carries `AND deleted_at IS NOT NULL`. Without the first, a double-tap silently restarts the 30-day countdown.
- The retention sweep runs from `initializeDatabase` and **can never throw**: it is on the boot path, where an exception is a white screen.
- The undo/bin UI mounts through `OverlayHost`, never a native `<Modal>` (the standing Fabric rule). The snackbar is NOT built on `OverlayModal`: that adds a dimmed backdrop and swallows hardware-back, both wrong for a passive banner.

**Rung**: hook-grade — two class-level invariant tests, not memory. `__tests__/softDeleteExclusion.test.ts` extracts every string literal in `app/ components/ context/ databases/ hooks/ lib/` and fails any `SELECT ... FROM/JOIN entries` without a `deleted_at IS [NOT] NULL` predicate. `__tests__/softDeleteQueries.integration.test.ts` EXECUTES every exported `queries.ts` constant against real `node:sqlite` over a DB whose only entry is binned, and its param table is asserted exhaustive, so a NEW query fails the build until somebody decides what it does about the bin. Both were negative-tested (predicate removed produced 5 failures).

**Date**: 2026-09-03

## 2026-09-03: A tap gated on `measureInWindow`'s callback is a SILENTLY DEAD button

**Mistake**: the group "..." menu opened only from INSIDE `measureInWindow`'s callback
(`node.measureInWindow((x,y,w,h) => { setAnchor(...); onOpenMenu(...) })`). That callback is
ASYNCHRONOUS and is not guaranteed to fire at all — an unmounted or not-yet-laid-out node
simply never calls it. When it doesn't, the tap does nothing: no error, nothing in logcat.
It surfaced here as a test that couldn't open the menu; on a real device it surfaces as an
intermittently dead button, which is far harder to diagnose.

**Rule**: **never gate a user-visible state change on a measurement callback.** Do the state
change FIRST (with the last-known geometry) and let the measurement REFINE it:
```ts
onOpenMenu();                                   // opens now, always
ref.current?.measureInWindow((x, y, width, height) => setAnchor({ x, y, width, height }));
```
Generalises to any RN measure/layout callback (`measure`, `measureLayout`, `onLayout`-derived
state) that a press handler waits on. Same family as the async-tap robustness rule: a tap must
always produce a visible effect on the frame it happens.

**Rung**: rule (locked by `__tests__/activitySelectorGroupManagement.test.tsx`, which drives the
menu in an environment where `measureInWindow` never fires)

**Date**: 2026-09-03

## 2026-09-03: Adding a column with a DEFAULT silently breaks every INSERT that doesn't name it

**Mistake**: migration 13 added `activity_groups.sort_order INTEGER NOT NULL DEFAULT 0`. Three
INSERT sites existed (`addActivityGroup`, the backup import, the V1 seed); only the first was
updated at first — so restoring a backup wrote every group at `sort_order = 0`, silently
collapsing the group ORDER the user had just arranged. Nothing errored, `tsc` and `jest` were
green, the data was simply wrong on restore.

**Rule**: when a migration adds a column with a DEFAULT, **grep every `INSERT INTO <table>` in
the repo before calling it done** and decide, per site, whether the default is actually right
there. For an ordering column it almost never is — the insert must append (`MAX(col) + 1`).
Two corollaries this feature depends on:
- backfill an ordering column from the value the app ALREADY sorted by (here `sort_order = id`)
  so the upgrade is a visual no-op and no user's arrangement is shuffled by the migration;
- give the read a tiebreak (`ORDER BY sort_order, id`) so rows still on the default stay
  deterministically ordered.

**Rung**: rule (regression test: `__tests__/data-export.test.ts` → "restores groups in the backup
order, appended after the existing ones")

**Date**: 2026-09-03

## 2026-08-29: @testing-library/react-native v14 is async-by-default — an un-awaited `fireEvent` SILENTLY does nothing (reference, cost a debug cycle)

**Context**: hit while building `__tests__/periodNavigation.test.tsx` (stats period-navigation feature). In RNTL 14 (this repo's pinned version), `render()` and `fireEvent.*()` return **Promises**:
- An un-awaited `render()` fails **loudly** — `result.getByTestId is not a function` (you're calling methods on the Promise).
- An un-awaited `fireEvent.press()` fails **silently** — the event never dispatches, state never changes, and a perfectly correct component reads as a broken one. This masqueraded as a context-provider bug for a full audit cycle before a 10-line scratch test isolated it.

**Rule**: in this repo's component tests, `await` every `render()` and every `fireEvent.*()` call. When a press-assertion "does nothing", suspect the missing `await` BEFORE suspecting the component. Useful corollary: a `disabled` `Pressable` correctly ignores `fireEvent.press` in v14, so "press the disabled arrow, assert nothing moved" is a genuinely valid bounds test (used in `periodNavigation.test.tsx`).

**Rung**: reference (also captured in the dev agent's cross-project memory)

**Date**: 2026-08-29

## 2026-07-25: Mood Calendar (Stats) — react-native-calendars custom+dot marking composition (reference, not a mistake)

**Context**: `components/visualisations/MoodCalendar.tsx` (was dead code) is now the real month view on Stats → Patterns, after the heatmap. Facts worth keeping so nobody re-guesses the library:
- Under `markingType="custom"`, ONE `markedDates[day]` entry composes TWO layers on the day cell: `customStyles.container.backgroundColor` + `customStyles.text.color` (the mood-colored cell + day number) AND `marked:true` + `dotColor` (a small dot under the number). Verified from the installed source (`react-native-calendars@1.1314`: `calendar/day/index.js` → `BasicDay` `renderContent()` always renders `<Marking type='custom' marked dotColor/>` → `<Dot>`, dot `opacity:0` until `marked`). So the activity-dot layer merges onto the mood layer on the SAME object — no multi-dot type, no second pass.
- **Date doctrine holds**: SQL only range-filters raw UTC instants (`monthWindowBounds`, works for ANY visible month — the old `loadMonthData` was hardcoded to `new Date()`); all day-keying is JS (`dailyAverageRows` / `activityDaySet` / `localDateString`). Reused `WEEKLY_MOOD_AVERAGES` / `ENTRIES_FOR_ACTIVITY_IN_RANGE` / `ACTIVITY_CORRELATION` — no new SQL, so the `queriesNoDateBucketing` invariant is untouched.
- **Day-number readability** (`buildCalendarMarkers`, theme-parameterized — NO hardcoded mood palette, only the canonical `moodColor` scale): composite the marker's rgba over the card bg and pick the higher-WCAG-contrast of a light/dark text pair (always ≥ ~4.1:1, both dark and light themes). A YIQ≥128 heuristic picks sub-optimal text near mid-tones and was replaced.
- The day-press summary uses the in-tree `OverlayModal` (never a native `<Modal>` — the repo's hard Fabric rule).
- Tests: `__tests__/calendarMarkers.test.ts` (scale + WCAG contrast + composition), `activityDays` / `monthWindow` / `daySummary` unit tests (Brisbane UTC+10 edges), `activityDaysQuery.integration.test.ts` (node:sqlite: JOIN + `activity_id` filter + inclusive BETWEEN boundary + local keying).

**Rung**: reference (+ `queriesNoDateBucketing` invariant test guards the SQL side; the marker/keying transforms are all pure + unit-tested).

**Date**: 2026-07-25

## 2026-07-13: Statistics tab went fully BLANK ~3s after showing content — a reanimated `transform` animation on the `flex:1` `Layout` container corrupts layout on Fabric when children re-lay-out

**Mistake**: `Layout` (`components/PageContainer.tsx`) wrapped the full-height content branch (`useScrollView={false}`) in `<Animated.View style={[fullHeightContent /* flex:1 */, animatedContentStyle]}>`, where `animatedContentStyle` was a live `useAnimatedStyle` returning `opacity` + `transform:[{translateY}]` (a fade+slide entrance). On the Statistics screen this blanked the whole tab: content painted for ~1s, then vanished. The a11y node tree proved the content was NOT unmounted — every chart View still existed but was positioned ~1.6k px **below** the viewport (inverted `boundsInScreen` rects), i.e. the whole subtree was shoved off-screen. There was **no JS re-render and no error** at the moment it blanked — a pure native/UI-thread layout corruption. Root cause: on Fabric + reanimated 4.3.1, a live animated `transform` on a **`flex: 1`** container gets applied against a stale measured frame when that container's children re-lay-out after mount. Statistics has ~8 charts that each resolve async data and re-render over ~3s, so it reproduced reliably; the lighter Timeline (same `useScrollView={false}` branch, same Animated.View) and Home/Insights (the `useScrollView={true}` branch, where the Animated.View is content-sized, NOT flex:1) never re-lay-out that way, so they were fine — which is exactly why the bug looked "isolated to Stats" and sent the first guess (ActivityExplorer, the new code on that screen) down the wrong path.

**Rule**: (a) **Never attach a live reanimated `useAnimatedStyle` to a `flex:1` full-height container whose children re-lay-out after mount.** The full-height branch of `Layout` now renders a plain static `View`; the fade+slide entrance is kept only for the content-sized `Animated.View` inside the ScrollView branch (Home/Insights), where it's safe. Verified on-device that the animated PROPERTY is irrelevant — an opacity-only animatedStyle blanked it too; only removing the animatedStyle from the flex:1 view fixed it. So the fix is structural (no animatedStyle on flex:1), not "animate a safer property." (b) Regression guard: `__tests__/layoutFullHeightNoTransform.test.tsx` asserts the `useScrollView={false}` branch renders children with NO `transform` anywhere — it FAILS on the pre-fix code (shows the offending `transform:[{translateY:20}]` on the flex:1 View) and passes on the fix. The native off-screen push itself is not jest-reproducible, but reintroducing the transform-animated container is caught deterministically.

**Meta**: Same debugging discipline as the same-day "Home doesn't update" fix — **on-device console.log + the a11y/uiautomator tree are the source of truth, not source-reading.** The task's prime suspect (the new `ActivityExplorer` on the Stats screen) was wrong: a one-line bisect (comment out `<ActivityExplorer/>`, cold-restart) still blanked, and a null-hypothesis check (Timeline/Insights stay rendered after the same 8s settle) proved it was Stats-content-specific. The a11y dump's *inverted* `boundsInScreen` rects (`top > bottom`, content at y≈1928 below a 1852 clip) — not the screenshot — are what revealed "laid out off-screen" vs "unmounted/frozen", which flipped the whole diagnosis from a React lifecycle bug to a native layout bug. Also: cold-restart to repro, never trust a Fast-Refresh remount (it cleared the bad state and made the bug look fixed when it wasn't).

**Date**: 2026-07-13

## 2026-07-13: "Home doesn't update after adding a mood" — the reload signal (a `refreshCount` in React state, passed via DataContext) never propagated through the bottom-tab navigator to the screens; fixed with an external `useSyncExternalStore`

**Mistake**: The cross-screen "data changed, reload" signal was a `refreshCount` number held in React state on the `(tabs)` layout and handed to every data screen through `DataContext`. Adding a mood on Home never updated it in place — only a tab-switch-and-back showed the new entry. This survived MULTIPLE code-reasoned fixes that all passed `tsc + jest` and all FAILED on device: first the "put `refreshCount` in useFocusEffect's dep list" theory, then a "VECTOR 2 useEffect gated by `useIsFocused()`" theory, then "the `isFocused` gate is the bug, remove it." Every one was a plausible guess about React/expo-router internals; every one was wrong. The truth only came from **on-device console.log instrumentation piped through Metro** (Expo Go, faithful for this pure-JS app): the trace showed the write DID fire `refetchEntries`, the layout DID re-render with `refreshCount` bumped 0→1→…→3 — but the tab-screen consumers read `refreshCount === 0` on every render and Home's body never re-rendered at all. Confirmed a single DataContext module instance (no duplication). So the context value updates but **does not propagate down through the expo-router v6 bottom-tab navigator to the screens** in this flow (the write fires from the entry-form overlay's async submit handler while the in-tree overlay is unmounting). SettingsContext/theme works because it changes outside that flow — which is exactly why "it must be propagating" felt safe to assume and wasn't.

**Rule**: (a) The reload signal is now an EXTERNAL store subscribed via `useSyncExternalStore` — `context/dataRefreshStore.ts` (`bumpDataVersion()` / `useDataVersion()`). A write calls `bumpDataVersion()`, which notifies every subscribed screen DIRECTLY (imperative), so React re-renders each from that signal instead of relying on a context value threading down through the navigator. `DataContext` now exposes ONLY `refetchEntries` (the write-signal handle, which calls `bumpDataVersion`); the `refreshCount` field is gone. `useDataRefresh` keys VECTOR 2 on `useDataVersion()`. Device-proven: Total entries incremented in place (20→21) with no tab switch. (b) **When two or three code-reasoned fixes for the same bug pass tests but fail on device, STOP guessing and INSTRUMENT.** A handful of `console.log`s at the write → signal → consumer-render → loader boundaries, read live from Metro, pinpointed in minutes what hours of reasoning about react-freeze / `useIsFocused` / context-duplication got wrong. Tests over mocks can't see a context-propagation gap that only exists inside a real navigator. (c) Prefer an external store over React context for a cross-screen imperative "reload now" signal on a frozen-tab navigator — context propagation to blurred/overlay-adjacent screens is not guaranteed; `useSyncExternalStore`'s direct notify is.

**Meta**: "the code is obviously correct, therefore the device test must be flaky/mis-built" is the trap — the code WAS correct in isolation; the bug was in a runtime boundary (context × navigator × overlay-unmount timing) that no amount of reading the source reveals. Instrument the actual boundary. Also: a lesson written from a fix that later fails on device is itself a wrong lesson — this entry replaces two earlier same-day drafts that asserted the (disproven) two-vector-dep and isFocused-gate root causes.

**Date**: 2026-07-13

## 2026-07-13: The transactions were FAKE — expo's `withExclusiveTransactionAsync` ran every statement OUTSIDE the transaction; the FK-per-connection trap; error-swallowing masked real failures as EmptyState

**Mistake (three intertwined bugs)**:

1. **Every write "transaction" was empty.** `db.withExclusiveTransactionAsync(task)` (expo-sqlite) opens a
   SEPARATE connection and passes it as the `txn` callback arg (`Transaction.createAsync` →
   `useNewConnection: true`); statements MUST run on `txn`. Every call site in this app wrote
   `async () => { await db.runAsync(...) }` — ignoring `txn`, using the OUTER `db` (the main connection). So
   `BEGIN`/`COMMIT` wrapped NOTHING on the idle second connection while the real statements ran on the main
   connection in autocommit. Consequence: ZERO atomicity (a mid-write failure left an entry without its
   activities; a retry could duplicate a row), and the "exclusive lock" the 2026-06-26 Home-blank fix believed
   it shipped never existed. Green `tsc + jest` proved nothing — the mock's `withExclusiveTransactionAsync`
   just runs the callback, indistinguishable from a real transaction. This is "verified for the wrong reason"
   theater: the 2026-06-26 fix passed its tests but the mechanism was inert.
2. **The FK-per-connection trap.** A naive fix (just use `txn`) silently breaks cascades: `PRAGMA
   foreign_keys` is PER-CONNECTION, set ON only on the main connection in `initializeDatabase`; a fresh `txn`
   connection has FK OFF, so `ON DELETE CASCADE` stops firing. `PRAGMA foreign_keys` is also a silent no-op
   inside an open transaction, and expo BEGINs before your callback — so expo's API can't be salvaged.
3. **Swallowed read errors masked failures as "empty".** `DBViewer.fetchEntriesPage` caught errors and
   returned `[]` → a transient read failure blanked the Timeline into `<EmptyState/>` ("add your first entry")
   over a FULL DB (the user-reported "shows nothing at all"). `AddEntryButton`/`DBViewer` update/delete
   swallowed failures to console with no user feedback. Home's `today?.mood || null` + `average ? … : '--'`
   treated a legitimate 0.0 mood/average as "no data" (falsy-zero bug).

**Rule**:
1. ALL multi-statement writes go through `withWriteTransaction` (`databases/writeTransaction.ts`): ONE
   singleton write connection (`openDatabaseAsync(DATABASE_NAME, { useNewConnection: true })` + `busy_timeout`
   + `foreign_keys = ON` set BEFORE any BEGIN), an in-process mutex serializing all writes, `BEGIN IMMEDIATE`
   → task(`txn`) → `COMMIT`/`ROLLBACK`. Statements on `txn` ONLY. NEVER expo's
   `withExclusiveTransactionAsync`/`withTransactionAsync` in runtime code (migrations.ts is the one documented
   exception). `initializeDatabase` sets `journal_mode = WAL` (persisted) so the read + write connections
   coexist without blocking. Enforced by `__tests__/writeTransactionInvariant.test.ts` (no expo txn APIs in
   runtime modules, every write module imports the primitive, no `db.<dml>` inside a write callback body).
2. Verify the crown-jewel write path against a REAL engine: `__tests__/entries.integration.test.ts`
   (`node:sqlite`) proves atomicity (a forced mid-txn failure rolls back the entries row), rollback+rethrow,
   and that delete cascades to entry_activities/entry_media with FK ON. Unit tests inject the write connection
   (`__setWriteConnectionForTests(db)`) so `txn === db` and statements land on the asserted mock.
3. Reads THROW on failure (no `return []`) so a component can show a recoverable "Couldn't load" + retry,
   never the EmptyState. Writes surface failures to the user (`Alert`) and preserve state (keep the modal
   open / the row on screen). Home falsy-zero: `today?.mood ?? null` and a `null` average sentinel (extracted
   to the testable `transforms/homeSummary.ts`).

**Meta**: a passing test over a no-op mock is not verification. When a fix's mechanism lives in a 3rd-party
API's contract (here: "run statements on the `txn` arg"), assert the mechanism against a real engine, and
add a class-level invariant so the whole category can't regress.

**Date**: 2026-07-13

## 2026-07-05: The `expo-sqlite` jest mock is a NO-OP stub — jest can't verify actual SQL behavior; use a `node:sqlite` integration test

**Mistake/gap**: Building the Timeline search+filter (a `WHERE` with `LIKE ? ESCAPE`, a correlated `EXISTS` on activity names, `mood BETWEEN`, spliced into the paged CTE), I wanted to prove the query actually FILTERS correctly — but `__mocks__/expo-sqlite.ts` is a 19-line stub whose `getAllAsync` is `jest.fn().mockResolvedValue([])`. Every db-layer test (`entries.test.ts`, `database.test.ts`, …) `jest.mock('expo-sqlite')`, so they exercise the JS AROUND the query, never the SQL itself. A green `tsc + jest` says NOTHING about whether a query returns the right rows. The usual real-run check — Expo Go on the Pixel — was also unavailable (a second live Claude session was concurrently driving the same physical device via astra-adb/uiautomator; `UiAutomationService … already registered!` conflict + foreground stolen by a Nudge test → only 1/7 device checks completed).

**Rule**: To verify DB-layer SQL deterministically (no device, no emulator, no new dependency), write a jest **integration test against Node's built-in `node:sqlite`** (Node ≥ 22.5; CI is Node 22, laptop 24): create the real schema, seed known rows, import the REAL query-builder (e.g. `buildEntryFilter`), run the ACTUAL query string (mirror the component's CTE, keeping the `${where && 'WHERE '+where}` splice + `[...params, LIMIT, OFFSET]` bind order), assert the returned ids. Guard the suite with `try { require('node:sqlite') } catch → describe.skip` so it never breaks an env without it. Reference impl: `__tests__/entryFilter.integration.test.ts` (8 cases: notes/activity/NULL-notes/case-insensitive/`%`-escape/mood-bands/combined/ordering). This is strictly stronger than a string-shape unit test — it catches alias-scope, param-order, and ESCAPE bugs the stub mock and a passing `tsc` both miss. Keep `entryFilter.test.ts` too (locks the emitted WHERE string; the integration test proves that string executes).

**Meta**: verify the crown-jewel data path against a REAL engine, not a stub that returns `[]`. When the device is contended, don't fabricate a pass and don't just trust the mock — reach for `node:sqlite`.

**Date**: 2026-07-05

## 2026-06-26: Home blanked after adding a mood (only an app restart fixed it) -- non-exclusive SQLite transactions race the focus-refresh

**Mistake**: Every runtime WRITE path used expo-sqlite's `db.withTransactionAsync(...)`, which is NON-exclusive: per the official docs, any async query that runs while the transaction is active is swept into it, and on the single shared connection a write's BEGIN/COMMIT can interleave with the focus-driven reads that fire on every `refetchEntries()`. After adding a mood, Home's reads came back empty and the cards reverted to their empty-states ("all the homepage things disappear"), stuck until the app reopened the DB (a fresh process == clean connection -- which is why the bug was data-NON-deterministic and only a restart cleared it). `lifecycle.ts:155` already used the safe `withExclusiveTransactionAsync` but the add/edit paths did not. There was also NO error boundary anywhere, so any render-throw white-screens a whole screen until restart (3 prior incidents in this file).

**Rule**:
1. Runtime WRITES (`addMoodEntry`, activities delete/reorder, groups delete, data-export import, DBViewer edit, generateData) MUST use `db.withExclusiveTransactionAsync`. Enforced by `__tests__/exclusiveTransactions.test.ts` (class-level invariant: no non-exclusive `withTransactionAsync(` in the runtime db modules; each write module opens >=1 exclusive txn). Proven in both revert directions.
2. READS get NO transaction. Over-applying exclusive to a READ (`getMoodEntries`: `SELECT *` plus a per-entry `Promise.all` of sub-reads) held the exclusive lock across ~510 serialized queries on a 255-entry DB = a ~3.2s main-thread block (`Choreographer: Skipped 191 frames!`). A list read needs neither exclusivity nor a transaction; the focus-refresh re-reads anyway.
3. Every data screen exports a recoverable `ErrorBoundary` (`components/ScreenErrorFallback.tsx`, "Try again" -> `retry`) so a render-throw is recoverable inline, not blank-until-restart. Attach at SCREEN level (inside `SettingsProvider`) -- a layout-level boundary renders OUTSIDE its own providers and crashes on `useThemeColors()`.
4. Async loaders consumed by `useDataRefresh` need an out-of-order guard (`hooks/useLatestRun.ts`) so a slow stale reload can't clobber fresh data (applied to Home `fetchData`).

**Verified**: v2.3.4 release APK on the Pixel 3 (data survived the v2.3.1 -> v2.3.4 `adb install -r` update path), Home never blanks across adds + tab-switch stress + background/foreground.

**Follow-ups**:
- **Timeline can blank under aggressive rapid tab-switching** -- **FIXED 2026-06-27 (ships in 2.3.5, NOT in the in-review v2.3.4)**. Root cause confirmed in-code: `DBViewer`'s `loadInitialData` (and `loadMoreData`) is an uncancelled async loader driven by `useDataRefresh` with no recency guard -- the same race class as Home's old `fetchData`, but it never got the latch. Two overlapping loads resolve in either order; a stale run resolving last overwrites fresh state, and when its read came back short/empty the list blanks (`sections=[]` -> `<EmptyState/>`) until remount. (`getMoodEntries` was correctly ruled out as DEAD CODE -- not the cause.) Fix: applied `hooks/useLatestRun.ts` to BOTH DBViewer loaders (mirrors Home `fetchData`) so a stale run can never clobber a fresher one. Regression test `__tests__/dbViewerLoadRace.test.tsx` forces the out-of-order resolution deterministically and was verified RED before the fix; full suite 605/605 green. Still owes the one consolidated on-device QA pass when 2.3.5 is built (rapid tab-switch Home<->Timeline with many entries -> list never blanks).
- **Home does not update the new entry IMMEDIATELY in-place** after Submit on the already-focused Home tab (shows stale "No entry yet" for a few seconds; corrects on next focus / tab return). Mild, pre-existing, self-healing -- NOT the catastrophic blank. The refreshCount-bump-while-focused path may not re-run `fetchData` promptly.

**Date**: 2026-06-26

## 2026-06-16: Local `node_modules` is missing test-only deps — judge the GATE by DELTA, not absolute pass
**Context**: A clean v2.3.1 working tree already produces **26 `tsc` errors** and **17 jest suites that
"fail to run"** locally. Every one is a missing-module error (`@testing-library/react-native`,
`expo-file-system/legacy`, `react-native-sortables`) — i.e. the local install lacks some dev/legacy deps;
they resolve in CI (`release-apk.yml` / `release.sh` do a full `npm ci`). The actual unit tests all PASS.
**Rule**: Don't panic at the 26 tsc errors / 17 failing suites — they are a pre-existing ENV gap. Gate your
change by the DELTA: stash your edits, capture the baseline `tsc` error count + `jest` "Tests: N passed" line,
then confirm (a) zero new tsc errors mention YOUR files and (b) the jest pass count only grew. Run your own
suite directly (`npx jest <yourSuite>`) to prove your tests are green.
**Date**: 2026-06-16

> **v1.2.3 SHIPPED (2026-06-12)** via a NEW free GitHub Actions CI lane (the modal->overlay
> touch fix). Release: https://github.com/Antimatter543/mood-tracker/releases/tag/v1.2.3 —
> signed `SoulSync-1.2.3.apk`, cert-parity == v1.2.2 (verified), update-path tested on the Pixel
> (`adb install -r` over v1.2.2, no INSTALL_FAILED_UPDATE_INCOMPATIBLE), and the previously-DEAD
> mood-picker swipe + activity form drive cleanly on the release build. EAS quota was exhausted
> until 2026-07-01, so we built on CI instead (see "GitHub Actions release lane" below). The repo
> invariant held throughout (tag == app.json 1.2.3 == APK versionName 1.2.3 == release asset).

> **v2.0.0 SHIPPED (2026-06-12)** — the Expo **SDK 52→56** platform upgrade (RN 0.76→0.85, React
> 19.2.3, TS 6.0, Reanimated 4, RTR→RNTL, react-navigation deps dropped). Built+released on the SAME
> free CI lane (tag push → signed `SoulSync-2.0.0.apk` → GitHub Release). Full device QA on the Pixel
> 3 passed: cert parity `db328ae9…c4e02ab`, **data-survival update-path verified TWICE** (`adb install
> -r` SDK-56 over v1.2.3, then v2.0.0 over that — both `Success`, zero data loss, 3 entries intact
> through the whole chain), **chart-kit renders fine on RN 0.85/new-arch** (the one open risk — line +
> bar + heatmap + distribution all draw; gifted-charts swap NOT needed), all 5 themes + edge-to-edge
> clean (corner pixels = theme bg, not white), **expo-notifications 56.0.17 fires on the R8 build**
> (notification rendered in the shade; receiver class + channel + alarm all survive minification).
> Release: https://github.com/Antimatter543/mood-tracker/releases/tag/v2.0.0. Endgame detail +
> the per-check QA table: `frontend/docs/sdk56-endgame-notes.md`.

## 2026-06-13: Edge-to-edge bottom safe-area + keyboard — two non-obvious gotchas (v2.3.1)
**Context**: This app is unconditionally edge-to-edge (Expo SDK 56 / RN 0.85 / targetSdk 36).
Owner reported (a) the app "doesn't respect the bottom of the phone" (tab bar flush UNDER the
Android nav buttons; FAB overlapping them) and (b) the keyboard covered the entry-form notes input.

**Gotcha 1 — a FIXED `tabBarStyle.height` SUPPRESSES react-navigation's bottom-inset padding.**
expo-router's BottomTabBar (`node_modules/expo-router/.../bottom-tabs/views/BottomTabBar.js`
`getTabBarHeight`) normally adds `insets.bottom` to its DEFAULT height + paddingBottom — BUT it
short-circuits: `const customHeight = 'height' in flattenedStyle ? flattenedStyle.height : undefined;
if (customHeight != null) return customHeight;`. So our fixed `height: 64` returned verbatim, the
`+ insets.bottom` was bypassed, and on a 3-button-nav Pixel (inset ≈ 48dp) the bar sat flush under
the nav buttons. **Rule**: when you OVERRIDE the tab bar `height`, you OWN the inset — compute
`height = BASE + insets.bottom` AND `paddingBottom = BASE_PAD + insets.bottom` (so the icon/label
band keeps its visual height and the bar only GROWS downward into the system-nav region). Same for
the FAB (`bottom = GAP + insets.bottom`) and any absolute bottom-anchored element. NEVER hardcode the
inset (3-button ≈ 48dp, gesture ≈ 24dp, 0 on no-inset displays) — read `useSafeAreaInsets().bottom`.
The tab-bar style math lives in the UI-free `lib/tabBarStyle.ts` (`buildTabBarStyle`) so it's
jest-testable without importing the route module (which drags expo-router's untranspilable ESM
`standard-navigation` into jest — importing `app/(tabs)/_layout.tsx` in a test FAILS).

**Gotcha 2 — keyboard occlusion under edge-to-edge took THREE attempts; the trap was the height SOURCE,
not the padding architecture.** This is the load-bearing lesson — read it before touching keyboard code.

- **Attempt 1 (FAILED on release APK): `KeyboardAvoidingView`.** Followed Expo's guide
  (docs.expo.dev/guides/keyboard-handling): KAV with `behavior={Platform.OS === 'ios' ? 'padding' : undefined}`.
  Passed jest + Expo Go, FAILED on the release APK (Pixel 3, Android 12, edge-to-edge, 3-button nav,
  `decorFitsSystemWindows=false`): the Notes EditText stayed at its no-keyboard bounds [55,1435][1025,1710],
  fully BEHIND the keyboard; the ScrollView stayed full-height with the keyboard up. Under enforced
  edge-to-edge `adjustResize` no longer resizes the window, so a KAV with `behavior=undefined` is a NO-OP
  (and even an ACTIVE KAV only resizes the container — it won't PAN a ScrollView to the focused field).
  `softwareKeyboardLayoutMode: "resize"` in app.json is necessary-but-insufficient for the same reason.
  (Also note: KAV's 'padding' case does `StyleSheet.compose(style, {paddingBottom: <kbHeight>})`, so a
  static `paddingBottom` set on the KAV itself gets CLOBBERED — keep static padding on an inner View.)
- **Attempt 2 (FAILED, identical bounds): right architecture, DEAD height source.** Replaced the KAV with
  the correct deterministic structure — pad the scroll container's `contentContainer.paddingBottom +=
  keyboardHeight` (gives physical scroll RANGE; without it content fits the window exactly so there's
  nothing to scroll) + `scrollToEnd` on Notes focus — BUT fed it `keyboardHeight` from RN's JS
  `Keyboard.addListener('keyboardDidShow')`. **That source returns 0 under Android edge-to-edge**: RN
  derives the Android keyboard height from the window-RESIZE delta, and the window never resizes under
  edge-to-edge, so the event reports height 0. Padding by 0 = zero movement (corroborated: the centered
  activity dialog padded by an "804px" keyboard barely moved). The padding/scroll architecture was 100%
  correct; only the number flowing into it was dead.
- **Attempt 3 (the fix): keep the architecture, swap the height SOURCE to `useAnimatedKeyboard`.** The
  correct edge-to-edge height source is Android's native `WindowInsetsAnimation` callback, which
  reanimated 4.3.1 (ALREADY a dep, bundled in Expo Go → no new native dep, dev loop intact) exposes via
  `useAnimatedKeyboard()`. It returns `{ height: SharedValue<number>, state: SharedValue<KeyboardState> }`
  on the UI thread. `hooks/useKeyboardHeight.ts` now wraps it and bridges height→JS state via
  `useAnimatedReaction(() => Math.round(keyboard.height.value), (cur,prev)=>{ if(cur!==prev) runOnJS(setHeight)(cur); })`,
  so EVERY existing consumer (EntryForm contentContainer padding, OverlayModal card-layer / fullScreen
  padding, the Notes scrollToEnd-on-focus + keyboard-rise effect) keeps consuming a plain number,
  unchanged. (Hook is `@deprecated` in favour of `react-native-keyboard-controller` — a native module not
  in Expo Go — so the built-in hook is the correct in-budget choice.)
- **CRITICAL edge-to-edge options (prescribed, NOT guessed)** — the native math in
  `node_modules/react-native-reanimated/android/.../keyboard/Keyboard.java updateHeight`:
  `keyboardHeight = ime.bottom - (isNavigationBarTranslucent ? 0 : systemBar.bottom)`. Our app is
  UNCONDITIONAL edge-to-edge (both system bars drawn behind), so pass **BOTH** translucent flags `true`:
  `useAnimatedKeyboard({ isStatusBarTranslucentAndroid: true, isNavigationBarTranslucentAndroid: true })`.
  `true` → the FULL keyboard height from the screen bottom (~804 on the Pixel 3, exactly what we pad by);
  `false` → the nav-bar inset (~48dp) is wrongly SUBTRACTED, under-reporting the height. (Docs:
  translucent=true → margin 0; status-bar-translucent=true → top margin 0.)

**Rule**: For keyboard-over-input on an edge-to-edge Expo app, do NOT use `KeyboardAvoidingView` or RN's
`Keyboard` JS events (both dead on Android edge-to-edge). Get the height from reanimated
`useAnimatedKeyboard` with BOTH `*TranslucentAndroid` flags `true`, pad the scroll container's
contentContainer by it (real scroll range), and scrollToEnd / scroll-the-field-into-view on focus +
keyboard-rise. Do NOT add `react-native-keyboard-controller` (native, not in Expo Go → breaks the dev loop).
**Verify keyboard behavior on the RELEASE-shape APK, NEVER Go/jest** — Expo Go's host app has a different
`windowSoftInputMode` and jest has no live keyboard, so BOTH gave a false PASS on the two broken versions.
A live on-screen `kb:<height>` debug readout (gated by a `DEBUG_KB` const) makes the next QA decisive:
`kb:0` = source still dead, `kb:~300-800` + field lifts = ship.

**Demo data for release builds (no `__DEV__` seed button)**: `scripts/make-demo-data.js`
(`node scripts/make-demo-data.js > /tmp/x.json`) emits SoulSync export-format v2 JSON loadable via
Settings → Import Data on ANY build. Generation is a pure exported `generateDemoData({today,days,seed})`
(mulberry32 PRNG → reproducible); CLI is a thin wrapper. Round-trip test feeds the output through the
REAL `importDatabaseData` over a mock DB. Key schema facts: importer requires `{version, data}`; entries
go in with their own ids (`INSERT INTO entries (id, ...)`; a restore REPLACES the data since 2026-12-04); activities reference comma-joined
`activity_ids` mapped to seeded rows by `(name, group_id)` — so include the default activities/groups
(mirrored from `components/seedData.ts`, AUTOINCREMENT ids 1..N in group order). Dates pinned to LOCAL
NOON so the local-day key (`localDateString`) is timezone-robust. Photos OMITTED (export carries
file-path refs only, broken on a new device).

**On-device verification deferred to QA** (jest has no live keyboard / real insets): the v2.3.1 KEYBOARD
re-fix MUST be re-verified on the release APK — focus Notes → field + typed text visible above the
keyboard, form scrolls with the keyboard up, same for the activity-name edit field. (Task 1 bottom insets
+ Task 3 demo data already PASSED release-APK QA; only the keyboard re-fix is outstanding.)
**Date**: 2026-06-13

## 2026-06-13: Keep icon/data registries UI-free so lightweight consumers (+ their tests) don't transitively import reanimated
**Mistake/friction**: The icon catalog + family map + icon types lived INSIDE `IconPicker.tsx`,
which imports `OverlayModal` -> `react-native-reanimated`. Reanimated initialises the native
worklets runtime at module-eval, which THROWS under jest. So every lightweight consumer that
only needed the family map (ActivityRow, the new shared `activityIcon`, ActivityReorder,
`components/types`) transitively pulled reanimated, and any test importing them had to
`jest.mock('react-native-reanimated', ...)` — and when one suite forgot the shim, it poisoned
OTHER suites running in the same worker (iconCatalog passed alone but failed when a sibling
unmocked-reanimated suite ran first). Symptom: `new WorkletsErrorConstructor ... NativeWorklets`
at an import line, intermittent based on suite order.
**Rule**: Data + registries (catalogs, family->component maps, types, pure config) belong in a
UI-FREE module (`components/iconRegistry.ts`) with ZERO modal/reanimated/animation imports. The
heavy UI component (the picker) re-exports them for back-compat, but lightweight renderers and
tests import from the registry directly — no reanimated in their graph, no per-test shim. The
single shared glyph renderer is `components/activityIcon.tsx` (`ActivityIcon`, takes
`iconName`+`iconFamily` strings, not a full Activity), used by Timeline + Home so mood/activity
glyphs map identically app-wide. General principle: a module's import graph is part of its API —
a "just a constant" import that drags a native runtime into jest is a layering bug; fix the
layering, don't paper it with mocks.
**Date**: 2026-06-13

## 2026-06-13: Custom SVG charts > chart-kit — measure width via onLayout, put path math in a tested pure transform
**Context**: Replaced react-native-chart-kit's `LineChart` on Home with our own
`components/visualisations/MoodWeekChart.tsx` (react-native-svg, already a direct dep). chart-kit
was the unpolished piece (cramped y-axis, bezier overshoot beyond the data range, clipped end
dots, red dots for interpolated points reading as "error days"). Durable patterns for the next
chart we build:
- **Width via `onLayout` measurement, NOT `SCREEN_WIDTH - padding` guessing.** The measured
  card-content width is theme/orientation robust and never clips end dots. Gate the SVG render on
  `width > 0` (mirrors ActivityCorrelationChart). In jest the `onLayout` never auto-fires, so a
  width-gated chart renders nothing until you `await act(async () => fireEvent(node,'layout',{
  nativeEvent:{layout:{width,height,x,y}}}))` — give the wrap a `testID` to target it.
- **ALL path math in a pure transform** (`transforms/chartGeometry.ts`, zero React/svg imports)
  so it's exhaustively jest-tested: mapping orientation (mood 0->bottom, 10->top), even index
  spread, the **no-overshoot invariant** (every path y within the real-points y-range — straight
  segments guarantee this; a sampling test proves it), and the edge shapes (empty / single point
  / all-same / leading+trailing null / interior gap / all null / NaN-as-missing / degenerate
  dims never NaN). The SVG component is then a thin renderer.
- **Missing data must read as ABSENCE, never alarm**: real points = solid dots colored by the
  canonical `moodColor` ramp (consistent with timeline/heatmap); missing days get NO dot and the
  line is DASHED across an interior gap (not a red dot). Reuse `moodColor.ts` for chart dot color
  so mood color is one authority app-wide.
- Straight segments (not bezier) for the line — they CANNOT overshoot and read clean/systematic.
  Scope was Home only; Stats/Insights still use chart-kit (a later batch), but MoodWeekChart is
  built reusable so they can adopt it.
- **Shared "Overview" tile primitive** `components/StatTile.tsx` (36px accent chip + 18/700 value
  + 12 muted label) now backs BOTH the Stats StatSummaryCard grid and Home's monthly-overview —
  one systematic component, not two hand-rolled grids. (NEEDS on-device QA: see below.)
**Date**: 2026-06-13

## 2026-06-13: SQL must NEVER day-bucket a stored timestamp — JS owns day-keying via localDateString; pin jest to a non-UTC TZ
**Mistake**: Entries store as UTC ISO instants (correct), and the DatePicker normalises a
backdated entry to LOCAL midnight (correct: Thursday 00:00 AEST = Wednesday 14:00 UTC). But the
visualisation SQL bucketed days with `date(date)` / `GROUP BY date(date)` / `strftime('%w', date)`,
and SQLite's `date()`/`strftime()` run in UTC. So for ANY UTC+N user, every entry between local
00:00 and local N:00 — which includes EVERY backdated entry — mis-bucketed to the PREVIOUS day:
the Home chart's green dot landed a day early, the streak dropped (Anti: "streak says 1 instead of
2"), and the heatmap/calendar/insights all mis-placed it. The bug was INVISIBLE to 416 passing
tests because (a) the SQL strings never EXECUTE under jest, and (b) jest ran in the machine's TZ
with no pin — almost always UTC, where local==UTC and the bug can't reproduce.
**Rule** (DOCTRINE — enforced by `__tests__/queriesNoDateBucketing.test.ts`, a class-level
invariant): SQL does exactly two things — (a) RANGE-FILTER on the stored instant with
parameterised UTC ISO bounds (`WHERE date BETWEEN ?start AND ?end`, bounds from
`startOfLocalDay`/`endOfLocalDay`/`computeWindow` in JS), and (b) return the RAW `date` instant.
SQL must NEVER call `date()`/`strftime()` on a stored timestamp to group/key/extract-DOW. ALL "which
local day is this entry on" logic goes through `localDateString` — wrapped by the ONE transform
`components/visualisations/transforms/dailyAverages.ts` (`aggregateDailyAverages` / `dailyAverageRows`
/ `dailyAverageMap` / `bestDayLocal`). Day-of-week is derived in JS too (`aggregateDowRows`), and
activity-correlation day-keying (`aggregateActivityCorrelation`). Do NOT "fix" this with SQLite's
`'localtime'` modifier — it works on-device but is untestable under jest and creates a SECOND TZ
authority. The invariant test scans every exported SQL string in queries.ts + every visualisation
source file (comments stripped, JS `new Date(` excluded) for `date(date)` / `strftime(...date...)`
and fails the build if one reappears — so move any inline screen SQL into queries.ts as a named
export (did this for Home's monthStats -> `MONTHLY_DAILY_AVERAGES` and `_layout`'s reminder feed ->
`RECENT_ENTRY_DATES`) so the invariant covers it.
**Testing rule (load-bearing)**: jest is pinned to a non-UTC TZ via `jest.tz.js`
(`process.env.TZ='Australia/Brisbane'`, UTC+10 no DST) as the FIRST entry in package.json
`jest.setupFiles` (before jest.setup.ts, so TZ is set before any Date is touched).
`__tests__/timezonePin.test.ts` asserts the offset is -600 so the pin can't silently drop. Any new
TZ-sensitive logic gets a regression test that would FAIL under UTC keying (proven here by a
temporary revert: flipping `aggregateDailyAverages` back to `toISOString().slice(0,10)` made 13
assertions fail). The reported bug's exact regression lives in
`__tests__/timezoneDayKeying.regression.test.ts`. Construct local-day instants with
`new Date(2026, 5, 11).toISOString()` (NOT a UTC ISO literal) so the local-vs-UTC distinction is
real under the pin. The READ CONTRACT in `databases/dateHelpers.ts` documents the doctrine.
**Date**: 2026-06-13

## 2026-06-13: The Yoga shrink-wrap law has now bitten THREE times — treat every % / stretch child as suspect until its parent's width chain is verified
**Mistake(s)**: (1) v2.1.0: OverlayModal's styleless `<Pressable>` shrink-wrapped → dialog `width:'94%'`
rendered at ~49% (entry below). (2) v2.2.0: EntryPhotos' single-photo hero `Image width:'100%'` resolved
against an unsized `<Pressable>` wrapper → ~40%-wide portrait box instead of full-width hero. (3) v2.2.0:
EntryCard passed `flexDirection:'row'` via `Card`'s `style` prop — but `Card` styles its OUTER container
and renders children inside its own inner `<View>` (column) → the in-flow 4px accent bar collapsed to a
4px-TALL invisible sliver.
**Rule**: Two laws, check both whenever a size "mysteriously" shrinks:
- **%-width/stretch resolves against the DIRECT parent.** Any `width:'100%'`/percentage child inside a
wrapper you didn't explicitly size (especially a bare `<Pressable>`/`<View>` between a flex parent and the
sized child) → give the wrapper `alignSelf:'stretch'` or absolute-fill, or remove it. Grep candidates:
`width: '100%'` and `%'` near `Pressable`.
- **Shared wrapper components are composition-opaque.** `Card`-style components apply your `style` prop to
their OUTER box while your children land in an INNER wrapper — layout styles (flexDirection, alignItems)
passed through `style` never reach your children's real parent. Read the wrapper's source before styling
through it; for edge-decorations (accent bars) prefer `position:'absolute'` + the wrapper's own
`overflow:'hidden'` clipping.
On-device screenshot is the only reliable verifier — all three shipped past tsc/jest and were caught by eyes.
**Date**: 2026-06-13

## 2026-06-13: Data refresh must be FOCUS-aware, not just a refreshCount counter (frozen blurred tabs)
**Mistake**: Every data-reading screen reloaded via `useEffect(() => load(), [db, refreshCount])`.
Adding an entry bumped `refreshCount` but the timeline/stats stayed STALE until a full app reopen.
Root cause: expo-router v6 bottom-tabs (SDK-56 forked react-navigation) FREEZE blurred tabs —
`BottomTabView.js:202` wraps each inactive tab in `<MaybeScreen shouldFreeze={activityState===STATE_INACTIVE && !isPreloaded}>` → react-native-screens `<Screen>` → react-freeze `<Freeze>`. A frozen
subtree is SUSPENDED, so React never runs its effects. A `refreshCount` bump while a screen is blurred
is invisible to that screen's reload effect.
**Rule**: Read data through `hooks/useDataRefresh(load, extraDeps)` (wraps expo-router's `useFocusEffect`).
It reloads on every FOCUS gain (navigating to a tab always refetches — no reopen) AND re-runs while
focused when `refreshCount`/extraDeps change (live in-focus updates). Verified against
`expo-router/build/useFocusEffect.js`: it resolves the NEAREST route's focus, so chart cards nested in a
tab screen correctly refetch on that tab's focus; it forwards a returned cleanup on blur/unmount and
swallows async Promises (the hook matches that contract). KEEP `refreshCount`/`refetchEntries` — writers
bump it, the hook consumes it. Put `db` + any timeframe/prop in `extraDeps`. NEVER add a new
`useEffect([db, refreshCount])` data-load — use the hook. Tests: `__tests__/useDataRefresh.test.tsx`.
**Corollary (DBViewer)**: a modal/edit form whose mount sits BELOW an `if (isLoading) return` /
`if (empty) return` gets UNMOUNTED when a focus refetch flips `isLoading` — destroying the user's draft.
Render such overlays UNCONDITIONALLY (loading/empty/list chosen inline, form always mounted), and show the
full-screen spinner only on the INITIAL load (keep the stale list visible on refetch — no spinner flash).
Guard: `__tests__/dbViewerEntryFormMount.test.tsx`.
**Date**: 2026-06-13

## 2026-06-13: Icon catalog + seed icons need a glyphmap-validation test (invalid names render "?")
**Mistake**: `IconPicker.tsx` `ICON_CATEGORIES` carried names that don't exist in their family's glyphmap
(`refresh`/Feather, `brain-freeze` + `guitar`/MaterialCommunityIcons) → console warns + fallback "?"
glyph. Separately, line-8 imported `FontAwesome6` from `@expo/vector-icons/MaterialCommunityIcons`, so the
seeded "Okay Sleep" activity (`icon_family:'FontAwesome6', icon_name:'bed'`, persisted by
`databases/migrations.ts` `updateV1ActivitiesToV2`) rendered a fallback glyph.
**Rule**: Every catalog/seed icon name MUST exist in its family's glyphmap at
`node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons/glyphmaps/<Family>.json` (FA6 uses
`FontAwesome6Free.json`; the FA6 import must be the REAL `@expo/vector-icons/FontAwesome6`, NOT MCI — a
migrated DB can reference the FA6 family, so fix the import, don't drop the family). `__tests__/iconCatalog.test.ts`
asserts the whole catalog + all seeds against the glyphmaps — a CLASS-LEVEL invariant test (validate every
icon, not one) that permanently blocks invalid-icon regressions. When adding an icon, run that test.
**Date**: 2026-06-13

## 2026-06-12: OverlayModal dialog width collapse + Expo-Go boots crash on the notifications native import

Two gotchas hit while fixing the Edit-Activity device-QA batch on `qol/v2.1.0`.

**1) A %-width dialog card collapsed to ~49% because a STYLELESS `<Pressable>` shrink-wrapped it.**
`components/OverlayModal.tsx` (dialog variant) used to render the centered card as
`<Pressable backdrop flex:1 center><Pressable onPress={noop}>{children}</Pressable></Pressable>`.
The inner no-op `<Pressable>` had NO style → `width: auto` → under the backdrop's `alignItems:
'center'` it shrink-wraps to its content. A child card sized `width: '94%'` (ActivityEditModal's
`modalContent`) then resolves that `94%` against the shrink-wrapped Pressable, not the screen — Yoga
settles at a fixed point of ~49% of screen width (measured 530px on the 1080px Pixel). The buttons
inside (`flex:1`) then truncated to "Delet"/"Updat". **Rule:** a `%`-width view must have an ancestor
with a CONCRETE width as its basis; never let a styleless `auto`-width node sit between the centering
container and a `%`-sized card. Fix that ships: split into a full-screen **backdrop** Pressable +
a sibling full-screen **`box-none` card layer** (`justifyContent/alignItems:center`) so the card's
`%` resolves against the real screen width (→94%); the no-op tap-swallow Pressable is
`alignSelf:'stretch'` (full width, does NOT shrink-wrap) so card-padding taps are still swallowed
while top/bottom-margin taps fall through to close. All 3 dialog consumers (ActivityEditModal 94%,
Add/Group modals 90%) inherit the fix and each resolve their own declared %. **Verify card width
on-device by isolating the DIALOG node** (y-extent ~199..966, width 800–1080) — the hub/Home cards
behind the modal are 970px (`marginHorizontal`) and will mask the real modal node if you just grep
the widest node.

**2) The app WHITE-SCREENS at splash in Expo Go (Android) because `lib/notifications.ts` did a bare
top-level `import * as Notifications from 'expo-notifications'`.** Expo Go strips expo-notifications'
native module on Android (since SDK 53), so that import THROWS at module-eval. Because
`app/(tabs)/_layout.tsx:16` imports `lib/notifications`, the throw aborts the ROUTE module's
evaluation → its default export is undefined → expo-router crashes reading `.ErrorBoundary` off
undefined → stuck on the splash, no UI. This is the real reason "Expo Go can't run this app" beyond
the old SDK-mismatch note. **Fix:** load expo-notifications LAZILY via a guarded `getNotifications()`
(try/catch `require`, cached, returns null when absent) and make every public fn no-op/default when
null — mirrors the already-guarded `react-native-haptic-feedback`. On a dev-client/release build the
module is present and behaves exactly as before (the v2.0.0 R8 notification-fire test still holds).
After this, Go boots fully and the overlays drive via adb. The remaining LogBox warning in Go
("push notifications… removed from Expo Go") is the caught warning — non-fatal. **Rule:** NEVER do a
bare top-level import of an optional native module that Expo Go strips, anywhere in the route-module
import graph — one such import white-screens the whole app. Guard it (lazy require + null no-op).

**Date**: 2026-06-12

## 2026-06-12: A Sortable.Grid chip can't ALSO host a long-press-to-edit — give edit its own door

**Mistake**: After wrapping the activity chips in `react-native-sortables` `Sortable.Grid`
(`dragActivationDelay={300}`), the chip's `Pressable onLongPress` (`delayLongPress={500}`) that
opened the edit modal became UNREACHABLE on a real finger — the drag gesture activates at 300ms at
the RNGH/worklet layer and cancels the Pressable long-press. Hold-duration can't discriminate
edit-vs-drag on the same element: the shorter timer eats the other.

**Rule**: On this grid, **drag owns reorder; editing gets a SEPARATE, explicit path** — the group
"..." popover -> "Edit Activities" hub (`components/forms/ActivityReorder.tsx`), where each row taps
to open `ActivityEditModal` (which already holds BOTH Update and Delete, so deletion stays
reachable). Do NOT try to restore a chip long-press via `react-native-sortables`' `Sortable.Touchable`:
it exists (`onTap/onDoubleTap/onLongPress/onTouchesDown/Up`, `failDistance` default 10, `gestureMode`
default `exclusive`) and composes each gesture `simultaneousWithExternalGesture(itemDragGesture)`, so
its `onLongPress` fires SIMULTANEOUSLY with the drag's own activation -> the edit modal pops mid-drag
= worse than the original bug. `onTap` is the only clean one, but tap is already owned by
toggle-selection on this grid. There is no grid-level `onItemPress`/stationary-hold-and-release
callback. (v1.9.4 — re-check the dist/typescript types if the lib is bumped.)

**Date**: 2026-06-12

## 2026-06-12: SDK-56 endgame device-QA gotchas (carries forward to every future on-device pass)

**Mistake / friction encountered during the v2.0.0 endgame device QA, and how to avoid it:**

1. **uiautomator dump coords are DEVICE resolution (1080×2160), NOT the downscaled screenshot.**
   The `adb exec-out screencap` PNG is ~500px wide; tapping at screenshot coords misses. ALWAYS get
   tap targets from `uiautomator dump` bounds (e.g. the FAB "Add mood entry" is at device-center
   ~(937,1841) on Home, not the ~(432,791) the screenshot suggests). The floating-tab-bar centers are
   at **y≈2011** (Home 108 / Stats 324 / Timeline 540 / Insights 756 / Settings 972). The FAB y SHIFTS
   per screen (1841 on Home, 1709 on the activity step) — re-dump, don't reuse a stale y.

2. **The Settings layout SHIFTS when a non-System theme is selected** (the "Dark Theme" toggle row is
   hidden with the note "The Dark Theme toggle is hidden because you've selected a specific theme"),
   so the App-Theme select value moves from y≈1002 (System Default) up to y≈790 (explicit theme).
   Re-dump after every theme change before tapping. The 5 themes drive cleanly via the overlay theme
   picker (System Default / Light / Dark / Cherry Blossom / Midnight Blue / Forest → Close).

3. **The native Android TimePickerDialog (Reminder Time) is hostile to synthetic `adb input text`** —
   keyboard-entry mode kept dismissing the dialog. The reliable path is the **analog clock face**:
   tap PM → tap the hour number on the ring → it auto-advances to minute mode → tap the minute tick →
   tap OK. (Clock numbers + minute ticks are at fixed ring positions; get them from the dump.) `adb`
   CANNOT set the system clock on this production device (`adbd cannot run as root in production
   builds`), so you cannot fast-forward to a scheduled time — instead set the reminder a few minutes
   ahead of the real device clock and wait (the wait is fine).

4. **Notification R8-survival has FOUR independent proofs** (use them; don't rely only on the visual):
   `adb shell dumpsys package … | grep Receiver` shows
   `expo.modules.notifications.service.NotificationsService` un-obfuscated (class not stripped);
   `dumpsys notification | grep <pkg>` shows the `daily-reminder` `NotificationChannel` (color
   `0xff4caf50`); `dumpsys alarm | grep <pkg>` shows the scheduled `RTC_WAKEUP`; and after firing, a
   live `NotificationRecord` with `tag=soulsync-daily-reminder`. All four present = R8 didn't strip it.

5. **Maestro `soulsync-tour.yaml` is BRITTLE on a cold start** — its `assertVisible "Good
   (morning|afternoon|evening)"` raced the JS bundle render and FAILED on a healthy app (the failure
   screenshot showed a fully-rendered Home; a manual dump confirmed "Good afternoon"). It was ALSO
   written for the seeded-50-entries dev build (photo-picker beats don't apply to a release APK). So:
   treat a single Maestro greeting-assert failure as a flow-timing artifact, confirm via `uiautomator
   dump` before calling it a regression. (Cleanup TODO: add a wait/retry before the greeting assert,
   and make the photo beats `optional`.) Manual adb-driven QA covered every beat the tour would.

**Rule**: On-device QA for this app = drive overlays via `uiautomator dump`-derived DEVICE coords
(re-dump per screen, layouts shift); verify notifications via the 4 dumpsys signals not just the
shade; set reminder times via the clock FACE not keyboard entry; and don't trust a lone Maestro
greeting-assert failure — verify against a dump. The data-safety gate is the `adb install -r` (NO
uninstall) update-path test — `Success` + entries visible on Home/Timeline/Stats = migrations
survived. **Date**: 2026-06-12

## 2026-06-12: GitHub Actions release lane — free, EAS-quota-free signed APK builds

**Context**: `.github/workflows/release-apk.yml` builds a SIGNED release APK on a tag push (-> GitHub
Release) or `workflow_dispatch` (-> APK as a run artifact, for branch QA). Born because the EAS free Android
build quota was exhausted until 2026-07-01 and this is a public repo (CI = free + unlimited). Full doc:
`frontend/docs/RELEASING.md` "Two build lanes". Durable gotchas a future session will hit:

1. **Exporting the keystore from EAS = interactive pty, no flag.** `eas credentials -p android` has NO
   non-interactive download flag (RTFM'd: only `-p`). Drive the menu: profile selector (arrow to `preview`)
   -> "Keystore: Manage everything..." (Enter) -> submenu order is `Set up a new` / `Change default` /
   `Download existing keystore` (2x DOWN from default) / `Delete` (NEVER select Set-up or Delete) -> Enter
   -> "Do you want to display the sensitive information? (Y/n)" -> `y`. It writes the `.jks` to CWD as
   `@<account>__<slug>.jks` and PRINTS the keystore password / key alias / key password. A reusable
   text-matching pty driver is at `~/tmp-keystore/download_keystore.py` (reacts to prompts by name, never
   blind arrow-counting; ALWAYS probe the menu read-only first to confirm item order before selecting).
   **EAS downloads into CWD — move the `.jks` OUT of the repo tree immediately** (`*.jks` is NOT in the
   frontend `.gitignore`).

2. **CI signs via `-Pandroid.injected.signing.*`, not a keystore.properties file.** Cleaner for the
   CNG-generated `android/` (gitignored + regenerated by `expo prebuild`): pass
   `-Pandroid.injected.signing.store.file=$RUNNER_TEMP/release.keystore` + `.store.password` + `.key.alias`
   + `.key.password` to `gradlew assembleRelease`. Secrets flow via `env:` into that step only; no `set -x`/echo.

3. **Cert parity is the whole game** (a mismatched signature = can NEVER update over installed builds = user
   data loss). The CI keystore MUST equal the cert that signed the last release. Verify three ways, all must
   match: `keytool -list -v -keystore <jks>`, `apksigner verify --print-certs <deployed.apk>`, and EAS's
   printed "SHA256 Fingerprint". For SoulSync:
   `DB:32:8A:E9:F4:88:16:44:BE:0D:40:30:21:2E:2E:65:09:38:78:F3:5E:71:9D:9D:62:E2:9B:06:3C:4E:02:AB`.
   **`keytool -printcert -jarfile <apk>` prints NOTHING for these APKs** — v2/v3-signed only (no legacy v1
   JAR signature, normal for R8 builds); `apksigner` is authoritative. Android's `dumpsys package ...
   signatures:[hex]` is a truncated 32-bit id, NOT the SHA-256 — to confirm an INSTALLED build's cert,
   `adb pull` its `base.apk` and run apksigner on it.

4. **The config plugins survive CI prebuild.** `withReleaseAbis` (arm-only ABI split via gradle.properties)
   and `expo-build-properties` (R8 minify + resource shrink) are config plugins, so `npx expo prebuild`
   applies them in CI exactly like EAS. Verified: CI APK ~45.5MB (== EAS), `unzip -l | grep lib/` shows ONLY
   `arm64-v8a` + `armeabi-v7a` (zero x86). No need to hand-edit `android/`.

5. **`scripts/*.js` trips eslint `no-undef` on `__dirname`** with eslint-config-expo 8 (it doesn't assume a
   node env for plain `.js`). So `npm run check` (runs `expo lint`) reports 1 ERROR on `scripts/bump-version.js`
   even though the script is correct. PRE-EXISTING + non-blocking: `scripts/release.sh` gates on
   `tsc --noEmit + jest` ONLY (not lint), so a release is unaffected. The `upgrade/sdk-56` branch added a
   `.eslintrc.js` `overrides` node-env block for `scripts/`+`plugins/` `*.js` — backport that to main if the
   lint error becomes annoying.

**Rule**: To release while EAS quota is out, use the CI lane — `tsc + jest` -> `node scripts/bump-version.js`
-> commit `release: vX.Y.Z` -> tag -> `git push origin main --tags` (the tag push builds + releases).
`workflow_dispatch --ref <branch>` builds any branch as an artifact (this is the SDK-56 runbook's
build step now). Keystore lives in EAS + GitHub repo secrets + Bitwarden; verify cert parity with
`apksigner` before trusting any new APK.

**Date**: 2026-06-12

## SDK 52→56 upgrade — TS6, RN 0.85, RNTL 14, react-navigation drop (2026-06-12, branch `upgrade/sdk-56`)

Full hop-4 notes + the July-1 release runbook: `frontend/docs/sdk56-hop4-notes.md`. The durable
gotchas a future session WILL hit:

1. **TypeScript 6.0 dropped `@types/*` auto-discovery.** TS6's `types` defaults to `[]` (was: include
   all `node_modules/@types`). Without an explicit list, every test loses `describe`/`it`/`expect`/
   `jest` (TS2708/TS2593). The fix lives in `tsconfig.json`: `"types": ["jest", "node", "react"]` —
   **load-bearing, do not remove**; add any new ambient-global `@types/*` package to it or tsc won't
   see it. Expo's own types come via `include`, not this array.

2. **RN 0.85 removed `StyleSheet.absoluteFillObject`** (runtime AND types — only `absoluteFill`
   remains, and it IS the spreadable object now). `...StyleSheet.absoluteFillObject` silently spreads
   `undefined` on 0.85 (a real latent bug, not just a type error). Use `...StyleSheet.absoluteFill`.
   Grep for `absoluteFillObject` before assuming it's gone everywhere (was only in IconPicker).

3. **SDK 56 forked react-navigation into expo-router.** doctor 56 FAILS if `@react-navigation/*` are
   direct deps. They were dropped (our source had zero `@react-navigation` imports incl. hidden
   DarkTheme/ThemeProvider/NavigationContainer cases; expo-router 56 uses internal `standard-navigation`).
   Run `npx expo-codemod sdk-56-expo-router-react-navigation-replace .` first (it was a 0-file no-op
   for us). `@types/react-test-renderer` is now transitive via react-native-gesture-handler — harmless.

4. **react-test-renderer → @testing-library/react-native (RNTL 14).** RTR + @types removed; RNTL 14 +
   `test-renderer@^1.2.0` (a peer, list it explicitly) added. RNTL 14 is ASYNC: `render()`/
   `renderHook()` return Promises; `act`/`rerender`/`unmount` are async. `renderHook().result` is a
   ref → `result.current`. For tree queries use `screen.container.queryAll(n => n.type === 'Text')`
   (string type names, NOT the component; and `container` not `root` — root misses descendants). A
   render error is a REJECTED promise: `await expect(render(<Bad/>)).rejects.toThrow(...)`. Only 3
   files ever used a renderer (overlayHost, useEntryDraft, useMoodScale); the other 29 suites don't.

5. **eslint-config-expo 56 bundles react-hooks 7.x (React Compiler rules) as ERRORS.**
   `react-hooks/immutability` (Reanimated `.value =`; hook-capture test helpers) and
   `react-hooks/set-state-in-effect` (prop-to-state sync; async mount data loads) fire on correct
   code. We don't compile with React Compiler → both **downgraded to `warn` in `.eslintrc.js`** (keeps
   the "0 errors" gate). Also there: a `node` env override for `scripts/`+`plugins/` `.js` (config-expo
   56 stopped assuming node env → `__dirname` no-undef). Flat-config migration still deferred.

6. **babel-preset-expo 56 STILL auto-injects `react-native-worklets/plugin`** (logic moved to
   `node_modules/babel-preset-expo/build/configs/expo.js:109` from `build/index.js` at 55). **NEVER
   create a babel.config.js** — and never add `react-native-reanimated/plugin`.

7. **EOVERRIDE on `--fix` every React bump.** `--fix` writes `dependencies` then aborts before
   devDeps+lockfile. Escape hatch: set the printed devDep targets + bump the `overrides` block
   manually, then `rm -rf node_modules package-lock.json && npm install` (node v24.14 / npm 11.9).
   overrides is now react/react-dom **19.2.3**. expo-notifications locked at **56.0.17** (≥56.0.11 R8
   proguard floor — we minify; the notification-fire device test confirms it at runtime).

## Native `<Modal>` touch dispatch is BROKEN on Fabric — use in-tree overlays; old "synthetic-taps-can't-drive-modals = not a bug" doctrine was WRONG (2026-06-12)

**Doctrine reversal (this supersedes every "Synthetic touch CANNOT drive an open
`<Modal>`" / "real finger only" / "not a bug, automation wall" note below — those
are now WRONG and kept only for history).** Anti (real finger) reported the FAB
"add mood" picker as dead TWICE, including after the v1.2.2 GestureHandlerRootView
"fix". A real finger failing identically to synthetic input proves the modal's
touch dispatch is genuinely broken — it was never merely "un-automatable".

**Root cause**: A native `<Modal>` (transparent or opaque) on RN 0.76 Android new
arch (Fabric, `newArchEnabled: true`) renders into a SECOND native window with its
own React/Fabric root. The JS touch dispatcher for that window's root only ever
receives DOWN, never UP/CANCEL (`Got DOWN touch before receiving UP or CANCEL from
last gesture`), so every control inside the modal — ScrollView, Pressable, FlatList
— is inert to a REAL finger. Fixed in later RN versions we can't reach on SDK 52.
GestureHandlerRootView does NOT fix it (the problem is the window boundary, not the
gesture root).

**The fix (shipped v1.2.3)**: stop using native `<Modal>` entirely. Render
modal-like content as an IN-TREE, full-window overlay that stays in the SINGLE
Fabric root, so touch routing never crosses a window boundary.
- `context/OverlayHost.tsx` — `OverlayProvider` + `useOverlay()`. Mounts content as
  the LAST child of the layout view (paints above the floating tab bar).
- `components/OverlayModal.tsx` — drop-in `<Modal>` replacement (centered-dialog
  variant + `fullScreen` variant) with dimmed backdrop, tap-outside-to-close,
  Android hardware-back (`BackHandler`), and a Reanimated `FadeIn`.
- `EntryFormModal` (EntryForm.tsx) renders through the host directly. SettingRow's
  theme dropdown, ActivityEditModal, ActivitySelector add/group, IconPicker, and
  DBViewer's photo viewer all use `OverlayModal`. Public APIs unchanged.

**CRITICAL placement rule**: `OverlayProvider` MUST sit INSIDE the
SQLite/Data/Settings providers (it lives in `app/(tabs)/_layout.tsx` wrapping
`TabNavigator`), NOT at the root `app/_layout.tsx`. Overlay content consumes those
contexts (`useSQLiteContext`, `useSettings`, `useDataContext`); a root-level host is
above them and redboxes `useSQLiteContext must be used within a <SQLiteProvider>`
the moment overlay content touches the DB (caught on-device advancing the form to
step 2 — ActivitySelector). It still renders above the tab bar because its slots
mount after `<Tabs>` in the same parent.

**QA REVERSAL — synthetic input CAN drive these overlays.** Because there is no
second native window, `mCurrentFocus` stays `MainActivity` when an overlay is open,
uiautomator READS the overlay tree, and `adb input swipe`/`tap` DRIVE it. Verified
the whole bug on-device synthetically: FAB -> swipe picker (`Selected: 5`->`10`->`6`,
the exact dead interaction) -> Continue -> activity step -> Submit -> Home shows the
entry; nested IconPicker 3 overlays deep scrolls + selects. So Maestro/adb full-flow
QA of these forms is now valid — the "verify modal interactions with a real finger
only" rule is DEAD. (A native `<Modal>`, if one is ever reintroduced, would still be
un-drivable — but don't reintroduce one; use the overlay.)

**Rule**: NEVER add a native `<Modal>` (from `react-native`) to this app. Use
`OverlayModal` (dialog/fullScreen) or render through `useOverlay()` directly. New
overlay content that needs DB/settings is automatically fine since the host is inside
those providers. Verify on-device with adb/Maestro — synthetic input now works.

**Date**: 2026-06-12

## Empty-state early return BELOW its hooks -> "Rendered more hooks" crash (2026-06-08)

**Mistake**: While adding the Home weekly-chart empty placeholder, the
`if (isWeekEmpty(data)) return <placeholder/>` early return was placed ABOVE the
two `useMemo` hooks (`interpolateData` + `chartData`) in `WeeklyChartCard`
(`app/(tabs)/index.tsx`). On a FRESH/empty DB the week is empty -> the component
returns early and runs 4 hooks. As soon as the user logs an entry the week is no
longer empty -> the component runs 6 hooks. React throws
`Render Error: Rendered more hooks than during the previous render.` and the
whole Home screen redboxes. The empty path looked fine on-device; the bug only
surfaced when transitioning empty -> populated (i.e. exactly the first-entry
moment we were polishing for). Pure-transform jest tests (`isWeekEmpty`) cannot
catch this; it is a component hook-ordering bug.

**Rule**: A conditional/early `return` inside a component MUST sit BELOW every
hook call. Compute all `useMemo`/`useState`/etc. unconditionally first, then
branch on the result. The work done by a now-unused `useMemo` on the empty
branch is cheap and harmless. `npx eslint app/(tabs)/index.tsx` flags this via
`react-hooks/rules-of-hooks` -- run eslint (not just tsc + jest) on any file
where you add an early return, and ALWAYS verify the empty->populated TRANSITION
on-device, not just the two end states in isolation. (`stats.tsx`'s
`hasEntries === null / !hasEntries` early returns are correctly placed below all
its hooks -- that one is the right pattern to copy.)

**Date**: 2026-06-08

## Four UI/chart fixes + dev-loop notes (2026-06-07)

Fixed four user-reported issues on the standalone release. Notes for future work:

1. **White framing around the floating tab bar** -> the Android window root
   background defaulted to white, peeking through the rounded-corner gaps + the
   safe-area strip below the floating tab bar. Fix:
   `SystemUI.setBackgroundColorAsync(colors.background)` in `TabNavigator`
   (reactive to theme) + `sceneContainerStyle.backgroundColor` on `<Tabs>`.
   `expo-system-ui` is installed; `expo-navigation-bar` is NOT. Verify by
   sampling corner pixels next to the tab bar (should equal theme `background`,
   not `#fff`) — the downscaled screenshot makes `secondaryBackground` look
   "white-ish" so trust the pixel sample, not the eyeball.

2. **Modal forms must scroll** -> the entry form's `contentContainer` was
   `flex:1, center`; on short screens the Continue button was unreachable. Fix:
   the form's root is a `<ScrollView>` with `contentContainerStyle` using
   `flexGrow:1` (NOT `flex:1`) + centred justify + vertical padding, so it stays
   centred when it fits and scrolls when it overflows. Any future modal form
   should do the same.

3. **chart-kit x-axis overlaps on long timeframes** -> `weeklyMood.ts`
   `formatLabel` returned `month:'short'` for EVERY daily point (year/alltime
   plot one point PER DAY, 365+ points), cramming dozens of labels. The chart is
   NOT down-sampled. Fix: for year/alltime, label only ~5 evenly-spaced index
   positions (`isSparseLabelIndex`, anchored at both ends), blank the rest, and
   format as `"Mon 'YY"` so years are explicit. Spread by INDEX, not calendar
   month, because `formatLabel` only sees the current point (no neighbour info).

4. **Year context + recency** -> heatmap `monthLabels` and the trend axis never
   showed the year. Fix: append 2-digit year at each year boundary (January /
   first label) in `heatmap.ts` ("Jan 26"); trend uses `"Mon 'YY"`. Heatmap
   recency: replaced the racy `setTimeout(scrollToEnd, 200)` with
   `onContentSizeChange={() => scrollToEnd()}` on the horizontal ScrollView so
   the newest (rightmost) data is reliably in view on open.

**Dev-loop gotcha**: the device's installed **Expo Go is SDK 56**, but this
project is **SDK 52** — Expo Go refuses to load it ("Project is incompatible").
So the coordinator's "use Expo Go for fast iteration" doesn't apply here; the
`expo run:android` incremental dev build (android/ prebuilt, ~26s) is the loop.

**Seeding year-boundary data without the flaky 50-entry button**: the in-app
"Generate 50 Sample Entries" / Import dialogs are `<Modal>`/`Alert`-based and
CANNOT be driven by synthetic taps (documented modal-touch limitation below).
Instead, on a DEBUG build, seed SQLite directly:
`adb shell run-as com.raeduslabs.soulsync cat files/SQLite/moodTracker.db > /tmp/x.db`,
edit with host `sqlite3`/python, `adb push` to `/data/local/tmp`, then
`run-as ... cp` back into `files/SQLite/` and `rm` the `-wal`/`-shm` journals.
`generateData.ts seedMoodEntries` already spreads dates `2025-01-01..now`, so it
crosses the year boundary if you CAN trigger it.

## Empty-database (fresh-install) crash: heatmap NULL date -> RangeError (2026-06-07)

**Symptom**: On a fresh/empty `entries` table (every new user before their first
entry), the **Statistics** screen white-screened with
`RangeError: Date value out of bounds`, pinned to `CustomHeatmap`.

**Root cause**: `CustomHeatMap.tsx`'s SQL is the ONLY visualisation query that
seeds its date axis from `(SELECT MIN(date) FROM all_entries)`. On an empty
table MIN(date) is NULL, so `start_date` is NULL and the query returns a single
row `{date: null}`. `buildHeatmapGrid` had an empty-array guard but not a
null-date-row guard (`rows.length === 1`), so `addDaysUTC(null, ...)` ran
`new Date("nullT00:00:00Z").toISOString()` which throws. Unhandled in render ->
whole Stats screen unmounts to white.

**Rule**:
1. Any SQL that derives a date axis from `MIN/MAX(date)` (not JS-supplied
   `BETWEEN ?start AND ?end` bounds) MUST filter out null/invalid-date rows in
   the component before handing them to a transform: `results.filter(r => r.date)`.
2. A pure date transform must NEVER throw on degenerate input. Validate dates
   with a `^\d{4}-\d{2}-\d{2}$` regex at the top and early-return the empty
   shape if nothing valid remains. An empty-array guard is NOT enough — a single
   `{date: null}` row passes a length check.
3. Audit the WHOLE empty-db class at once, not one rebuild at a time. The other
   charts were already safe BECAUSE they filter by JS-supplied window bounds
   (empty db -> `[]`, handled by transform empty-guards) or read a null-coalesced
   scalar aggregate (`avg_mood: NULL, count: 0`, div-by-zero guarded). The
   `MIN(date)`-seeded query was the structural outlier.

**Verifying empty-db on-device**: `adb uninstall com.raeduslabs.soulsync` gives
a guaranteed-empty db (wipes app data; EAS keystore differs from dev keystore so
uninstall is needed anyway). Dev build: load the bundle via a deep link, NOT by
tapping the dev-launcher row (synthetic taps on that list are unreliable):
`adb shell am start -a android.intent.action.VIEW -d "myapp://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081"`
(scheme is `myapp`), then tap "Continue" to dismiss the first-launch dev menu.
Maestro `assertVisible "Overview"` on the Stats tab is the decisive empty-db
check (if the heatmap threw, StatisticsContent unmounts and the assert fails).
Flows: `.maestro/empty-db-verify.yaml` (dev, already-loaded) and
`.maestro/release-empty-verify.yaml` (release, standalone `launchApp`).

**Date**: 2026-06-07

## Fabric / new-architecture transparent `<Modal>` flex-collapse on Android (2026-06-07)

**Symptom**: A transparent `<Modal>` (e.g. the FAB entry form) opens but renders
BLANK — only intrinsic-height children (close button) paint; the `flex: 1` content
tree collapses to zero height. No JS error. BACK dismisses the invisible modal.
uiautomator shows the content ViewGroup at `Rect(0,77 - 0,77)`.

**Root cause**: On RN 0.76 Android new architecture (`newArchEnabled: true`, Fabric),
a transparent `<Modal>`'s host window does not give its child Fabric ShadowTree a
measured height on first mount. A root content view styled `flex: 1` therefore
resolves to height 0 and collapses all flex children. Documented in expo/expo#34470,
facebook/react-native#49717 / #50442, gorhom/bottom-sheet#2167. Only surfaced because
this was the app's first new-arch NATIVE build — Expo Go runs the old architecture, so
it never reproduced there.

**Rule / fix**: The root content `<View>` of every transparent `<Modal>` MUST have
EXPLICIT dimensions (`width`/`height` from `Dimensions.get('window')`), never bare
`flex: 1`. Inner `flex: 1` children are fine once the root has a concrete size. Also
add `statusBarTranslucent` so the explicit height covers the full window incl. status
bar. `statusBarTranslucent` ALONE does NOT fix flex-collapse — explicit sizing is the
load-bearing change.

Applied to: EntryForm.tsx, ActivityEditModal.tsx, SettingRow.tsx (select overlay),
DBViewer.tsx (PhotoViewer), IconPicker.tsx (opaque/slide — hardened for consistency,
less affected since opaque modals get a measured native window).

Note: DBViewer.tsx has dead `modalContainer`/`modalContent` styles (~lines 142-214)
not referenced in JSX — only `viewerStyles.overlay` is used. Left untouched.

**If you add a new `<Modal transparent>`**: size its root view to the window, don't
use `flex: 1`.

## [SUPERSEDED 2026-06-12 — native Modal removed; see top lesson] GestureHandlerRootView added app-root + per-modal (2026-06-08) — touch fix UNVERIFIABLE via ADB

**Context**: A REAL-finger user report said the "add mood" modal is fully dead (no scroll,
no Continue, nothing tappable). The app had NO `GestureHandlerRootView` anywhere even though
`react-native-gesture-handler@2.20.2` is installed (transitive via react-navigation /
react-native-screens). Documented RNGH guidance: a root `GestureHandlerRootView` is required,
and every `<Modal>` (which renders in a SEPARATE native window outside that root) needs its
OWN `GestureHandlerRootView` wrapping its content.

**Change applied**: added `<GestureHandlerRootView style={{ flex: 1 }}>` at the app root
(`app/_layout.tsx`, wrapping `<Stack>`) AND as the outermost child inside every native
`<Modal>`: EntryForm (EntryFormModal), SettingRow (select), ActivityEditModal, IconPicker,
DBViewer (PhotoViewer), ActivitySelector (AddActivityModal + AddGroupModal). The inner
modalContainer keeps its explicit-window-Dimensions sizing (the prior Fabric flex-collapse
fix) INSIDE the GHRV — both layers coexist. tsc/eslint/jest all green; modal still renders
+ closes cleanly (no regression, no redbox).

**The verification wall (this is the load-bearing lesson)**: on-device, `adb input tap`,
`adb input swipe`, AND explicit separate `adb input motionevent DOWN`/`UP` on the Continue
button + mood scroller ALL still do nothing, and still log
`E unknown:ReactNative: Got DOWN touch before receiving UP or CANCEL from last gesture`
— i.e. EXACTLY the synthetic-injection limitation already documented below. So the GHRV
change neither passes nor fails the ADB test: ADB simply **cannot** drive this app's modal
window regardless of whether the fix works. The task's premise ("a clean adb tap sends
DOWN+UP so it WILL register if the gesture root is fixed") does NOT hold for this app — the
UP is lost across the modal's second React root no matter what. **Only a real finger can
confirm whether GHRV fixed the genuine real-finger deadness.** Did NOT ship v1.2.2 on an
unverified guess (per explicit instruction: do not claim fixed if the tap doesn't advance).

**Rule**: For this app, the modal-touch fix CANNOT be verified by any synthetic ADB input.
The only valid verification is a real finger (the original reporter) on a build. When a
real-finger modal-interaction bug is reported, the dev loop is: apply the
best-practice fix (GHRV here) -> gate (tsc/eslint/jest) -> screenshot-confirm the modal
still RENDERS + closes -> hand a build to a human for the actual touch confirmation. Do not
treat "adb tap didn't advance the step" as evidence the fix failed.

**Date**: 2026-06-08

## [SUPERSEDED 2026-06-12 — native Modal removed, overlays ARE synthetically drivable; see top lesson] Synthetic touch CANNOT drive an open `<Modal>` on RN 0.76 new arch (2026-06-07)

While verifying the modal fix on-device, neither `adb input tap`/`swipe`/`motionevent`
NOR Maestro/uiautomator could drive any control INSIDE an open `<Modal>` (Continue,
close X, mood numbers all inert). Every in-modal tap logs:
`E unknown:ReactNative: Got DOWN touch before receiving UP or CANCEL from last gesture`
The modal renders fully (proven by screenshot) and its window is focused
(`mCurrentFocus` = the modal's APPLICATION window per `dumpsys window`), but RN's
JSTouchDispatcher for the modal's second React root only ever sees DOWN, never UP, so
it stays frozen. This is a SYNTHETIC-INJECTION limitation (`InjectInputEvent` delivers
DOWN+UP across the just-created modal window and the UP is lost/transferred), NOT a
real-finger bug and NOT introduced by the flex fix (FAB/input code untouched).
Confirmed orthogonal: reverting reanimated FAB, deferring open (rAF / 150ms setTimeout),
GestureHandlerRootView, opaque modal, and uiautomator dumps (6 empty nodes while modal
open) all reproduce it. Detox has the same class of issue ("tap() freezes while a
system modal is open, disable synchronization"). Refs: facebook/react-native#36452,
#30080; gorhom/bottom-sheet#2167.

**Consequence for QA**: Maestro CANNOT auto-assert in-modal beats on this app
(`assertVisible "How were you?"` fails because uiautomator can't read the modal tree;
in-modal `tapOn` does nothing). Verify modal flows by SCREENSHOT + a REAL finger tap,
not by Maestro/adb taps. The modal RENDERING is the part to assert via screenshot.

## Device QA
- Verify modal/UI flows with Maestro (`.maestro/soulsync-tour.yaml`), NOT blind adb taps:
  RN/Fabric doesn't expose tab text and the FAB only responds via its
  accessibilityLabel ("Add mood entry"). Run maestro from ~/Pictures/screenshots so
  `takeScreenshot` PNGs land there. Tabs are tapped by `point: X%, 89%`
  (Home 10 / Stats 30 / Timeline 50 / Insights 70 / Settings 90).
- Build incremental new-arch dev build:
  `export ANDROID_HOME=/home/astraedus/Android/Sdk && npx expo run:android`
  (android/ is prebuilt). Ensure `adb reverse tcp:8081 tcp:8081`. Device: the Pixel's adb-tls address (`adb devices`); unlock with ~/bin/astra-pixel-unlock.sh (holds the PIN; private, never commit it).
