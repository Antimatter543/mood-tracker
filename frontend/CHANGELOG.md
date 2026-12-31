# Changelog

All notable changes to SoulSync are documented here. Versions follow
[semver](https://semver.org/); each release ships an APK on GitHub Releases.

## [2.22.1] - 2026-12-31

### Changed
- **Build update for Google Play.** No changes to how the app works.

## [2.22.0] - 2026-12-25

### Added
- **Default Time Period:** a new setting chooses the period your charts open on: Week, Month, 3 Months, Year or All Time. It stays All Time unless you change it.

### Changed
- **Charts are easier to read:** Past 7 days on Home and the charts on an activity's page now have gridlines, and gridlines are clearer everywhere. Bars are coloured by mood.

Thanks to makusuko!

## [2.21.2] - 2026-12-17

### Changed
- **Smaller, faster build.** No changes to how the app works.

## [2.21.1] - 2026-12-04

### Fixed
- **Restore now replaces your data, as its warning says.** Before, restoring a backup could overwrite entries you had made since, and left other entries behind. Now your entries, activities and groups become exactly the backup's. If anything goes wrong part way, nothing changes.
- **The activity page stays open when you swipe to another period**, on Statistics and Insights, even when that period has no entries.

## [2.21.0] - 2026-12-04

### Added
- **Per Entry Activity Correlation:** a new switch in Settings. Turn it on to compare your mood on single entries with and without an activity, instead of daily averages. Handy if you log several times a day. Off by default.

Thanks to makusuko!

## [2.20.0] - 2026-12-04

### Added
- **Read a whole note on the Timeline:** tap the three dots on an entry to see its full note.
- **Good night:** Home says "Good night" from 10 PM to 5 AM, and the greeting changes at the same times as the Time of day chart.
- **The entry form says what you're doing:** "New Entry" or "Editing" with the entry's date and time, and the button says Add or Save.

Thanks to makusuko!

## [2.19.0] - 2026-12-03

### Added
- **Pick a time period on Insights too:** Statistics, Insights, the activity page and "Explore your activities" now share one period. Swipe left or right to step back and forward. It opens on All Time, as before.
- **Tap any activity to open its page:** from Statistics, Home's recent activities and "Often paired with".

### Fixed
- **Mood charts** show 10 as its own bar.
- **Timeline:** the line between entries no longer breaks between cards.

Thanks to makusuko!

## [2.18.0] - 2026-11-26

### Added
- **DD.MM.YYYY date format:** pick it in Settings > Date format to see dates written like 26.11.2026. Thanks to makusuko!

## [2.17.1] - 2026-11-17

### Fixed
- **Day health card, Rename and Delete group, Technical details:** no longer cut off at the bottom, and they scroll when you drag on the text. Thanks to JamesCullum!
- **Activity Correlation on Statistics:** the bars stay inside the card and the numbers next to them show again. Thanks to makusuko!

## [2.17.0] - 2026-11-13

### Added
- **Day health on the Timeline:** with Health Connect on, tap a day's dot to see sleep and heart rate next to your mood.
- **After low days** on Insights: how long you took to get back to 6+, and what you logged.
- **Edit an activity from its page**, and add one from "Explore your activities".

### Fixed
- **Activity dialogs** stay readable with the keyboard up on small phones.
- **Long entries** scroll properly.

Thanks to JamesCullum and makusuko!

## [2.16.2] - 2026-11-08

### Fixed
- **Calendar day card:** it now shows a day's entries in full, and the list scrolls when there are more. Thanks to makusuko!

## [2.16.1] - 2026-11-05

### Added
- **Encrypted backups:** choose the password hashing strength (Compatibility, Security or Manual) under Technical details. Thanks to JamesCullum!

### Fixed
- **Crash on first launch:** a new install could rarely crash while setting up its database. Resetting the database could fail the same way.

## [2.16.0] - 2026-11-02

### Added
- **Encrypted backups:** lock backups with a password.
- **Import from Daylio**, photos included.
- **Mood chart:** the expanded chart shows each day's low and high, and every entry.
- **Top 3 activities** on Insights.
- **Floating Back and Save** on long entries.

### Fixed
- **Tapping a reminder** opens a new entry, even from a closed app.
- **Layout** on phones with a notch or on-screen nav buttons.
- **Notification icon** in the status bar.

Thanks to makusuko and JamesCullum for these!

## [2.15.0] - 2026-09-28

### Changed
- **A redesigned Timeline.** Each day shows its entry count and average mood, and a mood line runs down the page with each entry's score. Tap an entry to edit it; delete is under the "..." button and can still be undone. A "Back to top" button appears when you scroll deep.

### Fixed
- **Fast scrolling no longer jumps you back to a more recent date.**
- **Statistics dates follow your date format setting.**

## [2.14.0] - 2026-09-19

### Added
- **Date format setting** (System / MM/DD/YYYY / DD/MM/YYYY / YYYY-MM-DD) under Settings >
  Appearance & Behavior, requested by a Play reviewer ("is there a way I can change the MM/DD
  format to DD/MM? I'm from a different country"). Each choice shows today's date as a live
  example. "System default" follows your device's locale, which is what the app did before, so
  nothing changes unless you pick a format. It applies everywhere a date is written: the Home
  header, Timeline day headings and bin, chart x-axis labels, the calendar day summary, activity
  insights, recovery episodes, the entry date picker and the Health Connect sync line.

### Fixed
- **Chart x-axis dates are no longer always US order.** The Month and 3 Months axis labels were
  hardcoded to MM/DD for every user; they now follow the setting above (and, by default, the
  device locale).

## [2.13.1] - 2026-09-13

### Fixed
- **The streak tile no longer cuts off its label** when a custom date range is active ("Best streak in
  peri…" is now "Best streak"; the dates above the charts already say which period).

## [2.13.0] - 2026-09-13

### Added
- **Pick your own date range on Statistics.** Tap the dates under the Week / Month / 3 Months
  pills to open a calendar, choose any start and end day (a few days, a specific week, several
  months), and every chart on the page shows just the entries between them. Tap the small ✕ next
  to the dates to come back to the present, or pick any pill to leave the custom range.

### Fixed
- **Timeline no longer jumps back to the top when you scroll deep.** Scrolling a long way down
  the Timeline (slowly or with fast flicks) could throw you back to the top, blank the list for a
  moment, or stop you reaching your oldest entries. The list now keeps its place through
  refreshes, loads older pages without skipping an entry, and stays smooth when many entries are
  loaded. The last entry also clears the floating + button instead of sitting underneath it.
- **The "current streak" tile only shows when you are looking at the present.** A range that ends
  in the past shows the best streak in that period instead.
- **"All time" consistency is measured from your first entry**, not a fixed 365 days, so a newer
  user sees an honest percentage.

## [2.12.0] - 2026-09-11

### Added
- **Health Connect is now available in the Google Play build.** Sleep, heart rate, heart rate
  variability and resting heart rate can sit alongside your mood in Insights. It is opt-in from
  Settings, reads only what you allow, and everything stays on your device. This also fixes the
  crash when tapping Connect in the previous Play build.

## [2.11.2] - 2026-09-06

### Fixed
- **Changes to your activities show up everywhere straight away.** Creating an activity while
  logging a mood, or renaming, reordering or deleting an activity group, updated the picker you
  were looking at but left Home's "Recent activities" and "Explore your activities" showing the
  old list until you switched tabs and came back. Every screen now updates at once.
- **Turning Health Connect on or off updates the charts straight away.** Syncing or turning it
  off used to leave the Statistics and Insights health charts drawing data that had already
  changed, again until you navigated away and back.
- **A quick double-tap on Submit no longer saves the same entry twice.** Tapping the entry
  form's Submit button twice in fast succession could create two identical entries. The button
  now saves once per tap, greys out while the entry is being written, and comes back if the
  save fails so you can try again. The same applies to saving an edit to an existing entry.

## [2.11.1] - 2026-09-04

### Fixed
- **Home no longer goes blank after you add an entry.** Saving a mood could leave Home showing
  nothing at all, no greeting, no cards, just the tab bar and the + button, and switching tabs
  didn't bring it back; only closing and reopening the app did. The page's fade-in animation was
  the cause, and it has been removed from every screen that still had it. Home, Insights and
  Settings now appear the same way Statistics and Timeline already did.
- Long activity names no longer break in the middle of a word. "Unmotivated" and "Overwhelmed"
  used to render as "Unmotivate / d" and "Overwhelm / ed" in the entry form's activity picker.
  A name too wide for its chip is now shown a little smaller instead, and only a single
  unbreakably long word is shortened with an ellipsis. Chips stay the same height either way, so
  the rows still line up.
- Activity names keep the same treatment when the system font size is turned up.
- The **Time of Day** card no longer compares a part of the day with itself. When all your
  entries so far land in one part of the day it says so and invites you to log at other times,
  instead of claiming you feel "best in the Afternoon and toughest at Afternoon". If every part
  of the day you've logged averages the same, it says that too.

## [2.11.0] - 2026-09-04

### Added
- **Mood trend charts you can actually read.** The trend line on Statistics is now painted in
  your mood colours (greens up high, ambers and reds down low) with a full 0–10 scale drawn
  behind it, so a 5 and a 7 finally look different. Press and hold anywhere on the chart to
  scrub through it: a cursor snaps from day to day and shows that day's average plus the last
  entry you wrote, with a gentle tick as you move. Tap the chart (or the expand button) to open
  it full-screen, where a **Fit** switch zooms the scale to your own range.
- **Swipe through time on Statistics.** Swipe the charts right to step back one period (week,
  month, quarter, year), left to come forward. The arrows still work, the swipe is just quicker.

### Changed
- Every tab's title now sits on the same line. Timeline, Statistics and Settings used to start
  higher up the screen than Home and Insights.
- **Average mood by day** is drawn by SoulSync itself now: bars in your mood colours with the
  value on top, and a day with no entries shows no bar instead of a misleading zero.
- The trend's x-axis is a real time axis. A week you didn't log is now a dashed gap of the right
  width, and the "7-day" / "14-day" trend lines are averages over days, as labelled, not over
  entries.

### Removed
- The third-party charting library the app started with. Every chart is now our own, which
  is what made the hold-to-scrub and full-screen views possible.

## [2.10.0] - 2026-09-04

### Added
- **Deleted something by accident? Take it back.** Deleting a timeline entry now shows an
  **Undo** banner, and everything you delete waits in a new **Recently deleted** bin (the
  trash icon beside the Timeline search box) for 30 days. Restore an entry and it comes back
  exactly as it was, same photos, same activities. Binned entries stay out of your stats,
  streaks, charts and backups until you restore them, and "Delete forever" is still there
  when you really mean it.
- **Your groups, your order.** Long-press a group name to enter move mode — the list collapses
  to just the group names so you can drag them into whatever order suits you. Rename groups,
  and deleting one now tells you exactly what it takes with it ("2 activities and their history
  from 5 entries") — with the option to move those activities to another group first instead.
- **Activities can change homes.** Editing an activity now lets you move it to a different
  group, keeping its whole entry history intact.
- **Reminders, plural.** The single daily reminder is now a full list — add a morning check-in,
  an afternoon nudge, an evening wind-down, each with its own name, time and on/off switch
  (Settings → Reminders). Your existing reminder carries over automatically.

## [2.9.0] - 2026-08-29

### Added
- **Look back through your stats.** New arrows on the Statistics tab let you step back through
  past weeks, months, 3-month stretches, and years — see how any earlier stretch compared. Tap the
  date range to jump back to today. Every step is the same length, so your averages stay comparable.
- When viewing a past period, the streak tile shows your **best streak in that period** instead of
  a misleading "current" streak.

### Fixed
- Stat windows are now exactly 7/30/90/365 days — the old "week" quietly covered 8 days, which
  could push logging consistency above 100%.

## [2.8.0] - 2026-07-26

### Added
- **Star your favorite moments.** Tap the star on any timeline entry to pin it. A new "Starred"
  filter in the Timeline shows just your starred entries — and it works together with search and
  the mood filters. Stars are kept in backups too.
- **Mood calendar.** A new calendar on the Statistics tab shows each day colored by your mood —
  browse any month, not just this one. Pick an activity to see dots on the days you logged it,
  and tap a day to see that day's entries.

## [2.7.0] - 2026-07-23

### Added
- **Activity Carryover (optional).** Turn it on in Settings to count an activity toward your mood
  for its later entries and into the next day — with a weight that fades over about 36 hours — instead
  of only the day you log it. Off by default; it only shapes the Activity Correlation insight on the
  Statistics tab.
- **Explore your activities, right on Home.** The activity explorer moved from Statistics to the
  bottom of the Home tab — showing your top 10 most-logged activities with a "See all" expander.
  Search still covers every activity.

### Improved
- **One swipeable health card.** The separate sleep, heart rate, resting heart rate, and HRV
  mood cards merged into a single card — swipe or tap the arrows to switch between metrics.
  Less scrolling, same insights.

## [2.6.0] - 2026-07-17

### Added
- **Explore any activity in depth:** mood distribution, reliably-good vs hit-or-miss, and how it compares to your usual.
- **Search your timeline** by text and filter it by mood.
- **Edit or back-date an entry's date and time.**

### Improved
- **Smarter mood-driver insights** — what lifts your mood and what keeps it steady.
- **One-tap backup and restore**, now including your photos.

### Fixed
- **More reliable saving** (real database transactions); the Statistics tab no longer goes blank.

## [2.5.0] - 2026-07-13

### Added
- **See the numbers behind your patterns.** Each Health Connect card (sleep, heart rate, resting
  heart rate, HRV) now shows the actual stats — the correlation strength (r), a p-value, and how many
  days it's based on (n) — with a plain-language read like "moderate positive · statistically
  significant" and a tap-to-explain "?" for what each number means. It stays honest about small
  samples: fewer days means treat it lightly.
- **Heart rate variability, properly shown.** HRV now reliably appears as its own card and in the
  mood-over-time overlay. (Previously it couldn't: the app requested HRV but never declared the
  permission, so it was never actually granted — now fixed.)

### Fixed
- **Resting heart rate now works with Fitbit (and similar devices).** Fitbit shares only a daily
  resting heart rate with Health Connect — not continuous readings — so the app was collapsing to a
  single recent number. It now reads your dedicated daily resting heart rate directly, and the
  resting-HR card shows up even when your device shares nothing else. (Average heart rate still needs
  a device that shares continuous readings; if yours doesn't, that card simply stays hidden rather
  than showing a misleading value.)

> **After updating:** version 2.5.0 asks for two new Health Connect permissions (resting heart rate
> and HRV). If you connected before, tap Connect again — or toggle Health Connect off and on in
> Settings — to grant them, then the resting-HR and HRV cards will populate.

## [2.4.0] - 2026-07-13

### Added
- **Explore any activity in detail.** A new "Explore your activities" section on the Statistics tab lets you
  search for an activity and open a full picture of it — how your mood is distributed on those days, whether
  it tends to be "reliably good" or "hit or miss," how it compares to your usual mood, and which activities
  you most often pair it with.
- **Health Connect does more — and brings in your history.** Alongside sleep and heart rate, SoulSync can now
  read **heart-rate variability (HRV)** and shows how it and your **resting heart rate** line up with your
  mood, plus a new overlay chart that plots any of them against your mood day by day. Connecting now **pulls
  in your whole history at once** (not just the last 30 days), so the patterns show up right away instead of
  after "a few more days." Still processed on-device only, opt-in, and never shared.
- **Set the time of an entry, not just the date.** The entry form now has separate "Entry date" and
  "Entry time" fields, so you can log (or back-date) a mood to a specific time of day. Changing the date
  keeps the time you set, and vice versa.

### Fixed
- **Health Connect works on Android 14, 15 and 16.** It no longer wrongly reports itself as unsupported on
  newer Android versions, so you can connect it on modern phones (including the Pixel 8/9 line).
- **Home updates the moment you log a mood.** Adding a mood while you're on the Home tab now refreshes
  Today's Mood, your streak, and the charts immediately — no more waiting, or switching tabs and back, to
  see it appear.
- **The Timeline no longer shows "add your first entry" when it can't load.** If a read hiccupped, the
  Timeline used to blank out and look like an empty app even when you had entries. It now shows a clear
  "Couldn't load your entries" with a **Try again** button, and if a refresh fails it keeps the entries
  already on screen instead of clearing them.
- **Saving now tells you when something goes wrong.** Adding, editing, or deleting an entry used to fail
  silently — the form just sat there. If a save can't complete you now get a message and your work is kept
  so you can retry.
- **Entries save reliably and completely.** Under the hood, writes now run in a real database transaction,
  so a rare mid-save error can no longer leave an entry saved without its activities (or create a duplicate
  on retry).
- **A mood of 0 shows correctly.** A genuine 0 mood used to display as "No entry yet" on Home, and a 30-day
  average of 0 showed "-- / 10". Both now show the real value.

## [2.3.6] - Unreleased

### Fixed
- **Your backups now include your photos.** Previously, exporting your data and importing it on a
  new phone (or a fresh install) brought over your entries, activities and settings — but your photos
  came up blank, because only a reference to each image was saved, not the image itself. Exports now
  embed the actual photos, so exporting and importing carries your pictures across devices and
  installs along with everything else. (Older backup files still import as before; only their photos
  won't appear.)

## [2.3.5] - Unreleased

### Changed
- **The Mood Heatmap now shows your most recent days on the left.** Week columns are reversed so
  the latest week sits on the left edge and older weeks extend to the right — your recent moods are
  visible the moment the heatmap opens, with no scrolling. The day-of-week rows (Mon at the top,
  Sun at the bottom) are unchanged, and the month labels move with their columns.

### Fixed
- **Timeline no longer goes blank after rapid tab-switching.** When you moved quickly between
  tabs (or added an entry and jumped straight to Timeline), the Timeline list could occasionally
  render empty until you reopened the app. An overlapping data-load could finish out of order and
  wipe the freshly-loaded list; Timeline now ignores any stale load that finishes late, so the
  list stays put. (Same class of fix as the earlier Home-screen blank fix.)

## [2.0.0] - 2026-06-12

### Changed
- **Upgraded the app's foundation (Expo SDK 52 → 56, React Native 0.76 → 0.85).** This is an
  internal platform/tooling upgrade that keeps SoulSync current with security patches, the Android
  toolchain, and the libraries it's built on. The supported Android version range is unchanged for
  the devices SoulSync targets.
- **No feature changes and no data changes.** Your entries, photos, and settings are untouched —
  the on-device database and its migrations carry over exactly as before (verified via an
  install-over-the-old-version data-survival test before release). Everything you could do in 1.2.x
  you can still do; nothing was removed.

### Internal (no user impact)
- Dropped the bundled navigation library in favour of the router's built-in navigation (SDK 56).
- Migrated the test suite off the deprecated React test renderer; all 348 tests pass on the new
  stack. Animations, charts, notifications, and the in-app overlay dialogs were re-verified on the
  new architecture.

## [1.2.3] - 2026-06-12

### Fixed
- **Mood entry form is now fully interactive.** The "add mood" picker (and every
  control in the entry form) did not respond to touch on some devices. Root cause:
  the form used a native modal, which on this app's rendering engine routed touches
  into a separate window where they were silently dropped. The entry form — and all
  other dialogs (settings theme picker, activity editor, icon picker, photo viewer) —
  now render as in-app overlays, so taps, swipes, and scrolling all work reliably.
- The mood number picker scrolls smoothly again, the Continue/Submit buttons respond,
  and Android's back button closes an open form/dialog without leaving the app.

## [1.2.2] - 2026-06-08

### Fixed
- Attempted fix for unresponsive controls inside the mood entry modal (added gesture
  handling at the app root and per modal). Superseded by 1.2.3, which addresses the
  underlying cause.

## [1.2.1] - 2026-06

### Changed
- Deterministic versioning + one-command release pipeline (`scripts/release.sh`).

## [1.2.0] - 2026-06

### Fixed
- Statistics no longer white-screens on a fresh/empty database.
- Entry forms scroll so the Continue button is reachable on short screens.
- Chart x-axis labels no longer overlap on year / all-time ranges; heatmap and trend
  axes show the year at boundaries.
- White framing around the floating tab bar removed (window background follows theme).
