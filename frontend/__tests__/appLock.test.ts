/**
 * App lock copy (lib/appLock.ts): the promises the Settings texts and the
 * confirmation make, and the stored method.
 */
import {
    APP_LOCK_COPY,
    APP_LOCK_METHODS,
    DISTRESS_MODE_COPY,
    DISTRESS_TECH_DETAILS,
    PIN_SETUP_COPY,
    parseAppLockMethod,
} from '@/lib/appLock';
import { DISTRESS_MODES } from '@/lib/distressScope';

describe('app lock method', () => {
    it('off, the phone unlock or the SoulSync PIN; anything unknown reads as off', () => {
        expect(APP_LOCK_METHODS).toEqual(['off', 'device', 'pin']);
        for (const m of APP_LOCK_METHODS) expect(parseAppLockMethod(m)).toBe(m);
        for (const raw of [undefined, null, '', 'true', 'false', 'biometric', 42]) {
            expect(parseAppLockMethod(raw)).toBe('off');
        }
    });
});

describe('Settings copy', () => {
    it('the choice says which method comes with the distress PIN', () => {
        expect(APP_LOCK_COPY.methods.pin.detail).toMatch(/optional distress PIN/);
        expect(APP_LOCK_COPY.methods.device.detail).toMatch(/Fingerprint, face or your phone's screen lock/);
        expect(APP_LOCK_COPY.methods.device.detail).not.toMatch(/distress/i);
        // the screenshot block is announced where the lock is turned on
        expect(APP_LOCK_COPY.description).toMatch(/Screenshots are blocked/);
    });

    it('the distress confirmation says it cannot be undone and asks for a backup outside the phone', () => {
        const w = APP_LOCK_COPY.distressWarning;
        expect(w).toMatch(/notes, photos and other private details/);
        expect(w).toMatch(/cannot be undone/);
        expect(w).toMatch(/backup somewhere other than this phone/);
    });

    it('technical details: what it does, what is out of reach, no forgot-PIN', () => {
        expect(DISTRESS_TECH_DETAILS).toHaveLength(3);
        const d = DISTRESS_TECH_DETAILS.join(' ');
        expect(d).toMatch(/nothing on the lock screen to tell them apart/);
        expect(d).toMatch(/switches itself off/);
        expect(d).toMatch(/notification history/);
        expect(d).toMatch(/keyboard/);
        expect(d).toMatch(/no "forgot PIN"/);
    });

    it('both erase modes have copy; only "everything" empties the journal', () => {
        for (const m of DISTRESS_MODES) expect(DISTRESS_MODE_COPY[m].label.length).toBeGreaterThan(0);
        expect(DISTRESS_MODE_COPY.private.label).toMatch(/recommended/);
        expect(DISTRESS_MODE_COPY.private.detail).toMatch(/mood scores stay/);
        expect(DISTRESS_MODE_COPY.everything.detail).toMatch(/fresh install/);
    });

    it('every PIN setup step has a title, and the PIN warns there is no reset', () => {
        for (const step of Object.values(PIN_SETUP_COPY)) {
            expect(step.title.length).toBeGreaterThan(0);
            expect(step.confirm.length).toBeGreaterThan(0);
        }
        expect(PIN_SETUP_COPY.app.note).toMatch(/can't be reset/);
        expect(PIN_SETUP_COPY.change.note).toMatch(/can't be reset/);
    });
});
