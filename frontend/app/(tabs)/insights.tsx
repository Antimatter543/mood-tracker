import { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, Platform } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSQLiteContext } from 'expo-sqlite';
import { Layout } from '@/components/PageContainer';
import { PageHeader, pageHeaderFullHeightInset } from '@/components/PageHeader';
import { LAYOUT_CONTENT_PADDING, LAYOUT_FAB_CLEARANCE } from '@/styles/layout';
import PeriodSwipe from '@/components/PeriodSwipe';
import PeriodHeader from '@/components/PeriodHeader';
import { Card } from '@/components/Card';
import { ThemeColors, useThemeColors } from '@/styles/global';
import { useDataRefresh } from '@/hooks/useDataRefresh';
import { EmptyState } from '@/components/EmptyState';
import {
    startOfLocalDay,
    localDateString,
} from '@/databases/dateHelpers';
import {
    DOW_MOOD_PATTERN,
    WINDOW_SUMMARY,
    ACTIVITY_CORRELATION,
    WEEKLY_MOOD_AVERAGES,
} from '@/components/visualisations/queries';
import { loadStreakStats } from '@/components/visualisations/loadStreakStats';
import {
    buildDowPatternData,
    aggregateDowRows,
    type DowInstantRow,
} from '@/components/visualisations/transforms/dayOfWeekPattern';
import {
    computeActivityCorrelation,
    aggregateActivityCorrelation,
    type ActivityCorrelationRawRow,
    ActivityCorrelationResult,
} from '@/components/visualisations/transforms/activityCorrelation';
import { aggregateDailyAverages } from '@/components/visualisations/transforms/dailyAverages';
import {
    buildMoodState,
    type MoodState,
} from '@/components/visualisations/transforms/moodState';
import {
    buildMoodDrivers,
    type MoodDriversData,
} from '@/components/visualisations/transforms/moodDrivers';
import { useActivityPage } from '@/hooks/useActivityPage';
import TopActivitiesCard from '@/components/visualisations/TopActivitiesCard';
import MoodDriversCard from '@/components/visualisations/MoodDriversCard';
import RecoveryAnalysisCard from '@/components/visualisations/RecoveryPatterns';
import HealthMoodPagerCard from '@/components/visualisations/HealthMoodPagerCard';
import MoodMetricOverlayCard from '@/components/visualisations/MoodMetricOverlayCard';
import {
    sleepMoodCorrelation,
    heartRateMoodCorrelation,
    restingHeartRateMoodCorrelation,
    hrvMoodCorrelation,
    type MetricMoodCorrelation,
    type HealthMetricDay,
} from '@/components/visualisations/transforms/healthMoodCorrelation';
import { getHealthMetricsRange } from '@/databases/health-metrics';
import { shouldShowHealthConnect } from '@/lib/healthConnectConfig';
import { now } from '@/lib/clock';
import { useSettings } from '@/context/SettingsContext';
import { useTimeframe } from '@/context/TimeframeContext';
import SectionHeader from '@/components/SectionHeader';

/**
 * Insights — honest, locally-derived patterns from the user's own entries.
 *
 * This replaces the old "Social" tab, which shipped fake friend data behind a
 * "Coming Soon" overlay in a 100%-local, account-free app. Every number here is
 * computed on-device from the entries table via the same pure, unit-tested
 * transforms the Statistics screen uses. No timeframe selector — this is an
 * all-time snapshot of "what your data says about you".
 */

type Insights = {
    totalEntries: number;
    avgMood: number;
    streak: number;
    longest: number;
    bestDay: string | null;
    worstDay: string | null;
    hasDowSignal: boolean;
    topActivities: ActivityCorrelationResult[];
    moodState: MoodState;
    drivers: MoodDriversData;
    // Health Connect (Android + feature-flag only). Cards render only when the
    // corresponding metric has any on-device data; the correlation itself gates
    // on MIN_PAIRS paired days internally.
    showHealth: boolean;
    hasSleepData: boolean;
    hasHeartRateData: boolean;
    hasRestingHrData: boolean;
    hasHrvData: boolean;
    sleepMood: MetricMoodCorrelation;
    heartRateMood: MetricMoodCorrelation;
    restingHeartRateMood: MetricMoodCorrelation;
    hrvMood: MetricMoodCorrelation;
    // Raw rows for the mood×metric overlay chart (its own pure transform aligns
    // + windows them per selected metric). Kept minimal; empty off Android/opt-out.
    healthRows: HealthMetricDay[];
    dailyMoods: { day: string; avg: number }[];
};

