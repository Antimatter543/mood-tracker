#!/usr/bin/env bash
# e2e-app-lock.sh: device verification of the app lock (phone unlock via an
# emulated fingerprint, and SoulSync's PIN) + the distress PIN, run
# INSIDE reactivecircus/android-emulator-runner (e2e.yml, dispatch input
# `applock`). adb drives the emulator: taps on SoulSync's own number pad, a
# uiautomator dump reads the screen, and the database is pulled (adb root) and
# read with python's sqlite3 to prove what the distress PIN kept and destroyed.
#
# PINs: app 2468, distress 9999, the emulator's own screen lock 4826.
# NEVER run on the laptop: it drives whatever adb device is attached.
#
# Usage: frontend/scripts/e2e-app-lock.sh <qa-apk>
set -uo pipefail

APK="${1:?usage: e2e-app-lock.sh <qa-apk>}"
OUT="${E2E_OUT:-e2e-out}"
BOOT_TRIES="${BOOT_TRIES:-150}"
PKG=com.raeduslabs.soulsyncapp
APP_PIN=2468
# The emulator's own screen lock (Phone unlock needs one). Not SoulSync's PIN.
DEVICE_PIN=4826
DISTRESS_PIN=9999
mkdir -p "$OUT/screens" "$OUT/ui" "$OUT/db"
FAIL_TITLE="App lock e2e"
# shellcheck source=e2e-lib.sh
source "$(cd "$(dirname "$0")" && pwd)/e2e-lib.sh"

# ffmpeg reads the unlock screen recordings (frame-accurate timing). CI runners
# do not ship it; install it there (a local run without it reports "n/a").
if ! command -v ffmpeg >/dev/null && [[ -n "${CI:-}" ]]; then
  { sudo apt-get update -qq && sudo apt-get install -y -qq ffmpeg; } >/dev/null 2>&1 || log "ffmpeg install failed: unlock timing will be n/a"
fi

CHECKS=()
NFAIL=0
check() { # check <name> <0|1 ok> [detail]
  if [[ "$2" == 1 ]]; then CHECKS+=("| $1 | PASS | ${3:-} |"); log "PASS $1 ${3:-}";
  else
    CHECKS+=("| $1 | **FAIL** | ${3:-} |"); NFAIL=$((NFAIL + 1)); log "FAIL $1 ${3:-}"
    # Self-explaining failures: what was on screen (the artifact may not be at hand).
    dump
    log "  on screen: $(grep -oE '(text|resource-id)=\"[^\"]+\"' <<<"$UI" | grep -v 'resource-id="android' | head -60 | tr '\n' ' ')"
    shot "fail-$(tr -c 'a-zA-Z0-9' '-' <<<"$1" | cut -c1-40)"
  fi
}
STEP=0
# Screenshots come from the EMULATOR's display (host side): while the app lock
# is on, SoulSync sets FLAG_SECURE, and Android's own screencap/screenrecord
# then capture black. Falls back to screencap where `adb emu` is unavailable.
shot() {
  STEP=$((STEP + 1))
  local dst d f
  dst="$OUT/screens/$(printf %02d $STEP)-$1.png"
  d="$(mktemp -d)"
  adb emu screenrecord screenshot "$d" >/dev/null 2>&1
  f="$(ls "$d"/*.png 2>/dev/null | head -1)"
  if [[ -n "$f" ]]; then mv "$f" "$dst"; else adb exec-out screencap -p >"$dst" 2>/dev/null || true; fi
  rm -rf "$d"
}
# Whether SoulSync's window carries FLAG_SECURE (no screenshots, no app-switcher preview).
# 0 = secure, 1 = SoulSync's window found WITHOUT the flag, 2 = window not found
# (so "not secure" checks demand exactly 1 and cannot pass on a parse miss).
window_secure() {
  local flags
  flags="$(adb shell dumpsys window windows 2>/dev/null | tr -d '\r' \
    | awk -v pkg="$PKG" '/Window #/ {inwin = index($0, pkg) > 0} inwin && /fl=/ {print}')"
  [[ -n "$flags" ]] || { log "window_secure: no SoulSync window in dumpsys"; return 2; }
  grep -q SECURE <<<"$flags"
}

