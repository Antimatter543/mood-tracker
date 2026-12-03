/**
 * The internet time for the wrong-PIN wait (lib/trustedTime.ts): parsed from
 * Cloudflare's trace page, fetched only through modules/trusted-time (Mozilla
 * roots + Certificate Transparency), every failure named for the lock screen.
 */
import { readFileSync } from 'fs';
import { resolve } from 'path';

const mockGet = jest.fn();
jest.mock('@/modules/trusted-time', () => ({ getFromTimeServer: (...a: unknown[]) => mockGet(...a) }));

import { TIME_FAILURE_COPY, fetchTrustedTime, parseTraceTime } from '@/lib/trustedTime';

beforeEach(() => mockGet.mockReset());

describe('trusted time', () => {
    it('reads ts= from a trace answer', () => {
        expect(parseTraceTime('fl=1\nh=cloudflare.com\nts=1796248950.123\nvisit_scheme=https\n')).toBe(1796248950123);
        expect(parseTraceTime('ts=1796248950\n')).toBe(1796248950000);
        expect(parseTraceTime('no time here')).toBeNull();
        expect(parseTraceTime('ts=abc')).toBeNull();
    });

    it('asks only HTTPS sources, and never with plain fetch', () => {
        const src = readFileSync(resolve(__dirname, '../lib/trustedTime.ts'), 'utf8');
        const urls = src.match(/'https?:\/\/[^']+'/g) ?? [];
        expect(urls.length).toBeGreaterThan(0);
        for (const u of urls) expect(u).toMatch(/^'https:\/\//);
        // the platform fetch would trust the phone's own (user-changeable) CA store
        expect(src).not.toMatch(/\bfetch\(/);
    });

    it('an answer becomes the time in ms', async () => {
        mockGet.mockResolvedValue({ ok: true, body: 'ts=1700000000.5\n' });
        expect(await fetchTrustedTime()).toEqual({ ok: true, ms: 1700000000500 });
    });

    it('an unreadable answer is named as such', async () => {
        mockGet.mockResolvedValue({ ok: true, body: '<html>' });
        expect(await fetchTrustedTime()).toEqual({ ok: false, reason: 'bad_answer' });
    });

    it('the module\'s failures come through as they are', async () => {
        for (const reason of ['untrusted_certificate', 'no_transparency', 'unavailable', 'timeout', 'unreachable', 'server']) {
            mockGet.mockResolvedValue({ ok: false, reason });
            expect(await fetchTrustedTime()).toEqual({ ok: false, reason });
        }
    });

    it('every failure has lock-screen copy that names it', () => {
        expect(Object.keys(TIME_FAILURE_COPY).sort()).toEqual(
            ['bad_answer', 'no_transparency', 'server', 'timeout', 'unavailable', 'unreachable', 'untrusted_certificate']
        );
        expect(TIME_FAILURE_COPY.no_transparency).toMatch(/Certificate Transparency/);
        expect(TIME_FAILURE_COPY.untrusted_certificate).toMatch(/Mozilla/);
    });
});

describe('the trust data plugin', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { ctLogLines } = require('../plugins/withTrustedTimeData.js');

    it('keeps usable, qualified and read-only logs without end, retired ones until retirement, drops the rest', () => {
        const key = 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE';
        const text: string = ctLogLines({
            log_list_timestamp: 'x',
            operators: [
                {
                    name: "Let's Encrypt",
                    logs: [
                        { log_id: 'a', key, state: { usable: {} } },
                        { log_id: 'b', key, state: { retired: { timestamp: '2025-01-01T00:00:00Z' } } },
                        { log_id: 'c', key, state: { pending: {} } },
                        { log_id: 'd', key, state: { rejected: {} } },
                    ],
                    tiled_logs: [{ log_id: 'e', key, state: { readonly: {} } }],
                },
            ],
        });
        const lines = text.split('\n').filter(l => l && !l.startsWith('#'));
        expect(lines).toEqual([
            `a ${key} Let's_Encrypt 0`,
            `b ${key} Let's_Encrypt ${Date.parse('2025-01-01T00:00:00Z')}`,
            `e ${key} Let's_Encrypt 0`,
        ]);
    });
});
