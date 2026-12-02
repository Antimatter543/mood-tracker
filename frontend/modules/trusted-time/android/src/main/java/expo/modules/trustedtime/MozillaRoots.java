package expo.modules.trustedtime;

import java.io.InputStream;
import java.security.KeyStore;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;

/**
 * The ONLY trust anchors for the time request: Mozilla's CA list as bundled at
 * build time (plugins/withTrustedTimeData.js). The phone's own trust store is
 * never consulted, so certificates installed on the phone do not count.
 *
 * Plain Java (no Android classes) so __tests__/trustedTimeJava.test.ts can
 * check it on a desktop JVM.
 */
public final class MozillaRoots {
    private MozillaRoots() {}

    /** A key store holding exactly the certificates in `pem` (one entry each). */
    public static KeyStore keyStore(InputStream pem) throws Exception {
        KeyStore store = KeyStore.getInstance(KeyStore.getDefaultType());
        store.load(null, null);
        int i = 0;
        for (Certificate c : CertificateFactory.getInstance("X.509").generateCertificates(pem)) {
            store.setCertificateEntry("mozilla-" + i++, c);
        }
        if (store.size() == 0) throw new IllegalStateException("no roots");
        return store;
    }
}
