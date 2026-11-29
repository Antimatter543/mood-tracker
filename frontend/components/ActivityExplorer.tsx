import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, Pressable, TextInput } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { useSQLiteContext } from 'expo-sqlite';

import { ThemeColors, useThemeColors } from '@/styles/global';
import { useDataRefresh } from '@/hooks/useDataRefresh';
import { Card } from '@/components/Card';
import { ActivityIcon } from '@/components/activityIcon';
import { Activity, ActivityGroup } from '@/components/types';
import PeriodSwipe from '@/components/PeriodSwipe';
import { getActivities } from '@/databases/activities';
import { ACTIVITY_ENTRY_COUNTS_IN_RANGE } from '@/components/visualisations/queries';
import {
    withEntryCounts,
    visibleActivities,
    canToggleSeeAll,
    type ActivityWithCount,
} from '@/components/visualisations/transforms/activityDetail';
import { OverlayModal } from '@/components/OverlayModal';
import { ActivityInsightsDetail } from '@/components/ActivityInsightsDetail';
import { useTimeframe } from '@/context/TimeframeContext';
import { AddActivityModal } from './forms/ActivityAddModal';
import { getActivityGroups } from '@/databases/groups';

/**
 * "Explore your activities" — a search box + a tappable, entry-count-sorted list
 * of every activity. Tapping one opens its full-screen insights detail (through
 * the in-tree OverlayModal, never a native <Modal>). Lives at the BOTTOM of the
 * Home tab. The card is wrapped in PeriodSwipe (which brings its own nested
 * ScrollView for period paging), so the list itself is a plain mapped
 * View (no FlatList — see visibleActivities: the default browse view is capped
 * at the top 10, so this maps at most ~dozens).
 *
 * The default (collapsed, unsearched) view shows only the top 10 activities; a
 * "See all (N)" affordance expands to the full list ("Show less" collapses).
 * Searching bypasses the cap entirely and filters across ALL activities.
 */
export const ActivityExplorer: React.FC = () => {
    const colors = useThemeColors();
    const db = useSQLiteContext();
    const styles = useMemo(() => makeStyles(colors), [colors]);

    const [items, setItems] = useState<ActivityWithCount<Activity>[]>([]);
    const [query, setQuery] = useState('');
    const [expanded, setExpanded] = useState(false);
    const [selected, setSelected] = useState<Activity | null>(null);
    const { periodLabel, periodWindow } = useTimeframe();
    const [groups, setGroups] = useState<ActivityGroup[] | null>(null);
    const [addActivityVisible, setAddActivityVisible] = useState(false);

    const load = useCallback(() => {
        let active = true;
        (async () => {
            try {
                const [activities, countRows, groups] = await Promise.all([
                    getActivities(db),
                    db.getAllAsync<{ activity_id: number; n: number }>(
                        ACTIVITY_ENTRY_COUNTS_IN_RANGE,
                        [periodWindow.start, periodWindow.end]
                    ),
                    getActivityGroups(db),
                ]);
                if (active) {
                    setGroups(groups);
                    setItems(withEntryCounts(activities, groups, countRows));
                }
            } catch (e) {
                console.error('Error loading activity explorer:', e);
                if (active) setItems([]);
            }
        })();
        return () => {
            active = false;
        };
    }, [db, periodWindow]);
    useDataRefresh(load, [db, periodWindow]);

    // The rows to render: search wins over the cap; otherwise the collapsed
    // view is the top 10 and `expanded` reveals the rest. (items is pre-ranked
    // by withEntryCounts — most-logged first.)
    const visible = useMemo(
        () => visibleActivities(items, { query, expanded }),
        [items, query, expanded, periodWindow],
    );
    // The "See all (N) / Show less" toggle only makes sense while browsing
    // (no active query) and only when there are more than the cap.
    const showSeeAll = useMemo(
        () => canToggleSeeAll(items.length, { query }),
        [items.length, query],
    );

    return (
        <PeriodSwipe>
            <Card>
                <Text style={styles.title}>Explore your activities</Text>
                <Text style={styles.subtitle}>
                    Shows activity data for {periodLabel}. You can change the period by swiping left or right
                    and on the Time period tab. Open any activity to see its mood pattern, variability, and
                    what you pair it with.
                </Text>

                {items.length === 0 ? (
                    <View style={styles.emptyState}>
                        <Feather name="search" size={26} color={colors.textSecondary} />
                        <Text style={styles.emptyText}>
                            No activities yet. Add some while logging a mood and they'll appear here.
                        </Text>
                    </View>
                ) : (
                    <>
                        <View style={styles.searchBar}>
                            <View style={styles.searchField}>
                                <Feather name="search" size={16} color={colors.textSecondary} />
                                <TextInput
                                    style={styles.searchInput}
                                    value={query}
                                    onChangeText={setQuery}
                                    placeholder="Search activities"
                                    placeholderTextColor={colors.textSecondary}
                                    autoCapitalize="none"
                                    autoCorrect={false}
                                    returnKeyType="search"
                                    accessibilityLabel="Search activities"
                                />
                                {query.length > 0 && (
                                    <Pressable
                                        onPress={() => setQuery('')}
                                        hitSlop={10}
                                        accessibilityRole="button"
                                        accessibilityLabel="Clear search"
                                    >
                                        <Feather name="x" size={16} color={colors.textSecondary} />
                                    </Pressable>
                                )}
                            </View>

                            <Pressable
                                onPress={() => setAddActivityVisible(true)}
                                style={({ pressed }) => [
                                    styles.addButton,
                                    pressed && styles.rowPressed,
                                ]}
                                accessibilityRole="button"
                                accessibilityLabel="Add activity"
                            >
                                <Feather name="plus" size={20} color={colors.accent} />
                            </Pressable>
                        </View>

                        {visible.length === 0 ? (
                            <Text style={styles.noMatch}>
                                No activities match &ldquo;{query.trim()}&rdquo;.
                            </Text>
                        ) : (
                            <View style={styles.list}>
                                {visible.map((a) => (
                                    <Pressable
                                        key={a.id}
                                        onPress={() => setSelected(a)}
                                        style={({ pressed }) => [
                                            styles.row,
                                            pressed && styles.rowPressed,
                                        ]}
                                        accessibilityRole="button"
                                        accessibilityLabel={`Open ${a.name} insights, ${a.entryCount} ${
                                            a.entryCount === 1 ? 'entry' : 'entries'
                                        }`}
                                    >
                                        <View
                                            style={[
                                                styles.rowIcon,
                                                { backgroundColor: colors.accentLight },
                                            ]}
                                        >
                                            <ActivityIcon
                                                iconName={a.icon_name}
                                                iconFamily={a.icon_family}
                                                color={colors.accent}
                                                size={18}
                                            />
                                        </View>
                                        <View style={styles.grow}>
                                            <Text style={styles.rowName} numberOfLines={1}>
                                                {a.name}
                                            </Text>
                                            <Text style={styles.rowCount}>
                                                {a.group && (
                                                    <Text style={{fontWeight: 800}}>{`${a.group}, `}</Text>
                                                )}
                                                {a.entryCount} {a.entryCount === 1 ? 'entry' : 'entries'}
                                            </Text>
                                        </View>
                                        <Feather
                                            name="chevron-right"
                                            size={18}
                                            color={colors.textSecondary}
                                        />
                                    </Pressable>
                                ))}
                            </View>
                        )}

                        {showSeeAll && (
                            <Pressable
                                onPress={() => setExpanded((e) => !e)}
                                style={({ pressed }) => [
                                    styles.seeAll,
                                    pressed && styles.seeAllPressed,
                                ]}
                                accessibilityRole="button"
                                accessibilityLabel={
                                    expanded
                                        ? 'Show fewer activities'
                                        : `See all ${items.length} activities`
                                }
                            >
                                <Text style={styles.seeAllText}>
                                    {expanded ? 'Show less' : `See all (${items.length})`}
                                </Text>
                                <Feather
                                    name={expanded ? 'chevron-up' : 'chevron-down'}
                                    size={16}
                                    color={colors.accent}
                                />
                            </Pressable>
                        )}
                    </>
                )}

                {addActivityVisible && groups && (
                    <AddActivityModal
                        visible={addActivityVisible}
                        onClose={() => setAddActivityVisible(false)}
                        onAdd={() => {}}
                        groupId={null}
                        groups={groups}
                        db={db}
                    />
                )}

                <OverlayModal
                    visible={selected !== null}
                    onClose={() => setSelected(null)}
                    fullScreen
                >
                    {selected && (
                        <ActivityInsightsDetail
                            activity={selected}
                            onClose={() => setSelected(null)}
                        />
                    )}
                </OverlayModal>
            </Card>
        </PeriodSwipe>
    );
};

