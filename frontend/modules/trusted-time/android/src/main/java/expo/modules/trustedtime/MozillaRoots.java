package expo.modules.trustedtime;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.cert.CertificateFactory;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The ONLY trust anchors for the time request: Mozilla's CA list as bundled at
 * build time (plugins/withTrustedTimeData.js). The phone's own trust store is
 * never consulted, so certificates installed on the phone do not count.
 *
 * Reads the PEM blocks itself: curl's cacert.pem has a name and a fingerprint
 * line before each certificate, which Android's certificate parser does not
 * skip the way a desktop JVM does (a whole bundle then fails to load).
 *
 * Plain Java (no Android classes) so __tests__/trustedTimeJava.test.ts can
 * check it on a desktop JVM.
 */
public final class MozillaRoots {
    private MozillaRoots() {}

    private static final Pattern PEM = Pattern.compile(
        "-----BEGIN CERTIFICATE-----(.+?)-----END CERTIFICATE-----", Pattern.DOTALL);

    /** A key store holding exactly the certificates in `pem` (one entry each). */
    public static KeyStore keyStore(InputStream pem) throws Exception {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        byte[] chunk = new byte[8192];
        int n;
        while ((n = pem.read(chunk)) > 0) buf.write(chunk, 0, n);
        String text = new String(buf.toByteArray(), StandardCharsets.US_ASCII);

        KeyStore store = KeyStore.getInstance(KeyStore.getDefaultType());
        store.load(null, null);
        CertificateFactory factory = CertificateFactory.getInstance("X.509");
        Matcher m = PEM.matcher(text);
        int i = 0;
        while (m.find()) {
            byte[] der = java.util.Base64.getMimeDecoder().decode(m.group(1));
            store.setCertificateEntry("mozilla-" + i++, factory.generateCertificate(new ByteArrayInputStream(der)));
        }
        if (store.size() == 0) throw new IllegalStateException("no roots");
        return store;
    }
}