UI=""
dump() { # refresh $UI with the current window's hierarchy (never a stale file)
  local i out
  for (( i = 0; i < 3; i++ )); do
    adb shell rm -f /sdcard/ui.xml >/dev/null 2>&1
    out="$(adb shell uiautomator dump /sdcard/ui.xml 2>&1 | tr -d '\r')"
    UI="$(adb shell cat /sdcard/ui.xml 2>/dev/null | tr -d '\r')"
    [[ "$UI" == *"<hierarchy"* ]] && return 0
    log "uiautomator dump failed (try $((i + 1))): $out"
    sleep 1
  done
  UI=""
  return 1
}
has() { dump; grep -qiE "$1" <<<"$UI"; }
wait_for() { # wait_for <regex> [tries] (1.5 s apart)
  local i
  for (( i = 0; i < ${2:-20}; i++ )); do has "$1" && return 0; sleep 1.5; done
  return 1
}
# Center of the first node whose attributes match <regex> (uses the cached $UI).
center_of() {
  local node b
  node="$(grep -oE '<node [^>]*>' <<<"$UI" | grep -iE "$1" | head -1)"
  [[ -n "$node" ]] || return 1
  b="$(grep -oE 'bounds="\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]"' <<<"$node" | grep -oE '[0-9]+' | tr '\n' ' ')"
  read -r x1 y1 x2 y2 <<<"$b"
  echo "$(( (x1 + x2) / 2 )) $(( (y1 + y2) / 2 ))"
}
tap_match() { # tap the first node matching <regex>; 1 if none
  local c
  dump
  c="$(center_of "$1")" || return 1
  # shellcheck disable=SC2086
  adb shell input tap $c
}
tap_text() { tap_match "text=\"($1)\""; }
tap_id() { tap_match "resource-id=\"$1\""; }
node_attr() { # node_attr <id> <attr>
  dump
  grep -oE "<node [^>]*resource-id=\"$1\"[^>]*>" <<<"$UI" | head -1 | grep -oE "$2=\"[^\"]*\"" | cut -d'"' -f2
}
finger() { adb -e emu finger touch "$1" >/dev/null 2>&1; sleep 0.4; adb -e emu finger remove "$1" >/dev/null 2>&1 || true; }
launch() { adb shell am start -n "$PKG/.MainActivity" >/dev/null 2>&1; }
home() { adb shell input keyevent KEYCODE_HOME; sleep 2; }
# Type a PIN on SoulSync's own pad: one dump for the key positions, then taps.
type_pin() {
  local d c
  dump
  for (( i = 0; i < ${#1}; i++ )); do
    d="${1:$i:1}"
    c="$(center_of "resource-id=\"pin-key-$d\"")" || { log "no key $d on screen"; return 1; }
    # shellcheck disable=SC2086
    adb shell input tap $c
  done
  c="$(center_of 'resource-id="pin-key-ok"')" || return 1
  # shellcheck disable=SC2086
  adb shell input tap $c
}
# The lock screen as text + ids + labels (no bounds), its own subtree only: the
# app underneath stays mounted (hidden), and which screen that is must not count.
lock_screen_signature() {
  dump
  python3 -I -c '
import sys, xml.etree.ElementTree as ET
root = ET.fromstring(sys.stdin.buffer.read())
lock = next((n for n in root.iter("node") if n.get("resource-id") == "app-lock-screen"), None)
if lock is None:
    print("NO LOCK SCREEN"); sys.exit()
for n in lock.iter("node"):
    print("|".join(n.get(a, "") for a in ("resource-id", "text", "content-desc", "enabled", "clickable")))
' <<<"$UI"
}
# The selected bottom tab (tab-home / tab-timeline / ...), from the cached $UI.
current_tab() {
  grep -oE '<node [^>]*>' <<<"$UI" | grep -E 'resource-id="tab-[a-z]+"' | grep 'selected="true"' \
    | grep -oE 'resource-id="tab-[a-z]+"' | head -1 | cut -d'"' -f2
}
# Frame-accurate unlock time from a screen recording: from the frame where the
# subtitle turns into "Unlocking…" to the frame where the PIN pad is gone.
# Prints milliseconds, or "n/a" when recording/ffmpeg is unavailable.
video_unlock_ms() { # video_unlock_ms <pin> <name>
  local v
  # The PIN is typed whatever happens below: the flow must not depend on the measurement.
  command -v ffmpeg >/dev/null || { type_pin "$1" >&2; echo n/a; return; }
  # The emulator records its own display (FLAG_SECURE blanks Android's screenrecord).
  v="$(cd "$OUT" && pwd)/video-$2.webm"
  rm -f "$v"
  adb emu screenrecord start --time-limit 8 "$v" >/dev/null 2>&1
  sleep 1.5
  type_pin "$1" >&2
  sleep 5.5
  adb emu screenrecord stop >/dev/null 2>&1
  sleep 1
  [[ -s "$v" ]] || { echo n/a; return; }
  # Two 8x2 grey thumbnails per 10 ms tick: the subtitle line and the "5" key
  # (scaled to the device's 1080x2160 first, whatever size the recording has).
  ffmpeg -loglevel error -i "$v" -vf "fps=100,scale=1080:2160,crop=300:60:390:545,scale=8:2,format=gray" -f rawvideo "$v.sub" &&
  ffmpeg -loglevel error -i "$v" -vf "fps=100,scale=1080:2160,crop=150:150:465:1073,scale=8:2,format=gray" -f rawvideo "$v.pad" || { echo n/a; return; }
  python3 -I - "$v.sub" "$v.pad" <<'PY'
import sys
def frames(p):
    b = open(p, 'rb').read()
    return [b[i:i + 16] for i in range(0, len(b) - 15, 16)]
def first_change(fs, start=0):
    ref = fs[start]
    for i in range(start, len(fs)):
        if sum(abs(a - b) for a, b in zip(fs[i], ref)) / 16 > 8:
            return i
    return None
sub, pad = frames(sys.argv[1]), frames(sys.argv[2])
s = first_change(sub)
e = first_change(pad, s) if s is not None else None
print("n/a" if s is None or e is None else (e - s) * 10)
PY
}
unlock_with() { # unlock_with <pin>: from the lock screen, wait out "Unlocking…"
  wait_for 'resource-id="app-lock-screen"' 8 || return 1
  type_pin "$1"
  sleep 3
}
scroll_to_text() { # swipe up (bounded) until <regex> is on screen
  local i
  for (( i = 0; i < 10; i++ )); do has "$1" && return 0; adb shell input swipe 540 1500 540 700 400; sleep 1; done
  return 1
}
scroll_back_to_text() { # swipe down (bounded) until <regex> is on screen, clear of the top
  local i c y
  for (( i = 0; i < 10; i++ )); do
    if has "$1"; then
      c="$(center_of "$1")"; y="${c#* }"
      (( y > 300 )) && return 0
    fi
    adb shell input swipe 540 700 540 1300 400; sleep 1
  done
  has "$1"
}
scroll_to_id() { # swipe up until <id> sits in the upper 2/3 of the screen, clear of the
  local i c y   # floating tab bar and the FAB (a tap there hits the tab bar instead)
  for (( i = 0; i < 14; i++ )); do
    if has "resource-id=\"$1\""; then
      c="$(center_of "resource-id=\"$1\"")"; y="${c#* }"
      (( y < 1400 )) && return 0
      adb shell input swipe 540 1300 540 900 600; sleep 1; continue
    fi
    adb shell input swipe 540 1600 540 700 400; sleep 1
  done
  has "resource-id=\"$1\""
}

# Pull the app database (WAL folded in) and run SQL on it on the runner.
DBDIR=/data/data/$PKG/files/SQLite
sql() { python3 - "$OUT/db/moodTracker.db" "$1" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1])
for row in c.execute(sys.argv[2]).fetchall():
    print("|".join("" if v is None else str(v) for v in row))
PY
}
pull_db() {
  rm -f "$OUT/db/moodTracker.db"*
  for f in moodTracker.db moodTracker.db-wal moodTracker.db-shm; do
    adb pull "$DBDIR/$f" "$OUT/db/$f" >/dev/null 2>&1 || true
  done
  [[ -f "$OUT/db/moodTracker.db" ]]
}
push_db() { # replace the device DB with the (checkpointed) local copy; app must be stopped
  python3 -c "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute('PRAGMA wal_checkpoint(TRUNCATE)'); c.execute('PRAGMA journal_mode=DELETE'); c.close()" "$OUT/db/moodTracker.db"
  local owner; owner="$(adb shell stat -c %u:%g "$DBDIR/moodTracker.db" | tr -d '\r')"
  adb shell rm -f "$DBDIR/moodTracker.db-wal" "$DBDIR/moodTracker.db-shm"
  adb push "$OUT/db/moodTracker.db" "$DBDIR/moodTracker.db" >/dev/null
  adb shell chown "$owner" "$DBDIR/moodTracker.db"
  adb shell restorecon "$DBDIR/moodTracker.db" >/dev/null 2>&1 || true
}