/** Neutral correlation used before health data loads / when the feature is off. */
const EMPTY_CORRELATION: MetricMoodCorrelation = {
    status: 'notEnoughData',
    pairCount: 0,
    pairs: [],
};

const EMPTY_MOOD_STATE: MoodState = {
    state: 'building',
    trend: null,
    volatility: null,
    swing: null,
    slope: null,
    label: 'Keep logging to reveal your pattern',
    description: '',
};

const EMPTY_DRIVERS: MoodDriversData = {
    recoveryDrivers: [],
    stabilityAnchors: [],
    lowDayCount: 0,
    steadyDayCount: 0,
    hasRecoverySignal: false,
    hasStabilitySignal: false,
};

/**
 * Rendered identically by BOTH return branches (empty DB and populated), so the
 * page never changes shape depending on whether there's data. Hoisted to a
 * constant element rather than duplicated inline — PageHeader reads the theme
 * itself, so it needs nothing from the screen's scope.
 */
const INSIGHTS_HEADER = (
    <PageHeader
        title="Insights"
        subtitle="What your entries say about you"
        style={pageHeaderFullHeightInset}
        icon={p => <Ionicons name="bulb-outline" {...p} />}
    />
);

const EMPTY: Insights = {
    totalEntries: 0,
    avgMood: 0,
    streak: 0,
    longest: 0,
    bestDay: null,
    worstDay: null,
    hasDowSignal: false,
    topActivities: [],
    moodState: EMPTY_MOOD_STATE,
    drivers: EMPTY_DRIVERS,
    showHealth: false,
    hasSleepData: false,
    hasHeartRateData: false,
    hasRestingHrData: false,
    hasHrvData: false,
    sleepMood: EMPTY_CORRELATION,
    heartRateMood: EMPTY_CORRELATION,
    restingHeartRateMood: EMPTY_CORRELATION,
    hrvMood: EMPTY_CORRELATION,
    healthRows: [],
    dailyMoods: [],
};

// expo-router screen-level error boundary: a render throw in Insights shows a
// recoverable "Try again" fallback instead of white-screening until restart.
// See components/ScreenErrorFallback.tsx.
export { ScreenErrorBoundary as ErrorBoundary } from '@/components/ScreenErrorFallback';

export default function InsightsScreen() {
    // The activity page is hosted above InsightsContent's branches: swiping inside
    // it can land on an empty period, which swaps the body for "No entries" and
    // would unmount a page hosted below.
    const { openActivity, activityPage } = useActivityPage();
    return (
        <>
            <InsightsContent onOpenActivity={openActivity} />
            {activityPage}
        </>
    );
}

