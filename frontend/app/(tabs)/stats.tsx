import { useMemo, useState, useCallback } from 'react';
import { View, StyleSheet } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Layout } from '@/components/PageContainer';
import { PageHeader, pageHeaderFullHeightInset } from '@/components/PageHeader';
import { LAYOUT_CONTENT_PADDING, LAYOUT_FAB_CLEARANCE } from '@/styles/layout';
import { EmptyState } from '@/components/EmptyState';
import { useDataRefresh } from '@/hooks/useDataRefresh';
import { TOTAL_ENTRIES_IN_RANGE } from '@/components/visualisations/queries';
import SectionHeader from '@/components/SectionHeader';
import StatSummaryCard from '@/components/visualisations/StatSummaryCard';
import MoodTrendChart from '@/components/visualisations/MoodTrendChart';
import DailyMoodChart from '@/components/visualisations/DailyMoodBar';
import MoodHistogram from '@/components/visualisations/Scatterplot';
import CustomHeatmap from '@/components/visualisations/CustomHeatMap';
import MoodCalendar from '@/components/visualisations/MoodCalendar';
import TimeOfDayChart from '@/components/visualisations/TimeOfDayChart';
import ActivityCorrelationChart from '@/components/visualisations/ActivityCorrelationChart';
import MonthOverMonthCard from '@/components/visualisations/MonthOverMonthCard';
import TimeframeSelector from '@/components/TimeframeSelector';
import PeriodNavigator from '@/components/PeriodNavigator';
import PeriodSwipe from '@/components/PeriodSwipe';
import PeriodHeader from '@/components/PeriodHeader';
import { useThemeColors } from '@/styles/global';
import { useTimeframe } from '@/context/TimeframeContext';
import { useActivityPage } from '@/hooks/useActivityPage';

/** Fallback used until the sticky header reports its real height via onLayout. */
const DEFAULT_HEADER_HEIGHT = 96;

