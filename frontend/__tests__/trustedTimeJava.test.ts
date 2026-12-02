/**
 * The time server's trust checks (modules/trusted-time, plain Java) run on a
 * desktop JVM against REAL certificates (__tests__/fixtures/trusted-time):
 * Certificate Transparency SCT signatures (RFC 6962), the two-operator rule,
 * and that only the bundled (Mozilla) roots are trusted.
 *
 * Needs a JDK (javac). CI runners have one; set SKIP_JAVA_TESTS=1 only where
 * there is none, never to get green.
 */
import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';

const FIXTURES = resolve(__dirname, 'fixtures/trusted-time');
const SRC = resolve(__dirname, '../modules/trusted-time/android/src/main/java/expo/modules/trustedtime');

const run = process.env.SKIP_JAVA_TESTS === '1' ? describe.skip : describe;

run('time server trust checks (Java)', () => {
    let results: Record<string, string> = {};

    beforeAll(() => {
        const out = mkdtempSync(join(tmpdir(), 'trusted-time-'));
        try {
            execFileSync('javac', ['-d', out, join(SRC, 'CtVerifier.java'), join(SRC, 'MozillaRoots.java'), join(FIXTURES, 'TrustedTimeChecks.java')], { stdio: 'pipe' });
            const text = execFileSync('java', ['-cp', out, 'TrustedTimeChecks', FIXTURES], { encoding: 'utf8' });
            results = Object.fromEntries(text.trim().split('\n').map(l => l.split('=') as [string, string]));
        } finally {
            rmSync(out, { recursive: true, force: true });
        }
    }, 60_000);

    it('reads the bundled CT log list', () => {
        expect(Number(results.logs)).toBeGreaterThan(20);
    });

    it("both time servers' real certificates carry valid SCTs from 2+ operators", () => {
        expect(Number(results['cloudflare.operators'])).toBeGreaterThanOrEqual(2);
        expect(results['cloudflare.vouched']).toBe('true');
        expect(Number(results['one.operators'])).toBeGreaterThanOrEqual(2);
        expect(results['one.vouched']).toBe('true');
    });

    it('a certificate changed after logging fails every SCT and its own signature', () => {
        expect(results['tampered.operators']).toBe('0');
        expect(results['tampered.vouched']).toBe('false');
    });

    it('SCTs are bound to the real issuer; a chain without one is refused', () => {
        expect(results['wrongIssuer.operators']).toBe('0');
        expect(results['wrongIssuer.vouched']).toBe('false');
        expect(results['noIssuer.vouched']).toBe('false');
    });

    it('unknown logs, a single operator, or logs retired before the SCT are not enough', () => {
        expect(results['unknownLogs.vouched']).toBe('false');
        expect(results['oneOperator.operators']).toBe('1');
        expect(results['oneOperator.vouched']).toBe('false');
        expect(results['retiredLogs.operators']).toBe('0');
    });

    it('only the bundled roots are trust anchors', () => {
        expect(results['trust.cloudflare.withItsCas']).toBe('true');
        expect(results['trust.one.withItsCas']).toBe('true');
        expect(results['trust.cloudflare.otherCaOnly']).toBe('false');
        expect(results['trust.emptyRootsRefused']).toBe('true');
    });
});
