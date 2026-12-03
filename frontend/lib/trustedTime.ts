import { getFromTimeServer, type TimeServerFailure } from '@/modules/trusted-time';

/**
 * The current time from the internet, for the wait after wrong PINs
 * (lib/pinLock.ts says why the phone's own clock is not enough there).
 *
 * Asked through modules/trusted-time (native), which trusts ONLY Mozilla's CA
 * list (the one Firefox uses) and demands Certificate Transparency: the time
 * server's certificate must be in the public CT logs, vouched for by 2+ log
 * operators. Both lists are bundled at build time
 * (plugins/withTrustedTimeData.js). So:
 *   - certificates installed on the phone (by its holder, a work profile or
 *     the maker) are not accepted for this request,
 *   - a certificate a CA issued in secret (say, to fake the time for someone
 *     guessing PINs) is refused, and issuing one in the open would be seen in
 *     the public logs.
 *
 * Asked ONLY while a wait after wrong PINs is running, never otherwise. The
 * request carries nothing from the journal: a plain GET of a public page, so
 * the server learns only that this phone asked for the time.
 *
 * Out of reach: a rooted phone can change the app itself. Against that the
 * Keystore protects the PINs, not this wait. The lists are a snapshot of the
 * build day: a build far older than the CT logs it knows (logs are renewed
 * about yearly) can refuse a newer certificate, and then says so
 * (no_transparency).
 */

/** Cloudflare's trace page: a tiny text answer with `ts=<unix seconds>`. */
const SOURCES = ['https://cloudflare.com/cdn-cgi/trace', 'https://one.one.one.one/cdn-cgi/trace'];
const TIMEOUT_MS = 5000;

/** Parse `ts=1733150000.123` out of a trace answer (ms), or null. */
export function parseTraceTime(body: string): number | null {
    const m = /^ts=(\d+(?:\.\d+)?)$/m.exec(body);
    if (!m) return null;
    const ms = Math.round(parseFloat(m[1]) * 1000);
    return Number.isFinite(ms) && ms > 0 ? ms : null;
}

export type TimeFailure = TimeServerFailure | 'bad_answer';
export type TrustedTime = { ok: true; ms: number } | { ok: false; reason: TimeFailure };

/** What went wrong, for the lock screen (the owner must see why a PIN cannot be tried). */
export const TIME_FAILURE_COPY: Record<TimeFailure, string> = {
    unreachable: "Couldn't reach the time server: no internet connection?",
    timeout: "The time server didn't answer in time.",
    server: 'The time server answered with an error.',
    bad_answer: "The time server's answer couldn't be read.",
    untrusted_certificate:
        "The time server's certificate isn't from a certificate authority on Mozilla's list, so its answer wasn't used.",
    no_transparency:
        "The time server's certificate isn't in the public Certificate Transparency logs, so its answer wasn't used.",
    unavailable: "This build of SoulSync can't check the time securely.",
};

/** The internet time, or why there is none. Never throws. */
export async function fetchTrustedTime(): Promise<TrustedTime> {
    const answer = await getFromTimeServer(SOURCES, TIMEOUT_MS);
    if (!answer.ok) return answer;
    const ms = parseTraceTime(answer.body);
    return ms === null ? { ok: false, reason: 'bad_answer' } : { ok: true, ms };
}