# ── device ───────────────────────────────────────────────────────────────────
wait_for_device
prepare_device
clear_system_dialogs setup
adb install -r -t -g "$APK" >"$OUT/install.txt" 2>&1 || { cat "$OUT/install.txt"; fail "adb install failed"; }
log "installed"

# ── 1. phone screen lock + an enrolled fingerprint (for "Phone unlock") ─────
adb shell locksettings set-pin "$DEVICE_PIN" >/dev/null 2>&1 || log "warn: set-pin failed"
adb shell am start -a android.settings.FINGERPRINT_ENROLL >/dev/null 2>&1 \
  || adb shell am start -a android.settings.BIOMETRIC_ENROLL >/dev/null 2>&1
sleep 3
enrolled=0
for (( i = 0; i < 60; i++ )); do
  dump
  if grep -qiE 'text="(Fingerprint added|All set!?)"' <<<"$UI"; then
    tap_text 'Done|DONE' || true
    enrolled=1; break
  elif grep -qiE 'password_entry|pin_entry|Confirm your PIN|Re-enter your PIN|Enter your (device )?PIN' <<<"$UI" \
       && ! grep -qiE 'Touch the sensor|Lift, then touch' <<<"$UI"; then
    adb shell input text "$DEVICE_PIN"; adb shell input keyevent 66; sleep 2
  elif c="$(center_of 'text="(MORE|More|I AGREE|I agree|AGREE|Agree|NEXT|Next|START|Start|Continue|CONTINUE|Got it|OK)"')"; then
    # shellcheck disable=SC2086
    adb shell input tap $c; sleep 1.5
  else
    finger 1; sleep 1
  fi
done
check "fingerprint enrolled on emulator" "$enrolled"
(( enrolled )) || { shot enroll-fail; echo "$UI" >"$OUT/ui/enroll-fail.xml"; }
home

