/**
 * "Technical details" for the distress PIN (Settings > App lock), the same
 * pattern as the backup-encryption details: the card stays short, this holds
 * how it works (lib/appLock.ts DISTRESS_TECH_DETAILS) and the one choice of
 * what it erases (lib/distressScope.ts).
 *
 * In-tree overlay (OverlayModal), never a native <Modal> (CLAUDE.md).
 */
import React, { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { OverlayModal } from '@/components/OverlayModal';
import { useThemeColors } from '@/styles/global';
import { DISTRESS_MODE_COPY, DISTRESS_TECH_DETAILS } from '@/lib/appLock';
import { DISTRESS_MODES, DistressMode } from '@/lib/distressScope';

export function DistressDetailsDialog({
    visible,
    onClose,
    mode,
    busy,
    onSelect,
}: {
    visible: boolean;
    onClose: () => void;
    mode: DistressMode;
    busy: boolean;
    onSelect: (mode: DistressMode) => void;
}) {
    const colors = useThemeColors();
    const insets = useSafeAreaInsets();
    const styles = useMemo(() => StyleSheet.create({
        card: {
            backgroundColor: colors.cardBackground,
            width: '92%',
            maxWidth: 520,
            // Shrinks to the window (OverlayModal's cardPress), the scroll area
            // inside it. No percentage maxHeight: the overlay's wrapper hugs the
            // card, so '85%' meant 85% of the card's own height (#56).
            flexShrink: 1,
            borderRadius: 16,
            padding: 20,
            gap: 12,
        },
        headerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
        title: { color: colors.text, fontSize: 20, fontWeight: 'bold', flex: 1 },
        closeButton: { padding: 4 },
        scroll: { flexGrow: 0, flexShrink: 1 },
        scrollContent: { gap: 10, paddingBottom: 4 },
        sectionLabel: { color: colors.text, fontSize: 16, fontWeight: '600', marginTop: 6 },
        body: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
        option: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
        optionText: { flex: 1 },
        optionLabel: { color: colors.text, fontSize: 15, lineHeight: 20 },
        optionDetail: { color: colors.textSecondary, fontSize: 13, lineHeight: 18 },
    }), [colors]);

    return (
        <OverlayModal visible={visible} onClose={onClose}>
            <View
                style={[styles.card, { marginTop: insets.top + 16, marginBottom: insets.bottom + 16 }]}
                testID="distress-details"
            >
                <View style={styles.headerRow}>
                    <Ionicons name="shield-checkmark" color={colors.text} size={20} />
                    <Text style={styles.title}>Technical details</Text>
                    <Pressable
                        testID="distress-details-close"
                        style={styles.closeButton}
                        onPress={onClose}
                        accessibilityRole="button"
                        accessibilityLabel="Close"
                    >
                        <Ionicons name="close" color={colors.text} size={24} />
                    </Pressable>
                </View>

                <ScrollView
                    style={styles.scroll}
                    contentContainerStyle={styles.scrollContent}
                    showsVerticalScrollIndicator
                    persistentScrollbar
                    testID="distress-details-scroll"
                >
                    {/* The content takes the touch, so a drag that starts on text
                        reaches the list instead of the overlay's card Pressable
                        (a real finger could not scroll this dialog; same cause and
                        fix as the calendar day card, #43). The options inside
                        still take their own taps (the deepest responder wins). */}
                    <View style={styles.scrollContent} onStartShouldSetResponder={() => true} testID="distress-details-body">
                        {DISTRESS_TECH_DETAILS.map(line => (
                            <Text key={line} style={styles.body}>{line}</Text>
                        ))}

                        <Text style={styles.sectionLabel}>The distress PIN erases</Text>
                        <View testID="distress-scope" accessibilityRole="radiogroup">
                            {DISTRESS_MODES.map(option => {
                                const selected = option === mode;
                                return (
                                    <Pressable
                                        key={option}
                                        testID={`distress-mode-${option}`}
                                        style={styles.option}
                                        onPress={() => onSelect(option)}
                                        disabled={busy || selected}
                                        accessibilityRole="radio"
                                        accessibilityState={{ selected }}
                                        accessibilityLabel={DISTRESS_MODE_COPY[option].label}
                                    >
                                        <Ionicons
                                            name={selected ? 'radio-button-on' : 'radio-button-off'}
                                            color={selected ? colors.accent : colors.textSecondary}
                                            size={20}
                                        />
                                        <View style={styles.optionText}>
                                            <Text style={styles.optionLabel}>{DISTRESS_MODE_COPY[option].label}</Text>
                                            <Text style={styles.optionDetail}>{DISTRESS_MODE_COPY[option].detail}</Text>
                                        </View>
                                    </Pressable>
                                );
                            })}
                        </View>
                    </View>
                </ScrollView>
            </View>
        </OverlayModal>
    );
}
