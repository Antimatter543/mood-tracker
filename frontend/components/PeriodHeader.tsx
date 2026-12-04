import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import TimeframeSelector from '@/components/TimeframeSelector';
import PeriodNavigator from '@/components/PeriodNavigator';
import { useTimeframe } from '@/context/TimeframeContext';
import { useThemeColors } from '@/styles/global';

/**
 * The period picker (length pills + ‹ range ›) as a plain, in-flow header.
 *
 * Statistics pins the same two controls with `position: absolute` over its
 * charts; this variant sits ABOVE a `PeriodSwipe` in a column instead, so the
 * caller needs no measured padding. Used by Insights (both branches) and by the
 * empty-period branch of Statistics, so a period with no entries never hides
 * the control that leaves it.
 *
 * The period is shared app-wide (TimeframeContext lives in the tabs layout), so
 * a change here is the same change Statistics, the activity page and the
 * explorer see.
 */
const PeriodHeader: React.FC = () => {
    const colors = useThemeColors();
    const { timeframe, setTimeframe, isCustom } = useTimeframe();

    const styles = useMemo(
        () =>
            StyleSheet.create({
                header: {
                    backgroundColor: colors.background,
                    paddingTop: 12,
                    paddingBottom: 12,
                    borderBottomWidth: 1,
                    borderBottomColor: colors.border,
                    alignItems: 'center',
                },
            }),
        [colors],
    );

    return (
        <View style={styles.header} testID="period-header">
            {/* No pill is lit under a custom range (see stats.tsx). */}
            <TimeframeSelector
                selectedTimeframe={isCustom ? null : timeframe}
                onTimeframeChange={setTimeframe}
            />
            <PeriodNavigator />
        </View>
    );
};

export default PeriodHeader;
