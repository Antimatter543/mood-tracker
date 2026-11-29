import { Tabs } from "expo-router";

import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';

import { useCallback, useMemo, useEffect, useRef } from "react";
import { AppState, AppStateStatus, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as SystemUI from "expo-system-ui";
import { DataProvider } from "../../context/DataContext";
import { bumpDataVersion } from "../../context/dataRefreshStore";
import { useThemeColors } from "@/styles/global";
import { SettingsProvider, useSettings } from "@/context/SettingsContext";
import { initializeDatabase } from "@/databases/database";
import { DATABASE_NAME } from "@/databases/writeTransaction";
import { SQLiteProvider, useSQLiteContext } from "expo-sqlite";
import { localDateString } from "@/databases/dateHelpers";
import { loadStreakStats } from "@/components/visualisations/loadStreakStats";
import { reconcileReminders } from "@/lib/notifications";
import { enabledReminders, parseReminders } from "@/lib/reminders";
import { OverlayProvider } from "@/context/OverlayHost";
import { buildTabBarStyle } from "@/lib/tabBarStyle";
import { TimeframeProvider, useTimeframe } from "@/context/TimeframeContext";
import { TAB_BUTTON_TEST_IDS } from "@/lib/tabTestIds";
import { now } from "@/lib/clock";
import { runDailyHealthSyncIfDue } from "@/lib/healthDailySync";
import PeriodSwipe from '@/components/PeriodSwipe';

export default function RootLayout() {
    // The app-wide "a write happened → reload" trigger. It bumps the external
    // data-version store, which every data-reading screen subscribes to via
    // useDataRefresh. (We deliberately do NOT keep a `refreshCount` in React
    // state here: handing that down through DataContext did NOT reach the
    // bottom-tab screens for in-place updates — device-proven, see
    // context/dataRefreshStore.ts. The store's imperative notify does.)
    const refetchEntries = useCallback(() => {
        bumpDataVersion();
    }, []);


    return (
        <SQLiteProvider databaseName={DATABASE_NAME} onInit={initializeDatabase}>
            <DataProvider value={{ refetchEntries }}>
                <SettingsProvider>
                    <TimeframeProvider>
                        {/* OverlayProvider hosts our in-tree native-<Modal> replacement.
                            It MUST sit inside SQLite/Data/Settings so the overlays it
                            mounts (entry form, settings dropdown) can read those
                            contexts, and its overlay slots render after <Tabs> so they
                            paint above the floating tab bar. See context/OverlayHost.tsx. */}
                        <OverlayProvider>
                            <NotificationReArm />
                            <HealthDailySync />
                            <TabNavigator />
                        </OverlayProvider>
                    </TimeframeProvider>
                </SettingsProvider>
            </DataProvider>
        </SQLiteProvider>
    );
}

/**
 * Renders nothing — holds the reminder re-arm effect. Lives inside the
 * SettingsProvider + SQLiteProvider tree so it can read settings + query the DB.
 *
 * Re-arms on mount (cold boot / navigation return) and on every transition to
 * the foreground, because the OS can silently drop scheduled notifications.
 * Also re-runs whenever the reminder list changes, since `settings.reminders` is
 * a dependency — that is what makes an edit in Settings take effect immediately.
 * Notifications are non-critical, so all errors are caught and never crash.
 */
function NotificationReArm() {
    const db = useSQLiteContext();
    const { settings } = useSettings();
    const appState = useRef(AppState.currentState);

    const reArm = useCallback(async () => {
        try {
            const reminders = parseReminders(settings.reminders);
            const todayKey = localDateString(now());

            // Nothing to arm: reconcile anyway (it cancels anything stale the OS
            // still holds) but skip the streak query — the copy it feeds is only
            // used by notifications we're not scheduling.
            if (enabledReminders(reminders).length === 0) {
                await reconcileReminders({
                    reminders,
                    currentStreak: 0,
                    todayKey,
                    entryDates: [],
                });
                return;
            }

            // `days` = distinct LOCAL days with an entry, for the "already
            // logged today?" check.
            const { current, days } = await loadStreakStats(db, todayKey);

            await reconcileReminders({
                reminders,
                currentStreak: current,
                todayKey,
                entryDates: days,
            });
        } catch (e) {
            // Notifications are non-critical; never crash the app.
            console.warn('[notifications] re-arm failed:', e);
        }
    }, [db, settings.reminders]);

    useEffect(() => {
        // Re-arm on mount.
        reArm();

        // Re-arm whenever the app comes to the foreground.
        const sub = AppState.addEventListener('change', (state: AppStateStatus) => {
            if (appState.current.match(/inactive|background/) && state === 'active') {
                reArm();
            }
            appState.current = state;
        });
        return () => sub.remove();
    }, [reArm]);

    return null;
}

/** Renders nothing: runs the optional daily Health Connect sync on launch and on foreground. */
function HealthDailySync() {
    const db = useSQLiteContext();
    const appState = useRef(AppState.currentState);

    useEffect(() => {
        const run = () => {
            runDailyHealthSyncIfDue(db).then((synced) => {
                if (synced) bumpDataVersion();
            });
        };
        run();
        const sub = AppState.addEventListener('change', (state: AppStateStatus) => {
            if (appState.current.match(/inactive|background/) && state === 'active') run();
            appState.current = state;
        });
        return () => sub.remove();
    }, [db]);

    return null;
}

function TabNavigator() {
    const colors = useThemeColors(); // Now this will work because it's inside SettingsProvider
    const insets = useSafeAreaInsets();

    // Paint the native window root background to the theme background. Without
    // this, Android's default window background (white) peeks through around the
    // floating, rounded-top tab bar (its corner radii + the safe-area strip
    // below it), framing the nav bar in white on dark/coloured themes. Reactive
    // to theme changes so it always matches the active palette.
    useEffect(() => {
        SystemUI.setBackgroundColorAsync(colors.background).catch(() => {
            // Cosmetic only — never crash if the native module is unavailable.
        });
    }, [colors.background]);

    const { periodLabel } = useTimeframe();

    // Memoize the screen options to prevent unnecessary re-renders
    const screenOptions = useMemo(() => ({
        // NO navigator header on ANY tab. Every screen instead opens with the
        // in-page <PageHeader/> (glyph + title + optional subtitle, then straight
        // into content) — see components/PageHeader.tsx.
        //
        // Before this, only Settings set `headerShown: false`, so the other four
        // tabs rendered react-navigation's title bar pinned at the very top of
        // the screen — and Insights ALSO drew its own in-page title underneath
        // it (two competing headers), while Timeline/Statistics had the bar and
        // no in-page title at all. The bottom tab bar already says which page
        // you're on, so the bar is pure duplication.
        //
        // With the navigator header gone, the top safe-area inset is the page's
        // own responsibility — `Layout` (components/PageContainer.tsx) applies
        // it, so every screen must render inside a <Layout>.
        //
        // Per-screen `title` is kept: with the header hidden it only feeds the
        // tab bar label.
        headerShown: false,
        // Style of the view wrapping each tab's screen content — paint it the
        // theme background so no white shows around the floating tab bar or under
        // short screens. NOTE: react-navigation v7 (embedded in expo-router v6 /
        // SDK 56) RENAMED this option from `sceneContainerStyle` to `sceneStyle`
        // (see node_modules/expo-router/.../bottom-tabs/types.d.ts). The old name
        // was silently dead after the SDK-56 upgrade, which is what let Android's
        // default white window peek through the tab bar's rounded corners.
        sceneStyle: {
            backgroundColor: colors.background,
        },
        // Tab bar styling — floating rounded feel, grown by the bottom safe-area
        // inset so labels/icons clear the Android nav buttons (see
        // buildTabBarStyle for the full rationale).
        tabBarStyle: buildTabBarStyle(colors, insets.bottom),
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.overlays.textSecondary,
    }), [colors, insets.bottom]);
    return (
        // Belt-and-braces with sceneStyle + SystemUI: a flex:1 themed backdrop
        // behind the whole navigator guarantees the area framing the floating,
        // rounded-top tab bar is the theme background on every theme, never the
        // default white window.
        <View style={{ flex: 1, backgroundColor: colors.background }}>
        <Tabs screenOptions={screenOptions}>
            {/* `title` here only labels the TAB (headerShown is false for all of
                them); the on-screen page title lives in each screen's
                <PageHeader/>. Keep the two in step. `tabBarButtonTestID` is
                the button's Android resource-id, which Maestro taps by
                (`tapOn: id: tab-home`); see lib/tabTestIds.ts. */}
            <Tabs.Screen name="index" options={{
                title: 'Home',
                tabBarButtonTestID: TAB_BUTTON_TEST_IDS.index,
                tabBarIcon: ({ color, focused }) => (
                    <Ionicons name={focused ? 'home-sharp' : 'home-outline'} color={color} size={30} />
                ),
            }}
            />

            <Tabs.Screen name="periodwindow" options={{
                tabBarLabel: ({ color, focused }) => (
                    <PeriodSwipe>
                        <Text
                            numberOfLines={1}
                            adjustsFontSizeToFit
                            minimumFontScale={0.6}
                            style={{textAlign: 'center', fontSize: 11, fontWeight: '500', color: color, marginTop: -1, maxWidth: 110}}
                        >{periodLabel}</Text>
                    </PeriodSwipe>
                ),
                tabBarButtonTestID: TAB_BUTTON_TEST_IDS.periodwindow,
                tabBarIcon: ({ color, focused }) => (
                    <PeriodSwipe>
                        <Ionicons name={focused ? 'calendar' : 'calendar-outline'} color={color} size={24} />
                    </PeriodSwipe>
                ),
            }} />

            <Tabs.Screen name="stats" options={{
                title: 'Statistics',
                tabBarButtonTestID: TAB_BUTTON_TEST_IDS.stats,
                tabBarIcon: ({ color, focused }) => (
                    <Ionicons name={focused ? 'stats-chart' : 'stats-chart-outline'} color={color} size={24} />),
            }} />

            <Tabs.Screen name="timeline" options={{
                title: 'Timeline',
                tabBarButtonTestID: TAB_BUTTON_TEST_IDS.timeline,
                tabBarIcon: ({ color, focused }) => (
                    <MaterialCommunityIcons name={focused ? 'timeline-text' : 'timeline-text-outline'} color={color} size={30} />
                ),
            }} />

            <Tabs.Screen name="insights" options={{
                title: 'Insights',
                tabBarButtonTestID: TAB_BUTTON_TEST_IDS.insights,
                tabBarIcon: ({ color, focused }) => (
                    <Ionicons name={focused ? 'bulb' : 'bulb-outline'} color={color} size={28} />
                ),
            }} />

            <Tabs.Screen name="settings" options={{
                title: 'Settings',
                tabBarButtonTestID: TAB_BUTTON_TEST_IDS.settings,
                tabBarIcon: ({ color, focused }) => (
                    <Ionicons name={focused ? 'settings-sharp' : 'settings-outline'} color={color} size={30} />
                ),
            }} />
        </Tabs>
        </View>
    )

}