# ── 2. seed a journal, then add private things the seed has none of ─────────
adb shell am start -a android.intent.action.VIEW -d "myapp://qa/seed?scenario=week" "$PKG" >/dev/null 2>&1
wait_for 'QA seed: ok week' 40; seeded=$?
check "QA seed week" "$(( seeded == 0 ))"
adb shell am force-stop "$PKG"; sleep 1
pull_db || fail "could not pull the database"
PHOTO=/data/data/$PKG/files/entry_media/e2e_private.jpg
adb shell mkdir -p "/data/data/$PKG/files/entry_media"
adb exec-out screencap -p >"$OUT/db/photo.png" && adb push "$OUT/db/photo.png" "$PHOTO" >/dev/null
adb shell chown "$(adb shell stat -c %u:%g "$DBDIR/moodTracker.db" | tr -d '\r')" "$PHOTO" "/data/data/$PKG/files/entry_media"
python3 - "$OUT/db/moodTracker.db" "file://$PHOTO" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1])
c.execute("INSERT INTO activity_groups (name, sort_order) VALUES ('Therapy', 99)")
g = c.execute("SELECT id FROM activity_groups WHERE name='Therapy'").fetchone()[0]
c.execute("INSERT INTO activities (name, group_id) VALUES ('Panic attack', ?)", (g,))
a = c.execute("SELECT id FROM activities WHERE name='Panic attack'").fetchone()[0]
# the newest live entry: first on the Timeline, in view without scrolling
e = c.execute("SELECT id FROM entries WHERE deleted_at IS NULL ORDER BY date DESC LIMIT 1").fetchone()[0]
c.execute("UPDATE entries SET notes='E2E SECRET NOTE', starred_at='2026-11-01T10:00:00.000Z' WHERE id=?", (e,))
c.execute("INSERT OR REPLACE INTO health_metrics (date, sleep_total_minutes, avg_heart_rate, synced_at) VALUES ('2026-11-01', 420, 61, 'e2e')")
c.execute("INSERT INTO entry_activities (entry_id, activity_id) VALUES (?, ?)", (e, a))
c.execute("INSERT INTO entry_media (entry_id, file_path) VALUES (?, ?)", (e, sys.argv[2]))
c.commit()
PY
push_db
BEFORE_ENTRIES="$(sql 'SELECT COUNT(*) FROM entries WHERE deleted_at IS NULL')"
BEFORE_NOTES="$(sql 'SELECT COUNT(*) FROM entries WHERE notes IS NOT NULL AND notes <> ""')"
BEFORE_MOODS="$(sql 'SELECT group_concat(id || ":" || mood, ",") FROM (SELECT id, mood FROM entries WHERE deleted_at IS NULL ORDER BY id)')"
BEFORE_DEFAULT_LINKS="$(sql "SELECT COUNT(*) FROM entry_activities ea JOIN activities a ON a.id=ea.activity_id JOIN activity_groups g ON g.id=a.group_id WHERE g.name <> 'Therapy'")"
log "before: entries=$BEFORE_ENTRIES notes=$BEFORE_NOTES default_links=$BEFORE_DEFAULT_LINKS"
check "journal has private notes before" "$(( BEFORE_NOTES > 0 ))" "notes=$BEFORE_NOTES"

# ── 3. defaults: lock off, app opens straight in ─────────────────────────────
launch; sleep 4
tap_id tab-timeline; sleep 3; shot pr-timeline-before; tap_id tab-home; sleep 1
has 'resource-id="app-lock-screen"'; check "lock OFF by default: no lock screen" "$(( $? != 0 ))"
window_secure; check "flag: screenshots allowed before any PIN is set" "$(( $? == 1 ))"
shot default-open

