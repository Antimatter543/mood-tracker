# shellcheck shell=bash
#
# play-track.sh: the ONE reader of SoulSync's Google Play track state, sourced by
# frontend/scripts/publish-on-tag.sh (the 30-min cron poller) and scripts/publish-to-play.sh
# (the uploader). Ported from Origo's scripts/lib/play-track.sh (reader only).
#
# WHY A SHARED READER: both scripts used to inline
#   TRACK_JSON="$(gplay tracks releases list ... 2>/dev/null || echo '{}')"
# which turns a FAILED read into "the track is EMPTY". `tracks releases list` returns
# `Error 503 backendError` on many :00/:30 ticks (gplay audit list, 2026-09-30), so the poller
# kept deciding "2.19.0 is not on the track", downloaded the AAB and re-ran publish-to-play.sh
# for a release that had been live for hours (~/ops/runtime/soulsync-play.log: "AAB ready ...
# delegating" on 12-02 06:30, 08:30, 12:00, 13:30, 18:30 and 12-03 09:00 UTC, every one of them
# for an already-published versionCode). It stayed harmless only because the uploader's own
# read usually succeeded, and when it did not, Play rejected the re-upload (403 "Version code
# 21500 has already been used", 2026-09-30). A read that failed is UNKNOWN, never ABSENT:
# every caller must treat a non-zero return as "retry later", never as "nothing on the track".
#
# Shape of a good read:
#   {"releases":[{"activeArtifacts":[{"versionCode":21900}],
#                 "releaseLifecycleState":"RELEASE_LIFECYCLE_STATE_PUBLISHED",
#                 "releaseName":"2.19.0","track":"production"}]}
# An empty track is a successful read too (`{}` or `{"releases":[]}`): it is the OBJECT check
# below that separates "read fine, nothing there" from "gplay printed an error / nothing".

# play_read_track <package> <track>
#   stdout: the track JSON with `.releases` guaranteed to be an array; return 0.
#   return 1 when every attempt failed (network, 503, auth, non-JSON output).
#   Env: PLAY_READ_TRIES (default 3), PLAY_READ_RETRY_S (default 15). Three tries 15 s apart
#   ride out a transient 503 inside one tick without stretching a cron run past a minute.
play_read_track() {
  local pkg="$1" track="$2" tries="${PLAY_READ_TRIES:-3}" delay="${PLAY_READ_RETRY_S:-15}"
  local out i
  for ((i = 1; i <= tries; i++)); do
    if out="$(gplay tracks releases list --package "$pkg" --track "$track" 2>/dev/null)" \
       && printf '%s' "$out" | jq -e 'type == "object"' >/dev/null 2>&1; then
      printf '%s' "$out" | jq -c '.releases //= []'
      return 0
    fi
    [ "$i" -lt "$tries" ] && sleep "$delay"
  done
  return 1
}
