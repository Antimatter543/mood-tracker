/**
 * components/AppLockSection.tsx
 *
 * Settings card "App lock": Off, the phone's own unlock, or SoulSync's own PIN
 * (lib/appLock.ts). Default Off. Which one is on, and whether a distress PIN
 * is set, is read from SecureStore (lib/pinStore.ts) through the gate's
 * context; each change is one write there, then the gate reads it again.
 *
 *   - Phone unlock: switching to it needs one successful system prompt, so
 *     nobody ends up behind a prompt they cannot pass.
 *   - SoulSync PIN: needs a backup made or restored on this phone first
 *     (settings `backup_made_at`): there is no forgot-PIN and the distress PIN
 *     erases, so a backup is the only way back. Then choose a PIN (typed twice). "Change PIN" under the options.
 *     Only this method offers the distress PIN: a short confirmation that asks
 *     for a backup, then a second PIN that must differ. "Technical details"
 *     (components/DistressDetailsDialog.tsx) holds what it erases.
 *   - Leaving the PIN method forgets both PINs.
 *
 * Gate + lock screen: context/AppLock.tsx. PINs: lib/pinStore.ts. Wipe:
 * databases/distressWipe.ts.
 */
import React, { useMemo, useState } from 'react';
import { Alert, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Feather from '@expo/vector-icons/Feather';

import { useThemeColors } from '@/styles/global';
import { useSettings } from '@/context/SettingsContext';
import { useAppLock } from '@/context/AppLock';
import { DistressDetailsDialog } from '@/components/DistressDetailsDialog';
import { PinSetupDialog, PinSetupMode } from '@/components/PinSetupDialog';
import { clearDistressPin, disableLock, setAppPin, setDeviceLock, setDistressPin } from '@/lib/pinStore';
import { APP_LOCK_COPY, APP_LOCK_METHODS, AppLockMethod } from '@/lib/appLock';
import { parseDistressMode } from '@/lib/distressScope';

/** Native confirm as a promise: true = the destructive button was pressed. */
function confirmDestructive(title: string, message: string, confirmText: string): Promise<boolean> {
    return new Promise(resolve =>
        Alert.alert(
            title,
            message,
            [
                { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
                { text: confirmText, style: 'destructive', onPress: () => resolve(true) },
            ],
            { cancelable: true, onDismiss: () => resolve(false) }
        )
    );
}

export function AppLockSection() {
    const colors = useThemeColors();
    const { settings, updateSetting } = useSettings();
    const { lock, reloadLock, confirmDeviceAuth } = useAppLock();
    const [busy, setBusy] = useState(false);
    const [detailsOpen, setDetailsOpen] = useState(false);
    const [setup, setSetup] = useState<PinSetupMode | null>(null);

    const method: AppLockMethod = lock?.method ?? 'off';
    const distressOn = method === 'pin' && !!lock?.distress;
    const hasBackup = !!settings.backup_made_at;

    const styles = useMemo(() => StyleSheet.create({
        section: {
            backgroundColor: colors.cardBackground,
            borderRadius: 16,
            padding: 16,
            marginBottom: 16,
            borderWidth: 1,
            borderColor: colors.border,
        },
        header: { flexDirection: 'row', alignItems: 'center', marginBottom: 4 },
        title: { fontSize: 18, fontWeight: '600', color: colors.text, marginLeft: 8 },
        intro: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, marginBottom: 8 },
        option: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
        optionText: { flex: 1 },
        row: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingVertical: 12,
            gap: 12,
        },
        textContainer: { flex: 1 },
        label: { color: colors.text, fontSize: 16, fontWeight: '500', lineHeight: 20 },
        description: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, marginTop: 2 },
        links: { gap: 4 },
        link: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4 },
        linkText: { color: colors.accent, fontSize: 14, fontWeight: '500' },
    }), [colors]);

    /** One change to the lock, then the gate reads it again (also after a failure). */
    const run = async (work: () => Promise<void>) => {
        setBusy(true);
        try {
            await work();
        } catch (e) {
            Alert.alert('App lock', e instanceof Error ? e.message : String(e));
        } finally {
            await reloadLock();
            setBusy(false);
        }
    };

    const onSelectMethod = async (next: AppLockMethod) => {
        if (busy || next === method) return;
        if (next === 'pin') {
            // No forgot-PIN, and the distress PIN erases: a backup must exist first.
            if (!hasBackup) {
                Alert.alert(APP_LOCK_COPY.backupFirstTitle, APP_LOCK_COPY.backupFirstMessage);
                return;
            }
            setSetup('app');
            return;
        }
        if (next === 'device') {
            const result = await confirmDeviceAuth();
            if (result === 'no_lock') {
                Alert.alert(APP_LOCK_COPY.noDeviceLockTitle, APP_LOCK_COPY.noDeviceLock);
                return;
            }
            if (result !== 'ok') return;
        }
        // One write each: both PINs go with the PIN method, a distress PIN included.
        await run(next === 'device' ? setDeviceLock : disableLock);
    };

    const onToggleDistress = async (next: boolean) => {
        if (busy) return;
        if (!next) {
            await run(clearDistressPin);
            return;
        }
        const ok = await confirmDestructive(
            APP_LOCK_COPY.distressWarningTitle,
            APP_LOCK_COPY.distressWarning,
            'Choose PIN'
        );
        if (ok) setSetup('distress');
    };

    // `mode` comes from the dialog that took the PIN (it showed that title), not
    // from this card's state: anything but an explicit mode must never land in
    // the app slot.
    const onPinChosen = async (pin: string, mode: PinSetupMode) => {
        setSetup(null);
        await run(async () => {
            switch (mode) {
                case 'app': // from Off or Phone unlock: one write replaces either
                case 'change':
                    await setAppPin(pin);
                    break;
                case 'distress':
                case 'changeDistress':
                    await setDistressPin(pin);
                    break;
            }
        });
    };

    return (
        <View style={styles.section} testID="app-lock-section">
            <View style={styles.header}>
                <Ionicons name="lock-closed-outline" size={20} color={colors.text} />
                <Text style={styles.title}>{APP_LOCK_COPY.title}</Text>
            </View>
            <Text style={styles.intro}>{APP_LOCK_COPY.description}</Text>

            <View accessibilityRole="radiogroup">
                {APP_LOCK_METHODS.map(option => {
                    const selected = option === method;
                    const copy = APP_LOCK_COPY.methods[option];
                    return (
                        <Pressable
                            key={option}
                            testID={`app-lock-method-${option}`}
                            style={styles.option}
                            onPress={() => onSelectMethod(option)}
                            disabled={busy}
                            accessibilityRole="radio"
                            accessibilityState={{ selected, disabled: busy }}
                            accessibilityLabel={copy.label}
                        >
                            <Ionicons
                                name={selected ? 'radio-button-on' : 'radio-button-off'}
                                color={selected ? colors.accent : colors.textSecondary}
                                size={20}
                            />
                            <View style={styles.optionText}>
                                <Text style={styles.label}>{copy.label}</Text>
                                {copy.detail ? <Text style={styles.description}>{copy.detail}</Text> : null}
                                {option === 'pin' && !hasBackup && method !== 'pin' ? (
                                    <Text style={styles.description} testID="app-lock-backup-first">
                                        {APP_LOCK_COPY.backupFirst}
                                    </Text>
                                ) : null}
                            </View>
                        </Pressable>
                    );
                })}
            </View>

            {method === 'pin' ? (
                <>
                    <View style={styles.links}>
                        <Pressable
                            testID="app-lock-change-pin"
                            accessibilityRole="button"
                            onPress={() => setSetup('change')}
                            style={styles.link}
                            disabled={busy}
                        >
                            <Feather name="key" color={colors.accent} size={14} />
                            <Text style={styles.linkText}>{APP_LOCK_COPY.changePin}</Text>
                        </Pressable>
                    </View>

                    <View style={styles.row}>
                        <View style={styles.textContainer}>
                            <Text style={styles.label}>{APP_LOCK_COPY.distressLabel}</Text>
                            <Text style={styles.description}>{APP_LOCK_COPY.distressDescription}</Text>
                        </View>
                        <Switch
                            testID="distress-wipe-switch"
                            accessibilityLabel={APP_LOCK_COPY.distressLabel}
                            value={distressOn}
                            disabled={busy}
                            onValueChange={onToggleDistress}
                            trackColor={{ false: '#767577', true: '#ff4444' }}
                            thumbColor="#f4f3f4"
                        />
                    </View>

                    <View style={styles.links}>
                        {distressOn ? (
                            <Pressable
                                testID="distress-change-pin"
                                accessibilityRole="button"
                                onPress={() => setSetup('changeDistress')}
                                style={styles.link}
                                disabled={busy}
                            >
                                <Feather name="key" color={colors.accent} size={14} />
                                <Text style={styles.linkText}>{APP_LOCK_COPY.changeDistressPin}</Text>
                            </Pressable>
                        ) : null}
                        <Pressable
                            testID="distress-details-toggle"
                            accessibilityRole="button"
                            onPress={() => setDetailsOpen(true)}
                            style={styles.link}
                        >
                            <Feather name="info" color={colors.accent} size={14} />
                            <Text style={styles.linkText}>{APP_LOCK_COPY.details}</Text>
                        </Pressable>
                    </View>
                </>
            ) : null}

            <DistressDetailsDialog
                visible={detailsOpen}
                onClose={() => setDetailsOpen(false)}
                mode={parseDistressMode(settings.distress_wipe_scope)}
                busy={busy}
                onSelect={mode => run(() => updateSetting('distress_wipe_scope', mode))}
            />

            <PinSetupDialog
                visible={setup !== null}
                mode={setup ?? 'app'}
                onCancel={() => setSetup(null)}
                onDone={onPinChosen}
            />
        </View>
    );
}
