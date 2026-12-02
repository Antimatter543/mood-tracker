/**
 * What the distress wipe erases (lib/distressScope.ts): the stored mode must
 * never be read as "erase less" by accident.
 */
import {
    DEFAULT_DISTRESS_MODE,
    DEFAULT_DISTRESS_SCOPE,
    DISTRESS_CATEGORIES,
    parseDistressMode,
    scopeFor,
} from '@/lib/distressScope';

describe('distress scope', () => {
    it('default: everything private is erased, the journal itself is kept', () => {
        expect(DEFAULT_DISTRESS_MODE).toBe('private');
        for (const c of DISTRESS_CATEGORIES) {
            expect(DEFAULT_DISTRESS_SCOPE[c]).toBe(c !== 'defaultActivityLinks' && c !== 'entries');
        }
    });

    it('"everything" erases every category', () => {
        for (const c of DISTRESS_CATEGORIES) expect(scopeFor('everything')[c]).toBe(true);
    });

    it('missing, broken or old storage reads as the default', () => {
        for (const raw of [undefined, null, '', '{}', 'not json', '{"entries":true}', 42]) {
            expect(parseDistressMode(raw)).toBe('private');
        }
        expect(parseDistressMode('everything')).toBe('everything');
    });
});
