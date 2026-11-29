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
import PeriodSwipe from '@/components/PeriodSwipe';
import { useThemeColors } from '@/styles/global';
import { useTimeframe } from '@/context/TimeframeContext';

const StatisticsContent = () => {
  const colors = useThemeColors();
  const db = useSQLiteContext();
  const { periodLabel, periodWindow } = useTimeframe();
  // Empty period check (count over the active window). `null` = still loading
  // (render nothing to avoid a flash of empty charts before the count returns).
  const [hasEntries, setHasEntries] = useState<boolean | null>(null);

  // Focus-aware refetch: runs on every focus gain (so returning to this tab
  // always reflects entries added on other tabs — no app reopen) AND re-runs
  // while focused when refreshCount changes. The cleanup flips `active=false`
  // on blur/unmount so a late query never sets state on a backgrounded screen.
  // periodWindow is a dependency so the check follows period swipes, not just
  // the window from the first render.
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

  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: {
          flex: 1,
        },
        scrollView: {
          flex: 1,
        },
        content: {
          // Same gutter as the page title above it and as every scrolling
          // screen's content (Layout's scrollContent padding) — see
          // styles/layout.ts.
          paddingHorizontal: LAYOUT_CONTENT_PADDING,
          // Measured header height + a small gap, instead of a magic 120.
          paddingTop: 12,
          paddingBottom: LAYOUT_FAB_CLEARANCE,
        },
        chartsContainer: {
          gap: 4,
        },
      }),
    [colors],
  );

  // Still counting — render nothing briefly to avoid flashing empty charts.
  if (hasEntries === null) {
    return <View style={styles.container} />;
  }

  // Empty period (for a brand-new user that's also an empty database): one
  // calm empty state instead of a wall of empty charts.
  if (!hasEntries) {
    return (
      <PeriodSwipe
        style={styles.scrollView}
        contentContainerStyle={[styles.content, { flexGrow: 1 }]}
      >
        <EmptyState
          icon="bar-chart-2"
          title={`No entries for ${periodLabel}`}
          subtitle="Swipe left or right to look at another period, or log your mood — your charts and patterns will appear here."
        />
      </PeriodSwipe>
    );
  }

  return (
    <View style={styles.container}>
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
        <ActivityCorrelationChart />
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
      <StatisticsContent />
    </Layout>
  );
}