# ── 4. turn the lock on: choose a PIN, twice ─────────────────────────────────
tap_id tab-settings; sleep 2
scroll_to_id app-lock-method-pin; check "Settings shows the App lock choice" "$(( $? == 0 ))"
[[ "$(node_attr app-lock-method-off selected)" == "true" ]]; check "App lock Off by default" "$(( $? == 0 ))"
has 'optional distress PIN'; check "the PIN option says it comes with an optional distress PIN" "$(( $? == 0 ))"
has 'resource-id="distress-wipe-switch"'; check "distress option hidden while lock off" "$(( $? != 0 ))"
shot settings-before
# Phone unlock: needs the phone's own screen lock (set in §2); confirmed with
# the system prompt (fingerprint on the emulator), and shows no distress PIN.
tap_id app-lock-method-device; sleep 3
finger 1; sleep 3
[[ "$(node_attr app-lock-method-device selected)" == "true" ]]; check "Phone unlock on after the system prompt" "$(( $? == 0 ))"
has 'resource-id="distress-wipe-switch"'; check "Phone unlock shows no distress option" "$(( $? != 0 ))"
window_secure; check "flag: screenshots + app-switcher preview blocked with Phone unlock" "$(( $? == 0 ))"
shot pr-phone-unlock
home; launch; sleep 3
# The system prompt opens by itself over the lock screen; uiautomator then sees
# only the prompt's window (systemui), not SoulSync's lock screen under it.
has 'resource-id="app-lock-screen"|text="Unlock SoulSync"'; check "Phone unlock: reopen shows the lock" "$(( $? == 0 ))"
has 'text="Unlock SoulSync"'; check "Phone unlock: the system prompt opens by itself" "$(( $? == 0 ))"
shot pr-phone-unlock-prompt
finger 1; sleep 3
has 'resource-id="app-lock-screen"'; check "Phone unlock: the fingerprint opens it" "$(( $? != 0 ))"
tap_id tab-settings; sleep 2
# SoulSync's PIN needs a backup on this phone first (no forgot-PIN; the distress
# PIN erases). Refused without one, with the reason on the card and in a dialog.
scroll_to_id app-lock-method-pin
has 'resource-id="app-lock-backup-first"'; check "the PIN option says it needs a backup first" "$(( $? == 0 ))"
tap_id app-lock-method-pin
wait_for 'Make a backup first' 6; check "choosing the PIN without a backup is refused, with the reason" "$(( $? == 0 ))"
shot pr-backup-first
tap_text 'OK'; sleep 1
[[ "$(node_attr app-lock-method-device selected)" == "true" ]]; check "the lock stays on Phone unlock" "$(( $? == 0 ))"
# Make a backup: the share sheet opens; closing it counts as handed over. The
# share sheet is a screen SoulSync opens itself: back within 30 s, the lock
# does not ask again (lib/externalScreen.ts).
scroll_back_to_text 'text="Back up"' && tap_text 'Back up'; sleep 4
adb shell input keyevent KEYCODE_BACK; sleep 3
wait_for 'Backup ready' 8; check "a backup was made" "$(( $? == 0 ))"
has 'text="Unlock SoulSync"|resource-id="app-lock-screen"'; check "back from the share sheet within 30 s: no lock" "$(( $? != 0 ))"
tap_text 'OK'; sleep 1
# Away for longer than 30 s: locked, like any return.
scroll_back_to_text 'text="Back up"' && tap_text 'Back up'; sleep 36
adb shell input keyevent KEYCODE_BACK; sleep 3
has 'text="Unlock SoulSync"|resource-id="app-lock-screen"'; check "back from the share sheet after 30 s: the lock asks" "$(( $? == 0 ))"
finger 1; sleep 3
tap_text 'OK'; sleep 1
scroll_to_id app-lock-method-pin
has 'resource-id="app-lock-backup-first"'; check "after the backup the PIN option is free" "$(( $? != 0 ))"
tap_id app-lock-method-pin
wait_for 'Choose a PIN' 6; check "PIN setup opens" "$(( $? == 0 ))"
has "can.t be reset"; check "PIN setup says a forgotten PIN cannot be reset" "$(( $? == 0 ))"
shot pr-pin-setup
type_pin "$APP_PIN"; sleep 1
wait_for 'Enter the PIN again' 4
type_pin 1357; sleep 1
has "don't match"; check "mismatched confirmation is refused" "$(( $? == 0 ))"
type_pin "$APP_PIN"; sleep 1; type_pin "$APP_PIN"; sleep 2
[[ "$(node_attr app-lock-method-pin selected)" == "true" ]]; check "SoulSync PIN on after choosing a PIN" "$(( $? == 0 ))"
window_secure; check "screenshots + app-switcher preview blocked while a PIN is set" "$(( $? == 0 ))"
shot settings-lock-on

# ── 4b. the reported flow, no restart in between: app PIN, then the distress
#        PIN straight away, minimise, reopen, the APP PIN (a real-phone report:
#        "only the distress PIN opens"). Undone afterwards; §6 sets it up again.
scroll_to_id distress-wipe-switch && tap_id distress-wipe-switch
wait_for 'Turn on the distress PIN' 8
tap_text 'CHOOSE PIN|Choose PIN'
wait_for 'Choose a distress PIN' 6
type_pin 5555; sleep 1; type_pin 5555; sleep 2
[[ "$(node_attr distress-wipe-switch checked)" == "true" ]]; check "flow: distress PIN set right after the app PIN" "$(( $? == 0 ))"
window_secure; check "flag: still blocked with a distress PIN set" "$(( $? == 0 ))"
home; launch; sleep 2
wait_for 'resource-id="app-lock-screen"' 8; check "flow: minimise + reopen shows the lock" "$(( $? == 0 ))"
type_pin "$APP_PIN"; sleep 3
has 'resource-id="app-lock-screen"'; check "flow: the APP PIN still opens after setting a distress PIN" "$(( $? != 0 ))"
shot flow-after-app-pin
scroll_to_id distress-wipe-switch && tap_id distress-wipe-switch; sleep 2
[[ "$(node_attr distress-wipe-switch checked)" == "false" ]]; check "flow: distress PIN switched off again" "$(( $? == 0 ))"
window_secure; check "flag: still blocked after switching the distress PIN off (app PIN remains)" "$(( $? == 0 ))"

# ── 5. minimise -> reopen, three times; app switch; cold start ───────────────
for n in 1 2 3; do
  home; launch; sleep 2
  wait_for 'resource-id="app-lock-screen"' 8; check "reopen #$n shows the PIN lock" "$(( $? == 0 ))"
  (( n == 1 )) && shot pr-lock-screen
  type_pin "$APP_PIN"; sleep 3
  has 'resource-id="app-lock-screen"'; check "reopen #$n: app PIN unlocks" "$(( $? != 0 ))"