const StatisticsContent = ({ onOpenActivity }: { onOpenActivity: (activityId: number) => void }) => {
  const colors = useThemeColors();
  const db = useSQLiteContext();
  const { periodLabel, periodWindow, timeframe, setTimeframe, isCustom } = useTimeframe();
  // Empty period check (count over the active window). `null` = still loading
  // (render nothing to avoid a flash of empty charts before the count returns).
  const [hasEntries, setHasEntries] = useState<boolean | null>(null);

  // Focus-aware refetch: runs on every focus gain (so returning to this tab
  // always reflects entries added on other tabs — no app reopen) and re-runs
  // while focused whenever the data version changes (data is written to anywhere).
  const loadHasEntries = useCallback(() => {
    let active = true;
    const { start, end } = periodWindow;
    db.getFirstAsync<{ count: number }>(TOTAL_ENTRIES_IN_RANGE, [start, end])
      .then((row) => {
        if (active) setHasEntries((row?.count ?? 0) > 0);
      })
      .catch(() => {
        // On a query error, fall back to showing the charts (they degrade
        // gracefully) rather than hiding everything.
        if (active) setHasEntries(true);
      });
    return () => {
      active = false;
    };
  }, [db, periodWindow]);
  useDataRefresh(loadHasEntries, [db, periodWindow]);
  // Measure the sticky header instead of hardcoding paddingTop: 120 — the
  // header height varies with font scaling / description length.
  const [headerHeight, setHeaderHeight] = useState(DEFAULT_HEADER_HEIGHT);

  const onHeaderLayout = useCallback(
    (e: { nativeEvent: { layout: { height: number } } }) => {
      const h = e.nativeEvent.layout.height;
      if (h > 0 && Math.abs(h - headerHeight) > 1) setHeaderHeight(h);
    },
    [headerHeight],
  );

  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: {
          flex: 1,
        },
        scrollView: {
          flex: 1,
        },
        stickyHeader: {
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          backgroundColor: colors.background,
          paddingTop: 12,
          paddingBottom: 12,
          zIndex: 1000,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
          shadowColor: '#000',
          shadowOffset: { width: 0, height: 2 },
          shadowOpacity: 0.15,
          shadowRadius: 4,
          elevation: 6,
          alignItems: 'center',
        },
        content: {
          // Same gutter as the page title above it and as every scrolling
          // screen's content (Layout's scrollContent padding) — see
          // styles/layout.ts.
          paddingHorizontal: LAYOUT_CONTENT_PADDING,
          // Measured header height + a small gap, instead of a magic 120.
          paddingTop: headerHeight + 12,
          paddingBottom: LAYOUT_FAB_CLEARANCE,
        },
        chartsContainer: {
          gap: 4,
        },
      }),
    [colors, headerHeight],
  );

  // Still counting — render nothing briefly to avoid flashing empty charts.
  if (hasEntries === null) {
    return <View style={styles.container} />;
  }

  // Empty period (for a brand-new user that's also an empty database): one
  // calm empty state instead of a wall of empty charts.
  // Nothing on All Time = an empty database: a brand-new user. Keep the
  // calm first-run state (no picker: there is no other period to look at).
  if (!hasEntries && timeframe === 'alltime' && !isCustom) {
    return (
      <EmptyState
        icon="bar-chart-2"
        title="No data yet"
        subtitle="Log your mood to see your statistics. Your charts and patterns will appear here."
      />
    );
  }

  if (!hasEntries) {
    return (
      <View style={styles.container}>
        {/* In-flow picker (not the absolute sticky one), so an empty period
            still offers the pills and chevrons that leave it. */}
        <PeriodHeader />
        <PeriodSwipe
          style={styles.scrollView}
          // The header above is in flow, so don't reserve its height:
          // paddingTop stays 12 instead of headerHeight + 12.
          contentContainerStyle={[styles.content, { flexGrow: 1, paddingTop: 12 }]}
        >
          <EmptyState
            icon="bar-chart-2"
            title={`No entries for ${periodLabel}`}
            subtitle="Swipe left or right to look at another period, or log your mood — your charts and patterns will appear here."
          />
        </PeriodSwipe>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* Sticky header positioned above the ScrollView */}
      <View style={styles.stickyHeader} onLayout={onHeaderLayout}>
        {/* No pill is lit under a custom range: `timeframe` still reports a
            LENGTH-equivalent preset for the charts' bucketing (see
            TimeframeContext), and lighting that pill would claim the user picked
            it. Tapping any pill clears the range. */}
        <TimeframeSelector
          selectedTimeframe={isCustom ? null : timeframe}
          onTimeframeChange={setTimeframe}
        />
        {/* Steps through periods of the selected length. Replaces the old
            static "Past month" line — that text couldn't stay truthful once the
            user can page backwards, so the header now shows the real range. */}
        <PeriodNavigator />
      </View>

      {/* The charts scroll vertically and PAGE horizontally: a swipe right steps
          to the previous period, left to the next — the same two moves as the
          chevrons above, which stay the accessible path. Deliberately wraps only
          the charts, so the header's pills keep their own touch behaviour. */}
      <PeriodSwipe
        style={styles.scrollView}
        contentContainerStyle={styles.content}
        contentStyle={styles.chartsContainer}
      >
        {/* SECTION 1 — OVERVIEW */}
        <SectionHeader label={`Overview for ${periodLabel}`} />
        <StatSummaryCard />
        <MoodTrendChart />

        {/* SECTION 2 — PATTERNS */}
        <SectionHeader label={`Patterns for ${periodLabel}`} />
        <DailyMoodChart />
        <TimeOfDayChart />
        <MoodHistogram />
        <CustomHeatmap />
        <MoodCalendar />

        {/* SECTION 3 — ACTIVITIES */}
        <SectionHeader label={`Activities for ${periodLabel}`} />
        <ActivityCorrelationChart onOpenActivity={onOpenActivity} />
        <MonthOverMonthCard />
        {/* "Explore your activities" (ActivityExplorer) moved to the bottom of
              the Home tab — see app/(tabs)/index.tsx. */}
      </PeriodSwipe>
    </View>
  );
};

// expo-router screen-level error boundary: a render throw in Stats (e.g. the
// historical empty-db heatmap RangeError) shows a recoverable "Try again"
// fallback instead of white-screening until restart. See
// components/ScreenErrorFallback.tsx.
export { ScreenErrorBoundary as ErrorBoundary } from '@/components/ScreenErrorFallback';

export default function Stats() {
  // The activity page is hosted here, ABOVE StatisticsContent's branches: swiping
  // inside the page can land on a period with no entries, which swaps the whole
  // body for the "No entries" state and would unmount a page hosted below it.
  const { openActivity, activityPage } = useActivityPage();
  return (
    <Layout useScrollView={false}>
      {/* Sits ABOVE StatisticsContent, so the timeframe selector + period
          navigator (which StatisticsContent pins with `position: absolute;
          top: 0` inside its own flex:1 box) pin directly under the title
          rather than under a navigator header bar. Rendering it here — not
          inside StatisticsContent — also keeps the title on screen through
          the loading and empty-state branches. */}
      <PageHeader
        title="Statistics"
        style={pageHeaderFullHeightInset}
        icon={p => <Ionicons name="stats-chart-outline" {...p} />}
      />
      <StatisticsContent onOpenActivity={openActivity} />
      {activityPage}
    </Layout>
  );
}