function InsightsContent({ onOpenActivity }: { onOpenActivity: (activityId: number) => void }) {
    const colors = useThemeColors();
    const styles = useStyles(colors);
    const db = useSQLiteContext();
    const { periodLabel, periodWindow, timeframe, isCustom } = useTimeframe();
    const { settings } = useSettings();
    const carryover = settings.activity_carryover;
    const perEntry = settings.activity_per_entry;
    const [data, setData] = useState<Insights | null>(null);

    // Sync loader returning a cleanup: the `active` flag (flipped on
    // blur/unmount by useDataRefresh) gates setData so a late all-time query
    // can't update an unmounted screen. Mirrors stats.tsx's guard.
    const load = useCallback(() => {
            let active = true;
            (async () => {
                try {
                    // Selected period window, as the provider's UTC instants.
                    // (Not startOfLocalDay(periodWindow.startDay): a bare day key
                    // parses as UTC midnight there, a day early west of UTC.)
                    const { start, end } = periodWindow;
                    const today = localDateString(now());
                    // Health Connect cards only exist on Android behind the flag;
                    // skip the read entirely elsewhere.
                    const showHealth = shouldShowHealthConnect(Platform.OS);

                    const [
                        summary,
                        dowRawRows,
                        streak,
                        activityRawRows,
                        moodRawRows,
                        healthRows,
                    ] = await Promise.all([
                            db.getFirstAsync<{ avg_mood: number | null; entry_count: number }>(
                                WINDOW_SUMMARY,
                                [start, end]
                            ),
                            db.getAllAsync<DowInstantRow>(DOW_MOOD_PATTERN, [start, end]),
                            loadStreakStats(db, today),
                            db.getAllAsync<ActivityCorrelationRawRow>(
                                ACTIVITY_CORRELATION,
                                [start, end]
                            ),
                            db.getAllAsync<{ date: string; mood: number }>(
                                WEEKLY_MOOD_AVERAGES,
                                [start, end]
                            ),
                            // Bounds are day-strings (health_metrics.date is a local 'YYYY-MM-DD')
                            showHealth
                                ? getHealthMetricsRange(db, periodWindow.startDay, periodWindow.endDay)
                                : Promise.resolve([]),
                        ]);
                    if (!active) return;

                    // All sources return RAW instants/rows; day-keying happens
                    // in JS (localDateString / aggregate*) — see queries.ts.
                    const dow = buildDowPatternData(aggregateDowRows(dowRawRows));
                    const corr = computeActivityCorrelation(
                        aggregateActivityCorrelation(activityRawRows, { carryover, perEntry })
                    );
                    // Most uplifting activities = largest positive, meaningful deltas
                    // (top 3). Empty when none lift mood, which drives the empty state.
                    const topActivities = corr.meaningful
                        .filter((m) => m.delta > 0)
                        .sort((a, b) => b.delta - a.delta)
                        .slice(0, 3);

                    // 2-axis "how you've been" state over the recorded period,
                    // and the state-conditioned forward-looking drivers (reusing
                    // the SAME raw activity rows already fetched above).
                    const dailyMoods = aggregateDailyAverages(moodRawRows);
                    const moodState = buildMoodState(dailyMoods);
                    const drivers = buildMoodDrivers(activityRawRows);

                    // Health↔mood correlations (Android only). Pair each health
                    // day (already local-day-keyed + wake-day-attributed) with
                    // that day's mood average — the join is a pure string-key
                    // match, never SQL day-bucketing. Cards render only when the
                    // metric has any data (below); the transform gates on MIN_PAIRS.
                    const hasSleepData = healthRows.some(
                        (r) => r.sleepTotalMinutes != null && r.sleepTotalMinutes > 0
                    );
                    const hasHeartRateData = healthRows.some(
                        (r) => r.avgHeartRate != null && r.avgHeartRate > 0
                    );
                    // Resting-HR card gates on the resting-HR series specifically —
                    // the dedicated RestingHeartRate reading, or the min-bpm proxy
                    // fallback. A Fitbit user has resting HR but NO intraday avg HR,
                    // so this must NOT be tied to hasHeartRateData.
                    const hasRestingHrData = healthRows.some((r) => {
                        const resting = r.restingHeartRate ?? r.minHeartRate;
                        return resting != null && resting > 0;
                    });
                    const hasHrvData = healthRows.some(
                        (r) => r.avgHrvMillis != null && r.avgHrvMillis > 0
                    );

                    setData({
                        totalEntries: summary?.entry_count ?? 0,
                        avgMood: summary?.avg_mood ?? 0,
                        streak: streak.current,
                        longest: streak.longest,
                        bestDay: dow.hasEnoughData ? dow.bestDay : null,
                        worstDay: dow.hasEnoughData ? dow.worstDay : null,
                        hasDowSignal: dow.hasEnoughData,
                        topActivities: topActivities,
                        moodState,
                        drivers,
                        showHealth,
                        hasSleepData,
                        hasHeartRateData,
                        hasRestingHrData,
                        hasHrvData,
                        sleepMood: sleepMoodCorrelation(healthRows, dailyMoods),
                        heartRateMood: heartRateMoodCorrelation(healthRows, dailyMoods),
                        restingHeartRateMood: restingHeartRateMoodCorrelation(
                            healthRows,
                            dailyMoods
                        ),
                        hrvMood: hrvMoodCorrelation(healthRows, dailyMoods),
                        // Reuse the already-fetched rows/day-averages for the overlay.
                        healthRows,
                        dailyMoods,
                    });
                } catch (e) {
                    console.error('Error building insights:', e);
                    if (active) setData(EMPTY);
                }
            })();
            return () => {
                active = false;
            };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- query reads only db; setState identities are stable
        }, [db, periodWindow, carryover, perEntry]);
    // Focus-aware refetch (replaces useEffect([db, refreshCount])): always
    // reloads when this tab regains focus AND live-updates while focused.
    useDataRefresh(load, [db, periodWindow, carryover, perEntry]);

    // Nothing on All Time = an empty database: the first-run state, no picker.
    if (data && data.totalEntries === 0 && timeframe === 'alltime' && !isCustom) {
        return (
            <Layout>
                {INSIGHTS_HEADER}
                <EmptyState />
            </Layout>
        );
    }

    if (data && data.totalEntries === 0) {
        return (
            <Layout useScrollView={false}>
                {INSIGHTS_HEADER}
                <View style={styles.container}>
                    {/* The picker stays on an empty period, so the way out
                        (another length, or All Time) is always one tap away. */}
                    <PeriodHeader />
                    <PeriodSwipe
                        style={styles.scrollView}
                        contentContainerStyle={[styles.contentContainer, { flexGrow: 1 }]}
                    >
                        <EmptyState
                            title={`No entries for ${periodLabel}`}
                            subtitle="Swipe left or right to change to another time period, or start tracking your moods by clicking the + button."
                        />
                    </PeriodSwipe>
                </View>
            </Layout>
        );
    }

    const d = data ?? EMPTY;

    return (
        <Layout useScrollView={false}>
            {INSIGHTS_HEADER}

            <View style={styles.container}>
                {/* Same picker as Statistics, above the swipe area so the pills
                    and chevrons keep their own touch handling. */}
                <PeriodHeader />
                <PeriodSwipe
                    style={styles.scrollView}
                    contentContainerStyle={styles.contentContainer}
                    contentStyle={styles.content}
                >
                    {/* Streak hero */}
                    <Card accentTop>
                        <View style={styles.row}>
                            <View style={[styles.iconCircle, { backgroundColor: colors.accentLight }]}>
                                <Ionicons name="flame" size={22} color={colors.accent} />
                            </View>
                            <View style={styles.grow}>
                                <Text style={styles.bigValue}>
                                    {d.streak} {d.streak === 1 ? 'day' : 'days'}
                                </Text>
                                <Text style={styles.cardSub}>
                                    Current streak · longest {d.longest}
                                </Text>
                            </View>
                        </View>
                    </Card>

                    <SectionHeader label={`Insights for ${periodLabel}`}/>

                    {/* How you've been — 2-axis mood state (only once classified) */}
                    {d.moodState.state === 'classified' && (
                        <Card>
                            <View style={styles.row}>
                                <View style={[styles.iconCircle, { backgroundColor: colors.accentLight }]}>
                                    <Ionicons name="pulse-outline" size={20} color={colors.accent} />
                                </View>
                                <View style={styles.grow}>
                                    <Text style={styles.cardTitle}>How you've been</Text>
                                    <Text style={styles.cardBody}>{d.moodState.description}</Text>
                                </View>
                            </View>
                        </Card>
                    )}

                    {/* Overview */}
                    <Card>
                        <View style={styles.statsGrid}>
                            <View style={styles.stat}>
                                <Text style={styles.statValue}>{d.avgMood.toFixed(1)}</Text>
                                <Text style={styles.statLabel}>Average mood</Text>
                            </View>
                            <View style={styles.stat}>
                                <Text style={styles.statValue}>{d.totalEntries}</Text>
                                <Text style={styles.statLabel}>Entries logged</Text>
                            </View>
                        </View>
                    </Card>

                    {/* Day-of-week pattern */}
                    <Card>
                        <View style={styles.row}>
                            <View style={[styles.iconCircle, { backgroundColor: colors.accentLight }]}>
                                <Ionicons name="calendar-outline" size={20} color={colors.accent} />
                            </View>
                            <View style={styles.grow}>
                                {d.hasDowSignal && d.bestDay ? (
                                    <>
                                        <Text style={styles.cardTitle}>Your week</Text>
                                        <Text style={styles.cardBody}>
                                            You tend to feel best on{' '}
                                            <Text style={styles.emphasis}>{d.bestDay}</Text>
                                            {d.worstDay && d.worstDay !== d.bestDay ? (
                                                <>
                                                    {' '}and toughest on{' '}
                                                    <Text style={styles.emphasis}>{d.worstDay}</Text>
                                                </>
                                            ) : null}
                                            .
                                        </Text>
                                    </>
                                ) : (
                                    <>
                                        <Text style={styles.cardTitle}>Your week</Text>
                                        <Text style={styles.cardBody}>
                                            Keep logging for a couple of weeks to reveal which days
                                            tend to lift you up.
                                        </Text>
                                    </>
                                )}
                            </View>
                        </View>
                    </Card>

                    {/* Top activity correlations */}
                    <TopActivitiesCard activities={d.topActivities} onOpenActivity={onOpenActivity} />

                    {/* State-conditioned, forward-looking drivers */}
                    <MoodDriversCard data={d.drivers} />

                    {/* Low stretches in the previous 90 days and how they ended.
                        Loads its own window and renders nothing when there are none. */}
                    <RecoveryAnalysisCard />

                    {/* Health Connect: ONE swipeable card cycling sleep / heart-rate /
                        resting-HR / HRV ↔ mood (Android + opt-in only). Only metrics
                        WITH on-device data get a pane — panes with no data are excluded
                        entirely, so Insights stays uncluttered for non-health users (a
                        single available metric shows as one static card, no pager
                        chrome). Gated on ANY metric having data, same as the overlay. */}
                    {d.showHealth &&
                        (d.hasSleepData ||
                            d.hasHeartRateData ||
                            d.hasRestingHrData ||
                            d.hasHrvData) && (
                            <HealthMoodPagerCard
                                hasSleepData={d.hasSleepData}
                                hasHeartRateData={d.hasHeartRateData}
                                hasRestingHrData={d.hasRestingHrData}
                                hasHrvData={d.hasHrvData}
                                sleepMood={d.sleepMood}
                                heartRateMood={d.heartRateMood}
                                restingHeartRateMood={d.restingHeartRateMood}
                                hrvMood={d.hrvMood}
                            />
                        )}

                    {/* The mood × metric overlay — plot mood against sleep / resting HR /
                        HRV / avg HR over time, with a metric toggle. Mounts once ANY
                        health metric has data (the toggle only offers metrics that do). */}
                    {d.showHealth &&
                        (d.hasSleepData ||
                            d.hasHeartRateData ||
                            d.hasRestingHrData ||
                            d.hasHrvData) && (
                            <MoodMetricOverlayCard
                                healthRows={d.healthRows}
                                dailyMoods={d.dailyMoods}
                            />
                        )}
                    <Text style={styles.footnote}>
                        All insights are computed on your device from your own entries. Nothing leaves
                        your phone.
                    </Text>
                </PeriodSwipe>
            </View>
        </Layout>
    );
}