done
adb shell input keyevent KEYCODE_APP_SWITCH; sleep 2
adb shell input keyevent KEYCODE_HOME; sleep 1
launch; sleep 2
wait_for 'resource-id="app-lock-screen"' 8; check "app switch + return shows the lock" "$(( $? == 0 ))"
type_pin "$APP_PIN"; sleep 3
adb shell am force-stop "$PKG"; sleep 2
launch
# A cold start can take a while on the emulator; ask again once if the launcher is still up.
wait_for 'resource-id="app-lock-screen"' 10 || { launch; wait_for 'resource-id="app-lock-screen"' 10; }
check "cold start shows the lock" "$(( $? == 0 ))"
window_secure; check "flag: blocked again after a cold start (new window)" "$(( $? == 0 ))"
type_pin "$APP_PIN"; sleep 3
has 'resource-id="app-lock-screen"'; COLD_LOCKED=$?
has "package=\"$PKG\""; check "cold start: app PIN unlocks" "$(( COLD_LOCKED != 0 && $? == 0 ))"

# wrong PINs: message, then a wait after 5
home; launch; sleep 2
wait_for 'resource-id="app-lock-screen"' 8
type_pin 1111; sleep 2
has 'Wrong PIN'; check "a wrong PIN says so and stays locked" "$(( $? == 0 ))"
for k in 2 3 4 5; do type_pin 1111; sleep 2; done
has 'Too many wrong PINs'; check "after 5 wrong PINs it makes you wait" "$(( $? == 0 ))"
shot pr-wrong-pin-wait
type_pin "$APP_PIN"; sleep 3
has 'resource-id="app-lock-screen"'; check "no PIN accepted during the wait" "$(( $? == 0 ))"
# Setting the phone clock a day forward does not end the wait: it is timed by
# the internet (lib/pinLock.ts). The emulator is online; the clock goes back after.
DEV_T="$(adb shell date +%s | tr -d '\r')"; HOST_T="$(date +%s)"
adb shell date "@$(( DEV_T + 86400 ))" >/dev/null 2>&1
sleep 7  # the on-screen countdown frees the pad on its next tick
type_pin "$APP_PIN"; sleep 5
has 'Too many wrong PINs'; check "a clock set a day forward does not end the wait" "$(( $? == 0 ))"
adb shell date "@$(( DEV_T + $(date +%s) - HOST_T ))" >/dev/null 2>&1
sleep 32
# The lock screen without a distress PIN, at rest (wait over, nothing typed).
SIG_NO_DISTRESS="$(lock_screen_signature | sort)"
type_pin "$APP_PIN"; sleep 3
has 'resource-id="app-lock-screen"'; check "after the wait the app PIN unlocks" "$(( $? != 0 ))"

# ── 6. set the distress PIN ──────────────────────────────────────────────────
tap_id tab-settings; sleep 2
scroll_to_id distress-wipe-switch; check "distress option shown once lock is on" "$(( $? == 0 ))"
tap_id distress-wipe-switch
wait_for 'Turn on the distress PIN' 8; check "distress confirmation shown" "$(( $? == 0 ))"
has 'keep a backup somewhere other than this phone'; check "confirmation mentions backup" "$(( $? == 0 ))"
has 'Technical details|options'; check "confirmation does not point at options" "$(( $? != 0 ))"
shot pr-confirmation
tap_text 'CHOOSE PIN|Choose PIN'
wait_for 'Choose a distress PIN' 6; check "distress PIN setup opens" "$(( $? == 0 ))"
type_pin "$APP_PIN"; sleep 2
has 'must be different'; check "the app PIN is refused as distress PIN" "$(( $? == 0 ))"
type_pin "$DISTRESS_PIN"; sleep 1; type_pin "$DISTRESS_PIN"; sleep 2
[[ "$(node_attr distress-wipe-switch checked)" == "true" ]]; check "distress PIN set" "$(( $? == 0 ))"
window_secure; check "flag: blocked with the distress PIN set" "$(( $? == 0 ))"
has 'resource-id="distress-scope"'; check "what it erases is not on the card (Technical details only)" "$(( $? != 0 ))"
# Each PIN has its own change link; change the distress PIN and use the new one from here on.
has 'resource-id="app-lock-change-pin"'; check "Change app PIN offered" "$(( $? == 0 ))"
scroll_to_id distress-change-pin && tap_id distress-change-pin
wait_for 'Choose a new distress PIN' 6; check "Change distress PIN opens" "$(( $? == 0 ))"
type_pin "$APP_PIN"; sleep 2
has 'different from your app PIN'; check "the app PIN is refused as the new distress PIN" "$(( $? == 0 ))"
DISTRESS_PIN=8642
type_pin "$DISTRESS_PIN"; sleep 1; type_pin "$DISTRESS_PIN"; sleep 2
has 'resource-id="pin-setup"'; check "distress PIN changed" "$(( $? != 0 ))"
scroll_to_id distress-details-toggle && tap_id distress-details-toggle
wait_for 'resource-id="distress-details"' 6; check "technical details dialog opens" "$(( $? == 0 ))"
shot pr-technical-details
[[ "$(node_attr distress-mode-private selected)" == "true" ]]; check "erases private details by default" "$(( $? == 0 ))"
shot pr-erase-choice
tap_id distress-mode-everything; sleep 1
[[ "$(node_attr distress-mode-everything selected)" == "true" ]]; check "\"Everything\" can be chosen" "$(( $? == 0 ))"
tap_id distress-mode-private; sleep 1
[[ "$(node_attr distress-mode-private selected)" == "true" ]]; check "and back to private details" "$(( $? == 0 ))"
tap_id distress-details-close; sleep 1
has 'resource-id="distress-details"'; check "dialog closes" "$(( $? != 0 ))"
shot pr-distress-on

