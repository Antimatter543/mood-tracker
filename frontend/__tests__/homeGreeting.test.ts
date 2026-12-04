/**
 * Home's page title is the time-of-day greeting, and its glyph must switch on
 * the SAME hour boundaries — a "Good morning" next to a moon is the kind of
 * mismatch nobody notices until a user screenshots it.
 *
 * Both helpers are pure, so this walks all 24 hours rather than spot-checking.
 */
import { bucketForHour } from '@/components/visualisations/transforms/timeOfDay';
import { greetingForHour, greetingIconForHour } from '@/lib/greeting';

const ALL_HOURS = Array.from({ length: 24 }, (_, h) => h);

describe('Home greeting', () => {
    it('greets by time of day', () => {
        expect(greetingForHour(0)).toBe('Good night');
        expect(greetingForHour(6)).toBe('Good morning');
        expect(greetingForHour(11)).toBe('Good morning');
        expect(greetingForHour(12)).toBe('Good afternoon');
        expect(greetingForHour(16)).toBe('Good afternoon');
        expect(greetingForHour(18)).toBe('Good evening');
        expect(greetingForHour(21)).toBe('Good evening');
        expect(greetingForHour(23)).toBe('Good night');
    });

    it('pairs each greeting with one glyph, on the same boundaries', () => {
        const pairs = new Map<string, Set<string>>();
        for (const h of ALL_HOURS) {
            const greeting = greetingForHour(h);
            if (!pairs.has(greeting)) pairs.set(greeting, new Set());
            pairs.get(greeting)!.add(greetingIconForHour(h));
        }

        expect([...pairs.keys()].sort()).toEqual([
            'Good afternoon',
            'Good evening',
            'Good morning',
            'Good night',
        ]);
        // Exactly one glyph per greeting == the two functions never disagree.
        for (const [, glyphs] of pairs) expect(glyphs.size).toBe(1);
    });

    it('uses a distinct glyph per part of the day', () => {
        const glyphs = new Set(ALL_HOURS.map(greetingIconForHour));
        expect(glyphs.size).toBe(4);
    });

    it('switches exactly on the Time of day chart boundaries', () => {
        expect(greetingForHour(4)).toBe('Good night');
        expect(greetingForHour(5)).toBe('Good morning');
        expect(greetingForHour(16)).toBe('Good afternoon');
        expect(greetingForHour(17)).toBe('Good evening');
        expect(greetingForHour(21)).toBe('Good evening');
        expect(greetingForHour(22)).toBe('Good night');
    });

    it('agrees with the chart bucket for every hour (a new entry lands where the greeting says)', () => {
        const GREETING_FOR_BUCKET = {
            morning: 'Good morning',
            afternoon: 'Good afternoon',
            evening: 'Good evening',
            night: 'Good night',
        } as const;
        for (const h of ALL_HOURS) {
            expect(greetingForHour(h)).toBe(GREETING_FOR_BUCKET[bucketForHour(h)!]);
        }
    });

    it('covers every hour (no undefined greeting or glyph)', () => {
        for (const h of ALL_HOURS) {
            expect(typeof greetingForHour(h)).toBe('string');
            expect(typeof greetingIconForHour(h)).toBe('string');
        }
    });
});
