/**
 * parseColor must read every colour string the themes define, in every format
 * they use (#RRGGBB, 'rgba(r, g, b, a)', 'rgba(r,g,b, a)'). A token it cannot
 * parse makes moodColor/alphaBlend fall back silently, so a chart would draw the
 * wrong shade with no error. Checked against a small independent decoder.
 */
import { parseColor, alphaBlend } from '@/components/visualisations/chartUtils';
import { themeColors, type ThemeName } from '@/styles/global';

type Rgba = { r: number; g: number; b: number; a: number };

/** Independent reference decoder for the two formats the themes use. */
function expected(color: string): Rgba {
    const hex = /^#([0-9a-f]{6})$/i.exec(color);
    if (hex) {
        const n = parseInt(hex[1], 16);
        return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 255 };
    }
    const rgba = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/.exec(color);
    if (rgba) {
        return {
            r: Number(rgba[1]),
            g: Number(rgba[2]),
            b: Number(rgba[3]),
            a: Math.round(Number(rgba[4]) * 255),
        };
    }
    throw new Error(`theme colour in a format this test does not know: ${color}`);
}

/** Every string leaf of a theme that is a colour, with its token path. */
function colourTokens(value: unknown, path: string, out: [string, string][] = []): [string, string][] {
    if (typeof value === 'string' && /^(#|rgb)/.test(value)) out.push([path, value]);
    else if (value && typeof value === 'object') {
        for (const [k, v] of Object.entries(value)) colourTokens(v, `${path}.${k}`, out);
    }
    return out;
}

const cases = (Object.keys(themeColors) as ThemeName[]).flatMap((name) =>
    colourTokens(themeColors[name], name).map(([path, color]) => ({ path, color, name })),
);

describe('parseColor over every theme colour token', () => {
    it('finds a real set of tokens (guards a vacuous pass)', () => {
        expect(cases.length).toBeGreaterThan(50);
        expect(cases.some((c) => c.color.startsWith('rgba'))).toBe(true);
    });

    it.each(cases)('$path ($color) decodes exactly', ({ color }) => {
        const parsed = parseColor(color);
        expect(parsed).not.toBeNull();
        const want = expected(color);
        expect(parsed!.r).toBe(want.r);
        expect(parsed!.g).toBe(want.g);
        expect(parsed!.b).toBe(want.b);
        // processColor rounds alpha; allow one step either way.
        expect(Math.abs(parsed!.a - want.a)).toBeLessThanOrEqual(1);
    });

    it.each(Object.keys(themeColors) as ThemeName[])(
        '%s: the grid token blends onto the card background to an opaque rgb()',
        (name) => {
            const t = themeColors[name];
            expect(alphaBlend(t.grid, t.cardBackground)).toMatch(/^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/);
        },
    );
});
