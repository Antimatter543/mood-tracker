import * as LocalAuthentication from 'expo-local-authentication';

/**
 * The ONLY place that touches expo-local-authentication (the 'device' app-lock
 * method, lib/appLock.ts). Every call is wrapped so a native failure reads as
 * a result, never as a thrown error that could leave the lock screen stuck.
 */

/**
 * Whether the phone has any screen lock (PIN, pattern, password or biometrics).
 * A failed check answers true: "no lock" opens the app lock, so an error must
 * not look like it.
 */
export async function hasDeviceLock(): Promise<boolean> {
    try {
        return (await LocalAuthentication.getEnrolledLevelAsync()) !== LocalAuthentication.SecurityLevel.NONE;
    } catch {
        return true;
    }
}

/**
 * One system prompt: biometrics, with the phone's PIN / pattern / password as
 * the fallback. true = the user proved it is them.
 */
export async function promptDeviceAuth(promptMessage: string): Promise<boolean> {
    try {
        const result = await LocalAuthentication.authenticateAsync({
            promptMessage,
            disableDeviceFallback: false,
            // Only Class 3 biometrics (fingerprint, 3D face). A 2D face unlock
            // that a photo can fool falls back to the phone's PIN instead.
            biometricsSecurityLevel: 'strong',
        });
        return result.success;
    } catch {
        return false;
    }
}
