import { memo, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';

import { Card } from '@/components/Card';
import { StatTile } from '@/components/StatTile';
import { useDateFormat } from '@/hooks/useDateFormat';
import { ThemeColors, useThemeColors } from '@/styles/global';
import { formatAverageDisplay } from '@/components/visualisations/transforms/homeSummary';

export type MonthlyOverviewStats = {
    average: number | null;
    totalEntries: number;
    bestDay: string;
};

// Monthly Overview Card — the "Overview" idiom (open StatTiles, no
// box-inside-box). Three stats in the proven 2x2 grid (Avg / Total / Best Day),
// the fourth cell intentionally empty.
//
// Lives in components/ (not in a route module) so any screen can show it
// without importing a route module.
export const MonthlyOverviewCard = memo(function MonthlyOverviewCard({ stats, title }: {
    title: string,
    stats: MonthlyOverviewStats,
}) {
    const colors = useThemeColors();
    const styles = useStyles(colors);
    const { format: formatDate } = useDateFormat();

    // `average` is null (not 0) when there's no data, so a real 0.0 average still
    // shows "0.0 / 10" — see transforms/homeSummary.ts.
    const displayAverage = formatAverageDisplay(stats.average);
    const bestDay = (stats.bestDay && formatDate(stats.bestDay, 'mediumNoYear')) || '--';

    const tiles: {
        icon: React.ComponentProps<typeof Feather>['name'];
        value: string;
        label: string;
    }[] = [
        { icon: 'activity', value: displayAverage, label: 'Average mood' },
        { icon: 'edit-3', value: `${stats.totalEntries}`, label: 'Total entries' },
        { icon: 'award', value: bestDay, label: 'Best day' },
    ];

    return (
        <Card>
            <Text style={styles.cardTitle}>{title}</Text>
            <View style={styles.tileGrid}>
                {tiles.map((tile) => (
                    <View key={tile.label} style={styles.tileCell}>
                        <StatTile icon={tile.icon} value={tile.value} label={tile.label} />
                    </View>
                ))}
            </View>
        </Card>
    );
});

const useStyles = (colors: ThemeColors) =>
    useMemo(
        () =>
            StyleSheet.create({
                cardTitle: {
                    fontSize: 18,
                    fontWeight: '600',
                    color: colors.text,
                    marginBottom: 16,
                },
                // Overview 2x2 tile grid (mirrors StatSummaryCard) — open StatTiles,
                // no box-inside-box. Each cell is 50% width; the StatTile fills it.
                tileGrid: {
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                },
                tileCell: {
                    width: '50%',
                    paddingVertical: 12,
                    paddingHorizontal: 4,
                },
            }),
        [colors],
    );

export default MonthlyOverviewCard;
