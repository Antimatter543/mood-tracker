import expo.modules.trustedtime.CtVerifier;
import expo.modules.trustedtime.MozillaRoots;

import java.io.ByteArrayInputStream;
import java.io.FileInputStream;
import java.io.FileReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.security.KeyStore;
import java.security.cert.CertPathValidator;
import java.security.cert.CertificateFactory;
import java.security.cert.PKIXParameters;
import java.security.cert.X509Certificate;
import java.text.SimpleDateFormat;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;

/**
 * Runs the time server's trust checks (modules/trusted-time) against real
 * certificates and prints `case=value` lines for __tests__/trustedTimeJava.test.ts.
 * Usage: java TrustedTimeChecks <fixtures dir>
 */
public class TrustedTimeChecks {
    static String dir;

    static X509Certificate cert(String name) throws Exception {
        return (X509Certificate) CertificateFactory.getInstance("X.509")
            .generateCertificate(new FileInputStream(dir + "/" + name));
    }

    static void out(String name, Object value) {
        System.out.println(name + "=" + value);
    }

    /** PKIX validation of [leaf, issuer] against `roots` on a fixed day (fixtures do expire). */
    static boolean chainsTo(String rootsFile, X509Certificate leaf, X509Certificate issuer) throws Exception {
        KeyStore roots = MozillaRoots.keyStore(new FileInputStream(dir + "/" + rootsFile));
        PKIXParameters p = new PKIXParameters(roots);
        p.setRevocationEnabled(false);
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd");
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        p.setDate(f.parse("2026-12-02"));
        try {
            CertPathValidator.getInstance("PKIX").validate(
                CertificateFactory.getInstance("X.509").generateCertPath(Arrays.asList(leaf, issuer)), p);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    public static void main(String[] args) throws Exception {
        dir = args[0];
        Map<String, CtVerifier.Log> logs = CtVerifier.readLogs(new FileReader(dir + "/ct_logs.txt"));
        X509Certificate cfLeaf = cert("cloudflare-leaf.pem"), cfIssuer = cert("cloudflare-issuer.pem");
        X509Certificate oneLeaf = cert("one-leaf.pem"), oneIssuer = cert("one-issuer.pem");

        out("logs", logs.size());
        out("cloudflare.operators", CtVerifier.verifiedOperators(cfLeaf, cfIssuer, logs));
        out("cloudflare.vouched", CtVerifier.vouchedFor(List.of(cfLeaf, cfIssuer), logs));
        out("one.operators", CtVerifier.verifiedOperators(oneLeaf, oneIssuer, logs));
        out("one.vouched", CtVerifier.vouchedFor(List.of(oneLeaf, oneIssuer), logs));

        // A certificate changed after the logs signed it (one byte of its name).
        byte[] der = cfLeaf.getEncoded();
        String latin = new String(der, StandardCharsets.ISO_8859_1);
        int at = latin.indexOf("cloudflare.com");
        der[at] = (byte) 'd';
        X509Certificate tampered = (X509Certificate) CertificateFactory.getInstance("X.509")
            .generateCertificate(new ByteArrayInputStream(der));
        out("tampered.operators", CtVerifier.verifiedOperators(tampered, cfIssuer, logs));
        out("tampered.vouched", CtVerifier.vouchedFor(List.of(tampered, cfIssuer), logs));

        // The SCTs are bound to the real issuer's key.
        out("wrongIssuer.operators", CtVerifier.verifiedOperators(cfLeaf, oneIssuer, logs));
        out("wrongIssuer.vouched", CtVerifier.vouchedFor(List.of(cfLeaf, oneIssuer), logs));
        out("noIssuer.vouched", CtVerifier.vouchedFor(List.of(cfLeaf), logs));

        // Logs the build does not know count for nothing.
        out("unknownLogs.vouched", CtVerifier.vouchedFor(List.of(cfLeaf, cfIssuer), new HashMap<>()));

        // Only one operator's logs known: one operator is not enough.
        String firstOperator = null;
        Map<String, CtVerifier.Log> oneOperator = new HashMap<>();
        for (String line : Files.readAllLines(Paths.get(dir, "ct_logs.txt"))) {
            String[] p = line.split(" ");
            if (line.startsWith("#") || p.length != 4) continue;
            Map<String, CtVerifier.Log> single = CtVerifier.readLogs(new java.io.StringReader(line));
            if (CtVerifier.verifiedOperators(oneLeaf, oneIssuer, single) == 1) {
                if (firstOperator == null) firstOperator = p[2];
                if (p[2].equals(firstOperator)) oneOperator.putAll(single);
            }
        }
        out("oneOperator.operators", CtVerifier.verifiedOperators(oneLeaf, oneIssuer, oneOperator));
        out("oneOperator.vouched", CtVerifier.vouchedFor(List.of(oneLeaf, oneIssuer), oneOperator));

        // Every log retired before these SCTs were made: none counts.
        StringBuilder retired = new StringBuilder();
        for (String line : Files.readAllLines(Paths.get(dir, "ct_logs.txt"))) {
            String[] p = line.split(" ");
            if (line.startsWith("#") || p.length != 4) continue;
            retired.append(p[0]).append(' ').append(p[1]).append(' ').append(p[2]).append(" 1\n");
        }
        Map<String, CtVerifier.Log> retiredLogs = CtVerifier.readLogs(new java.io.StringReader(retired.toString()));
        out("retiredLogs.operators", CtVerifier.verifiedOperators(cfLeaf, cfIssuer, retiredLogs));

        // Trust: only the bundled roots count.
        out("trust.cloudflare.withItsCas", chainsTo("roots-cloudflare-cas.pem", cfLeaf, cfIssuer));
        out("trust.one.withItsCas", chainsTo("roots-cloudflare-cas.pem", oneLeaf, oneIssuer));
        out("trust.cloudflare.otherCaOnly", chainsTo("roots-other-ca.pem", cfLeaf, cfIssuer));
        boolean emptyRefused;
        try {
            MozillaRoots.keyStore(new ByteArrayInputStream(new byte[0]));
            emptyRefused = false;
        } catch (Exception e) {
            emptyRefused = true;
        }
        out("trust.emptyRootsRefused", emptyRefused);
    }
}
