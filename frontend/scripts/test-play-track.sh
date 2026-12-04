#!/usr/bin/env bash
#
# test-play-track.sh: device-free, credential-free self-test of scripts/lib/play-track.sh and of
# publish-on-tag.sh's use of it, against a shimmed `gplay`. Runs in pr-checks.yml.
#
# WHY: the poller once read a failed Play call (`|| echo '{}'`) as "nothing on the track" and kept
# re-delegating a live release to the uploader on every 503 (lib header has the log evidence).
# The invariant pinned here: a FAILED read returns non-zero (and the poller stops the tick without
# looking for an AAB), while a SUCCESSFUL read, even of an empty track, returns the JSON.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HERE/../.." && pwd)"
LIB="$REPO_ROOT/scripts/lib/play-track.sh"
POLLER="$HERE/publish-on-tag.sh"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin"

# gplay shim: behaviour chosen per call by $GPLAY_MODE; every call is counted.
cat > "$TMP/bin/gplay" <<'SH'
#!/usr/bin/env bash
echo x >> "$GPLAY_CALLS"
case "$GPLAY_MODE" in
  fail)  echo "Error 503 backendError" >&2; exit 1 ;;
  junk)  echo "Error 503 backendError"; exit 0 ;;   # error text on stdout with rc 0
  empty) echo '{}' ;;
  live)  echo '{"releases":[{"activeArtifacts":[{"versionCode":'"${GPLAY_VC:-21900}"'}],"releaseLifecycleState":"RELEASE_LIFECYCLE_STATE_PUBLISHED","releaseName":"x","track":"production"}]}' ;;
esac
SH
# gh shim: records that the poller went looking for an AAB (it must NOT after a failed read).
cat > "$TMP/bin/gh" <<'SH'
#!/usr/bin/env bash
echo "$*" >> "$GH_CALLS"
exit 0
SH
chmod +x "$TMP/bin/gplay" "$TMP/bin/gh"
export PATH="$TMP/bin:$PATH" PUBLISH_TEST_BIN="$TMP/bin" GPLAY_CALLS="$TMP/gplay.calls" GH_CALLS="$TMP/gh.calls"
export PLAY_READ_RETRY_S=0

pass=0 fail=0
check() { # check <name> <condition-exit-code>
  if [ "$2" -eq 0 ]; then pass=$((pass + 1)); echo "PASS $1"; else fail=$((fail + 1)); echo "FAIL $1"; fi
}

# shellcheck source=../../scripts/lib/play-track.sh
. "$LIB"

# 1. a failed read returns 1 after exactly PLAY_READ_TRIES attempts and prints nothing
: > "$GPLAY_CALLS"; out="$(GPLAY_MODE=fail PLAY_READ_TRIES=3 play_read_track p production)"; rc=$?
check "failed read -> rc 1" "$([ "$rc" -eq 1 ] && echo 0 || echo 1)"
check "failed read -> 3 attempts" "$([ "$(wc -l < "$GPLAY_CALLS")" -eq 3 ] && echo 0 || echo 1)"
check "failed read -> no stdout" "$([ -z "$out" ] && echo 0 || echo 1)"

# 2. error text on stdout with rc 0 is still a failure (not JSON)
out="$(GPLAY_MODE=junk PLAY_READ_TRIES=2 play_read_track p production)"; rc=$?
check "non-JSON stdout -> rc 1" "$([ "$rc" -eq 1 ] && echo 0 || echo 1)"

# 3. an EMPTY track is a successful read with releases = []
out="$(GPLAY_MODE=empty play_read_track p production)"; rc=$?
check "empty track -> rc 0" "$([ "$rc" -eq 0 ] && echo 0 || echo 1)"
check "empty track -> releases []" "$([ "$(printf '%s' "$out" | jq -c '.releases')" = "[]" ] && echo 0 || echo 1)"

# 4. a live track round-trips its versionCode
out="$(GPLAY_MODE=live GPLAY_VC=21900 play_read_track p production)"; rc=$?
check "live track -> rc 0 + vc" "$([ "$rc" -eq 0 ] && [ "$(printf '%s' "$out" | jq '.releases[0].activeArtifacts[0].versionCode')" = 21900 ] && echo 0 || echo 1)"

# 5. the poller: a failed read logs UNKNOWN and never goes looking for an AAB (no gh call)
VC="$(node -p "String(require('$HERE/../app.json').expo.android.versionCode)")"
: > "$GH_CALLS"
GPLAY_MODE=fail PLAY_READ_TRIES=2 SOULSYNC_PLAY_LOG="$TMP/poller.log" SOULSYNC_PLAY_HOLD_FILE="$TMP/no-hold" \
  bash "$POLLER" >/dev/null 2>&1; rc=$?
check "poller, failed read -> exit 0" "$rc"
check "poller, failed read -> logs UNKNOWN" "$(grep -q 'UNKNOWN' "$TMP/poller.log" && echo 0 || echo 1)"
check "poller, failed read -> no AAB lookup" "$([ ! -s "$GH_CALLS" ] && echo 0 || echo 1)"

# 6. the poller: the live versionCode on the track -> "already on" and still no AAB lookup
: > "$GH_CALLS"; : > "$TMP/poller.log"
GPLAY_MODE=live GPLAY_VC="$VC" SOULSYNC_PLAY_LOG="$TMP/poller.log" SOULSYNC_PLAY_HOLD_FILE="$TMP/no-hold" \
  bash "$POLLER" >/dev/null 2>&1; rc=$?
check "poller, already live -> exit 0 + 'already on'" "$([ "$rc" -eq 0 ] && grep -q 'already on' "$TMP/poller.log" && echo 0 || echo 1)"
check "poller, already live -> no AAB lookup" "$([ ! -s "$GH_CALLS" ] && echo 0 || echo 1)"

echo "play-track self-test: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