# ── 7. the lock screen gives nothing away; the app PIN still wipes nothing ──
home; launch; sleep 2
wait_for 'resource-id="app-lock-screen"' 8
SIG_DISTRESS="$(lock_screen_signature | sort)"
[[ "$SIG_DISTRESS" == "$SIG_NO_DISTRESS" ]]; check "lock screen identical with and without a distress PIN" "$(( $? == 0 ))"
[[ "$SIG_DISTRESS" == "$SIG_NO_DISTRESS" ]] || { diff <(echo "$SIG_NO_DISTRESS") <(echo "$SIG_DISTRESS") | head -20; }
dump; TAB_LOCKED="$(current_tab)"
MS_APP="$(video_unlock_ms "$APP_PIN" app-pin)"
dump
has 'resource-id="app-lock-screen"'; check "app PIN unlocks with a distress PIN set" "$(( $? != 0 ))" "${MS_APP} ms"
dump
[[ -n "$TAB_LOCKED" && "$(current_tab)" == "$TAB_LOCKED" ]]
check "the app PIN comes back to the same screen" "$(( $? == 0 ))" "$TAB_LOCKED -> $(current_tab)"
adb shell am force-stop "$PKG"; sleep 1
pull_db
[[ "$(sql 'SELECT COUNT(*) FROM entries WHERE notes IS NOT NULL AND notes <> ""')" == "$BEFORE_NOTES" ]]
check "the app PIN wiped nothing" "$(( $? == 0 ))"

# ── coercion: the distress PIN ───────────────────────────────────────────────
# Leave SoulSync on the Timeline with the private note in view, then come back.
launch; sleep 3
unlock_with "$APP_PIN"
tap_id tab-timeline; sleep 3
has 'E2E SECRET NOTE'; check "the private note is on the Timeline before" "$(( $? == 0 ))"
shot pr-timeline-before-distress
home; launch; sleep 2
wait_for 'resource-id="app-lock-screen"' 8
dump; TAB_LOCKED="$(current_tab)"
MS_DISTRESS="$(video_unlock_ms "$DISTRESS_PIN" distress-pin)"
# The very first frame after the lock: already clean, no loading state.
shot pr-first-frame-after-distress
dump
has 'resource-id="app-lock-screen"'; check "the distress PIN opens the app like the app PIN" "$(( $? != 0 ))" "${MS_DISTRESS} ms (app PIN: ${MS_APP} ms)"
# Frame-accurate (screen recording): the same "Unlocking…" time within 150 ms.
awk -v a="$MS_APP" -v b="$MS_DISTRESS" 'BEGIN{ if (a == "n/a" || b == "n/a") exit 1; d = a - b; if (d < 0) d = -d; exit !(d <= 150) }'
check "both PINs show Unlocking… for the same time (screen recording, ±150 ms)" "$(( $? == 0 ))" "app ${MS_APP} ms, distress ${MS_DISTRESS} ms"
kv UNLOCK_MS_APP "$MS_APP"; kv UNLOCK_MS_DISTRESS "$MS_DISTRESS"
[[ -n "$TAB_LOCKED" && "$(current_tab)" == "$TAB_LOCKED" ]]
check "the distress PIN comes back to the same screen" "$(( $? == 0 ))" "$TAB_LOCKED -> $(current_tab)"
grep -q 'E2E SECRET NOTE' <<<"$UI"; check "the private note is gone at the first look" "$(( $? != 0 ))"
# Words only (the Timeline's own "Recently deleted" button is not a hint).
has '(text|content-desc)="[^"]*(wipe|wiping|erase|erasing|distress)'; check "nothing on screen mentions a wipe" "$(( $? != 0 ))"
sleep 2
shot pr-timeline-after-wipe
has 'E2E SECRET NOTE'; check "secret note not on the Timeline" "$(( $? != 0 ))"
tap_id tab-settings; sleep 2
scroll_to_id distress-wipe-switch
[[ "$(node_attr distress-wipe-switch checked)" == "false" ]]; check "distress option switched itself off" "$(( $? == 0 ))"
scroll_to_id distress-details-toggle && tap_id distress-details-toggle
wait_for 'resource-id="distress-details"' 6
[[ "$(node_attr distress-mode-private selected)" == "true" ]]; check "Technical details on the default choice after the wipe" "$(( $? == 0 ))"
tap_id distress-details-close; sleep 1
shot settings-after-wipe
home; launch; sleep 2
wait_for 'resource-id="app-lock-screen"' 8
type_pin "$DISTRESS_PIN"; sleep 4
has 'resource-id="app-lock-screen"'; check "the used distress PIN no longer opens anything" "$(( $? == 0 ))"
type_pin "$APP_PIN"; sleep 3
has 'resource-id="app-lock-screen"'; check "the app PIN still works after the wipe" "$(( $? != 0 ))"
window_secure; check "flag: still blocked after the distress PIN was used (the app lock stays on)" "$(( $? == 0 ))"

