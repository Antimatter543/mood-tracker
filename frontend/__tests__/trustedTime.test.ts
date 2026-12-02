/**
 * The internet time for the wrong-PIN wait (lib/trustedTime.ts): parsed from
 * Cloudflare's trace page, over HTTPS only, null when nothing answers.
 */
import { fetchTrustedTime, parseTraceTime } from '@/lib/trustedTime';
import { readFileSync } from 'fs';
import { resolve } from 'path';

describe('trusted time', () => {
    it('reads ts= from a trace answer', () => {
        expect(parseTraceTime('fl=1\nh=cloudflare.com\nts=1796248950.123\nvisit_scheme=https\n')).toBe(1796248950123);
        expect(parseTraceTime('ts=1796248950\n')).toBe(1796248950000);
        expect(parseTraceTime('no time here')).toBeNull();
        expect(parseTraceTime('ts=abc')).toBeNull();
    });

    it('asks only HTTPS sources', () => {
        const src = readFileSync(resolve(__dirname, '../lib/trustedTime.ts'), 'utf8');
        const urls = src.match(/'https?:\/\/[^']+'/g) ?? [];
        expect(urls.length).toBeGreaterThan(0);
        for (const u of urls) expect(u).toMatch(/^'https:\/\//);
    });

    it('offline (every source fails) answers null, never throws', async () => {
        const spy = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));
        expect(await fetchTrustedTime()).toBeNull();
        spy.mockRestore();
    });

    it('takes the first source that answers', async () => {
        const spy = jest.spyOn(global, 'fetch')
            .mockRejectedValueOnce(new Error('timeout'))
            .mockResolvedValueOnce({ ok: true, text: async () => 'ts=1700000000.5\n' } as Response);
        expect(await fetchTrustedTime()).toBe(1700000000500);
        expect(spy).toHaveBeenCalledTimes(2);
        spy.mockRestore();
    });
});
