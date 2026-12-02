import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useThemeColors } from '@/styles/global';
import { PinPad } from '@/components/PinPad';

/**
 * The full-window lock screen of the app lock (context/AppLock.tsx). Opaque on
 * purpose: nothing of the journal shows through.
 *
 * It must look and behave the SAME with and without a distress PIN, so it has
 * no state of its own beyond what the gate hands it: the typed PIN, whether a
 * check is running ("Unlocking…"), and one status line.
 *
 * With the phone's own unlock ('device') there is no pad: the system prompt
 * opens by itself, and the Unlock button opens it again after a cancel.
 *
 * 'unreadable': the lock in the phone's secure storage cannot be read, so no
 * PIN can be checked. The screen says so plainly instead of answering "Wrong
 * PIN" to the right one, and offers to try again. The text is the same with
 * or without a distress PIN.
 */
/** The 'unreadable' text: what happened, that the PIN is probably right, what to do. */
export const UNREADABLE_COPY =
    "SoulSync can't read its lock from this phone's secure storage (Android Keystore). " +
    "This is a storage error, not a wrong PIN, so no PIN can be checked right now and none is counted.\n\n" +
    'Try again, or restart the phone. If it keeps happening, the only way back in is to clear ' +
    "SoulSync's app data in Android's settings and restore a backup.";

export function LockScreen({
    method = 'pin',
    onDeviceUnlock,
    onRetry,
    note = null,
    pin,
    onPinChange,
    onSubmit,
    busy,
    waiting,
    message,
}: {
    method?: 'pin' | 'device' | 'unreadable';
    onDeviceUnlock?: () => void;
    onRetry?: () => void;
    /** A second, smaller line under the status (e.g. which clock times the wait). */
    note?: string | null;
    pin: string;
    onPinChange: (next: string) => void;
    onSubmit: (pin: string) => void;
    busy: boolean;
    waiting: boolean;
    message: string | null;
}) {
    const colors = useThemeColors();
    const insets = useSafeAreaInsets();
    const styles = useMemo(() => StyleSheet.create({
        root: {
            position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: colors.background,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: 24,
        },
        icon: { marginBottom: 12 },
        title: { color: colors.text, fontSize: 22, fontWeight: '600', marginBottom: 6 },
        subtitle: { color: colors.textSecondary, fontSize: 15, textAlign: 'center', marginBottom: 24 },
        message: { color: colors.textSecondary, fontSize: 14, textAlign: 'center', minHeight: 20, marginTop: 18 },
        button: {
            backgroundColor: colors.accent,
            borderRadius: 12,
            paddingVertical: 12,
            paddingHorizontal: 32,
            marginTop: 18,
            opacity: busy ? 0.6 : 1,
        },
        buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
        problem: { color: colors.text, fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: 12 },
        note: { color: colors.textSecondary, fontSize: 12, lineHeight: 16, textAlign: 'center', marginTop: 6 },
    }), [colors, busy]);

    return (
        <View
            style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}
            testID="app-lock-screen"
        >
            <Ionicons name="lock-closed-outline" size={36} color={colors.accent} style={styles.icon} />
            <Text style={styles.title}>SoulSync is locked</Text>
            {method === 'unreadable' ? (
                <>
                    <Text style={styles.problem} testID="app-lock-unreadable">{UNREADABLE_COPY}</Text>
                    <Pressable
                        testID="app-lock-retry"
                        accessibilityRole="button"
                        style={styles.button}
                        onPress={onRetry}
                        disabled={busy}
                    >
                        <Text style={styles.buttonText}>Try again</Text>
                    </Pressable>
                </>
            ) : method === 'device' ? (
                <Pressable
                    testID="app-lock-unlock"
                    accessibilityRole="button"
                    style={styles.button}
                    onPress={onDeviceUnlock}
                    disabled={busy}
                >
                    <Text style={styles.buttonText}>Unlock</Text>
                </Pressable>
            ) : (
                <>
                    <Text style={styles.subtitle}>{busy ? 'Unlocking…' : 'Enter your PIN'}</Text>
                    <PinPad value={pin} onChange={onPinChange} onSubmit={onSubmit} busy={busy} disabled={waiting} />
                    <Text style={styles.message} testID="app-lock-message">{message ?? ''}</Text>
                    {note ? <Text style={styles.note} testID="app-lock-note">{note}</Text> : null}
                </>
            )}
        </View>
    );
}