const makeStyles = (colors: ThemeColors) =>
    StyleSheet.create({
        title: {
            fontSize: 18,
            fontWeight: '700',
            color: colors.text,
            marginBottom: 4,
        },
        subtitle: {
            fontSize: 13,
            color: colors.textSecondary,
            marginBottom: 14,
            lineHeight: 19,
        },
        // Search pill + a square Add button of the same height, surface and
        // radius, so the two read as one control row.
        searchBar: {
            flexDirection: 'row',
            alignItems: 'stretch',
            gap: 8,
            marginBottom: 4,
        },
        searchField: {
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            backgroundColor: colors.secondaryBackground,
            borderRadius: 12,
            paddingHorizontal: 12,
            paddingVertical: 10,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.border,
        },
        searchInput: {
            flex: 1,
            fontSize: 15,
            color: colors.text,
            padding: 0,
        },
        addButton: {
            width: 44,
            minHeight: 44,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.secondaryBackground,
            borderRadius: 12,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.border,
        },
        list: {
            marginTop: 6,
        },
        row: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            paddingVertical: 10,
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: colors.overlays.border,
        },
        rowPressed: {
            opacity: 0.6,
        },
        rowIcon: {
            width: 36,
            height: 36,
            borderRadius: 18,
            alignItems: 'center',
            justifyContent: 'center',
        },
        grow: { flex: 1 },
        rowName: {
            fontSize: 15,
            fontWeight: '600',
            color: colors.text,
        },
        rowCount: {
            fontSize: 12.5,
            color: colors.textSecondary,
            marginTop: 1,
        },
        noMatch: {
            fontSize: 14,
            color: colors.textSecondary,
            marginTop: 14,
            textAlign: 'center',
        },
        seeAll: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            marginTop: 10,
            paddingVertical: 10,
        },
        seeAllPressed: {
            opacity: 0.6,
        },
        seeAllText: {
            fontSize: 14,
            fontWeight: '600',
            color: colors.accent,
        },
        emptyState: {
            alignItems: 'center',
            gap: 10,
            paddingVertical: 20,
        },
        emptyText: {
            fontSize: 14,
            color: colors.textSecondary,
            textAlign: 'center',
            lineHeight: 20,
        },
    });

export default ActivityExplorer;
