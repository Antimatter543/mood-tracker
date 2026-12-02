/**
 * The current time from the internet, for the wait after wrong PINs
 * (lib/pinLock.ts says why the phone's own clock is not enough there).
 *
 * Over HTTPS: TLS proves the answer comes from that server, so someone holding
 * the phone cannot hand the app a made-up time by changing the clock, a proxy
 * or a Wi-Fi network. The app trusts only Android's system certificates (no
 * network_security_config adds user-installed ones), so a certificate the
 * holder installs is not accepted either.
 *
 * Asked ONLY while a wait after wrong PINs is running, never otherwise. The
 * request carries nothing from the journal: it is a plain GET of a public
 * page, so the server learns only that this phone asked for the time.
 *
 * Out of reach: a rooted phone or someone who controls a certificate authority
 * the phone trusts could still fake the time. Against them the Keystore is the
 * protection, not this wait.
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

/** Internet time in ms, or null when offline / no source answered in time. */
export async function fetchTrustedTime(): Promise<number | null> {
    for (const url of SOURCES) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
        try {
            const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
            if (!res.ok) continue;
            const ms = parseTraceTime(await res.text());
            if (ms !== null) return ms;
        } catch {
            // offline, timeout, TLS failure: try the next source
        } finally {
            clearTimeout(timer);
        }
    }
    return null;
}