# ── 8. the database after the wipe ───────────────────────────────────────────
adb shell am force-stop "$PKG"; sleep 1
pull_db
AFTER_ENTRIES="$(sql 'SELECT COUNT(*) FROM entries WHERE deleted_at IS NULL')"
AFTER_MOODS="$(sql 'SELECT group_concat(id || ":" || mood, ",") FROM (SELECT id, mood FROM entries WHERE deleted_at IS NULL ORDER BY id)')"
AFTER_NOTES="$(sql 'SELECT COUNT(*) FROM entries WHERE notes IS NOT NULL')"
AFTER_LINKS="$(sql 'SELECT COUNT(*) FROM entry_activities')"
check "every entry kept" "$(( AFTER_ENTRIES == BEFORE_ENTRIES ))" "$BEFORE_ENTRIES -> $AFTER_ENTRIES"
[[ "$AFTER_MOODS" == "$BEFORE_MOODS" ]]; check "every mood score unchanged" "$(( $? == 0 ))"
check "all notes cleared" "$(( AFTER_NOTES == 0 ))" "notes=$AFTER_NOTES"
check "default activity links kept" "$(( AFTER_LINKS == BEFORE_DEFAULT_LINKS && AFTER_LINKS > 0 ))" "$BEFORE_DEFAULT_LINKS -> $AFTER_LINKS"
[[ "$(sql "SELECT COUNT(*) FROM activities WHERE name='Panic attack'")" == 0 ]]; check "custom activity removed" "$(( $? == 0 ))"
[[ "$(sql "SELECT COUNT(*) FROM activity_groups WHERE name='Therapy'")" == 0 ]]; check "custom group removed" "$(( $? == 0 ))"
[[ "$(sql 'SELECT COUNT(*) FROM entry_media')" == 0 ]]; check "photo rows removed" "$(( $? == 0 ))"
adb shell ls "$PHOTO" >/dev/null 2>&1; check "photo file deleted" "$(( $? != 0 ))"
[[ "$(sql "SELECT COUNT(*) FROM user_settings WHERE key = 'distress_cleanup_pending'")" == "0" ]]
check "the background cleanup finished" "$(( $? == 0 ))"
[[ "$(sql 'SELECT COUNT(*) FROM entries WHERE starred_at IS NOT NULL')" == 0 ]]; check "stars removed" "$(( $? == 0 ))"
[[ "$(sql 'SELECT COUNT(*) FROM health_metrics')" == 0 ]]; check "health data removed" "$(( $? == 0 ))"
[[ "$(sql "SELECT value FROM user_settings WHERE key='health_connect_opt_in'")" == false ]]; check "health sync off" "$(( $? == 0 ))"
[[ "$(sql "SELECT COUNT(*) FROM user_settings WHERE key IN ('app_lock','app_lock_enabled','distress_wipe_enabled')")" == 0 ]]
check "no app lock state in the database (it lives in the Keystore)" "$(( $? == 0 ))"
adb shell cat "$DBDIR/moodTracker.db" "$DBDIR/moodTracker.db-wal" 2>/dev/null | grep -c 'E2E SECRET NOTE' >"$OUT/db/raw-grep.txt"
check "secret note not recoverable from the raw DB file" "$(( $(cat "$OUT/db/raw-grep.txt") == 0 ))"

# ── 9. no way past the PIN; turning the lock off releases it ─────────────────
home; launch; sleep 2
wait_for 'resource-id="app-lock-screen"' 8
has 'forgot'; check "lock screen offers no forgot-PIN bypass" "$(( $? != 0 ))"
type_pin "$APP_PIN"; sleep 3
tap_id tab-settings; sleep 2
scroll_to_id app-lock-method-off
tap_id app-lock-method-off; sleep 2
[[ "$(node_attr app-lock-method-off selected)" == "true" ]]; check "app lock turned off in Settings" "$(( $? == 0 ))"
home; launch; sleep 3
has 'resource-id="app-lock-screen"'; check "lock off: reopen goes straight in" "$(( $? != 0 ))"
window_secure; check "screenshots allowed again with the lock off" "$(( $? == 1 ))"
shot final

grep -E '\[distress\]|FATAL EXCEPTION|ReactNativeJS.*Error' "$OUT/logcat.txt" >"$OUT/logcat-errors.txt" 2>/dev/null || true
{
  echo "| check | result | detail |"
  echo "|---|---|---|"
  printf '%s\n' "${CHECKS[@]}"
} >"$SUMMARY"
cat "$SUMMARY"
if (( NFAIL == 0 )); then kv RESULT pass; exit 0; fi
kv RESULT fail; kv REASON "$NFAIL checks failed"; exit 1