const useStyles = (colors: ThemeColors) =>
    useMemo(
        () =>
            StyleSheet.create({
                // (The old local `heading` / `sub` styles moved into the shared
                // components/PageHeader.tsx — see INSIGHTS_HEADER above.)
                row: {
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 14,
                },
                grow: { flex: 1 },
                container: {
                    flex: 1,
                },
                scrollView: {
                    flex: 1,
                },
                contentContainer: {
                    // Same gutter as the page title above it and as every scrolling
                    // screen's content (Layout's scrollContent padding) — see
                    // styles/layout.ts.
                    paddingHorizontal: LAYOUT_CONTENT_PADDING,
                    // Measured header height + a small gap, instead of a magic 120.
                    paddingTop: 12,
                    paddingBottom: LAYOUT_FAB_CLEARANCE,
                },
                content: {
                    gap: 4,
                },
                iconCircle: {
                    width: 44,
                    height: 44,
                    borderRadius: 22,
                    justifyContent: 'center',
                    alignItems: 'center',
                },
                bigValue: {
                    fontSize: 30,
                    fontWeight: '900',
                    color: colors.text,
                    letterSpacing: -1,
                },
                cardSub: {
                    fontSize: 14,
                    color: colors.textSecondary,
                    marginTop: 2,
                },
                statsGrid: {
                    flexDirection: 'row',
                },
                stat: {
                    flex: 1,
                    alignItems: 'center',
                },
                statValue: {
                    fontSize: 28,
                    fontWeight: '800',
                    color: colors.text,
                    letterSpacing: -0.5,
                },
                statLabel: {
                    fontSize: 13,
                    color: colors.textSecondary,
                    marginTop: 4,
                },
                cardTitle: {
                    fontSize: 16,
                    fontWeight: '700',
                    color: colors.text,
                    marginBottom: 4,
                },
                cardBody: {
                    fontSize: 15,
                    lineHeight: 22,
                    color: colors.textSecondary,
                },
                emphasis: {
                    color: colors.text,
                    fontWeight: '700',
                },
                footnote: {
                    fontSize: 12,
                    color: colors.textSecondary,
                    textAlign: 'center',
                    marginTop: 8,
                    paddingHorizontal: 16,
                    lineHeight: 18,
                    opacity: 0.8,
                },
            }),
        [colors]
    );
