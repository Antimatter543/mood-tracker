import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';

/**
 * One HTTPS GET to a time server that trusts ONLY Mozilla's CA list and
 * demands Certificate Transparency (android/.../TrustedTimeModule.kt; why in
 * README.md next to this file). Never throws.
 */
export type TimeServerFailure =
    | 'unavailable'
    | 'untrusted_certificate'
    | 'no_transparency'
    | 'timeout'
    | 'unreachable'
    | 'server';
export type TimeServerAnswer = { ok: true; body: string } | { ok: false; reason: TimeServerFailure };

type TrustedTimeNative = { get(urls: string[], timeoutMs: number): Promise<TimeServerAnswer> };

const native = Platform.OS === 'android' ? requireOptionalNativeModule<TrustedTimeNative>('TrustedTime') : null;

export async function getFromTimeServer(urls: string[], timeoutMs: number): Promise<TimeServerAnswer> {
    if (!native) return { ok: false, reason: 'unavailable' };
    try {
        return await native.get(urls, timeoutMs);
    } catch {
        return { ok: false, reason: 'unreachable' };
    }
}
