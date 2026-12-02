package expo.modules.trustedtime;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.Reader;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.Signature;
import java.security.cert.X509Certificate;
import java.security.spec.X509EncodedKeySpec;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Certificate Transparency check (RFC 6962) for the time server's certificate:
 * counts the log OPERATORS whose signed certificate timestamps (SCTs), embedded
 * in the certificate, verify against the public CT log list bundled at build
 * time (plugins/withTrustedTimeData.js). A certificate a CA issued in secret
 * (e.g. to impersonate the time server) is not in the public logs, so it has no
 * valid SCTs and is refused.
 *
 * Plain Java, no Android classes, so it can be checked on a desktop JVM
 * against real certificates (README.md next to the module says how).
 *
 * The bundled list is one line per log:
 *   <log_id base64> <public key base64 DER> <operator> <valid until, epoch ms; 0 = no end>
 * A log is accepted for an SCT whose timestamp is before its end (a retired
 * log's retirement time). Pending and rejected logs are not in the file.
 */
public final class CtVerifier {
    private CtVerifier() {}

    /** Chrome's CT policy: SCTs from at least two distinct log operators. */
    public static final int MIN_OPERATORS = 2;

    /**
     * The whole check for a server chain as presented: the leaf is really
     * signed by the next certificate, and MIN_OPERATORS log operators vouch
     * for it. (The chain's trust in a Mozilla root is TLS's job: MozillaRoots.)
     */
    public static boolean vouchedFor(List<X509Certificate> chain, Map<String, Log> logs) {
        if (chain.size() < 2) return false;
        X509Certificate leaf = chain.get(0);
        X509Certificate issuer = chain.get(1);
        if (!leaf.getIssuerX500Principal().equals(issuer.getSubjectX500Principal())) return false;
        try {
            leaf.verify(issuer.getPublicKey());
        } catch (Exception e) {
            return false;
        }
        return verifiedOperators(leaf, issuer, logs) >= MIN_OPERATORS;
    }

    /** OID 1.3.6.1.4.1.11129.2.4.2: the embedded SCT list extension. */
    static final String SCT_LIST_OID = "1.3.6.1.4.1.11129.2.4.2";
    private static final byte[] SCT_LIST_OID_DER = {
        0x06, 0x0A, 0x2B, 0x06, 0x01, 0x04, 0x01, (byte) 0xD6, 0x79, 0x02, 0x04, 0x02
    };

    public static final class Log {
        final PublicKey key;
        final String operator;
        final long validUntilMs;

        Log(PublicKey key, String operator, long validUntilMs) {
            this.key = key;
            this.operator = operator;
            this.validUntilMs = validUntilMs;
        }
    }

    /** Read the bundled log list (see the class comment). Keys it cannot read are skipped. */
    public static Map<String, Log> readLogs(Reader in) throws IOException {
        Map<String, Log> logs = new HashMap<>();
        BufferedReader r = new BufferedReader(in);
        String line;
        while ((line = r.readLine()) != null) {
            line = line.trim();
            if (line.isEmpty() || line.startsWith("#")) continue;
            String[] p = line.split(" ", 4);
            if (p.length != 4) continue;
            PublicKey key = parseKey(Base64.getDecoder().decode(p[1]));
            if (key == null) continue;
            logs.put(p[0], new Log(key, p[2], Long.parseLong(p[3])));
        }
        return logs;
    }

    private static PublicKey parseKey(byte[] der) {
        for (String alg : new String[] {"EC", "RSA"}) {
            try {
                return KeyFactory.getInstance(alg).generatePublic(new X509EncodedKeySpec(der));
            } catch (Exception ignored) {
                // try the next algorithm
            }
        }
        return null;
    }

    /**
     * How many distinct log operators vouch for `leaf` (issued by `issuer`)
     * with a valid embedded SCT. 0 when it has none or none verify.
     */
    public static int verifiedOperators(X509Certificate leaf, X509Certificate issuer, Map<String, Log> logs) {
        try {
            byte[] ext = leaf.getExtensionValue(SCT_LIST_OID);
            if (ext == null) return 0;
            // getExtensionValue: OCTET STRING { OCTET STRING { TLS SignedCertificateTimestampList } }
            byte[] list = derContent(derContent(ext, 0x04), 0x04);
            byte[] tbs = tbsWithoutSctList(leaf.getEncoded());
            byte[] issuerKeyHash = MessageDigest.getInstance("SHA-256").digest(issuer.getPublicKey().getEncoded());

            Set<String> operators = new HashSet<>();
            int pos = 2; // uint16 total length
            int end = Math.min(list.length, 2 + u16(list, 0));
            while (pos + 2 <= end) {
                int len = u16(list, pos);
                pos += 2;
                if (pos + len > end) break;
                byte[] sct = Arrays.copyOfRange(list, pos, pos + len);
                pos += len;
                String op = verifySct(sct, tbs, issuerKeyHash, logs);
                if (op != null) operators.add(op);
            }
            return operators.size();
        } catch (Exception e) {
            return 0;
        }
    }

    /** The operator of the log that signed this SCT, or null when it does not verify. */
    private static String verifySct(byte[] sct, byte[] tbs, byte[] issuerKeyHash, Map<String, Log> logs) throws Exception {
        if (sct.length < 1 + 32 + 8 + 2 || sct[0] != 0) return null; // v1 only
        String logId = Base64.getEncoder().encodeToString(Arrays.copyOfRange(sct, 1, 33));
        Log log = logs.get(logId);
        if (log == null) return null;
        long timestamp = 0;
        for (int i = 33; i < 41; i++) timestamp = (timestamp << 8) | (sct[i] & 0xFF);
        if (log.validUntilMs != 0 && timestamp >= log.validUntilMs) return null;
        int extLen = u16(sct, 41);
        int p = 43 + extLen;
        if (p + 4 > sct.length) return null;
        byte[] extensions = Arrays.copyOfRange(sct, 43, p);
        int hashAlg = sct[p] & 0xFF;
        int sigAlg = sct[p + 1] & 0xFF;
        int sigLen = u16(sct, p + 2);
        if (hashAlg != 4 || p + 4 + sigLen > sct.length) return null; // SHA-256 only
        byte[] sig = Arrays.copyOfRange(sct, p + 4, p + 4 + sigLen);

        ByteArrayOutputStream signed = new ByteArrayOutputStream();
        signed.write(0); // sct_version v1
        signed.write(0); // signature_type certificate_timestamp
        signed.write(sct, 33, 8); // timestamp
        signed.write(0);
        signed.write(1); // entry_type precert_entry
        signed.write(issuerKeyHash);
        signed.write((tbs.length >> 16) & 0xFF);
        signed.write((tbs.length >> 8) & 0xFF);
        signed.write(tbs.length & 0xFF);
        signed.write(tbs);
        signed.write((extensions.length >> 8) & 0xFF);
        signed.write(extensions.length & 0xFF);
        signed.write(extensions);

        String alg;
        if (sigAlg == 3) alg = "SHA256withECDSA";
        else if (sigAlg == 1) alg = "SHA256withRSA";
        else return null;
        Signature s = Signature.getInstance(alg);
        s.initVerify(log.key);
        s.update(signed.toByteArray());
        return s.verify(sig) ? log.operator : null;
    }

    /**
     * The certificate's TBSCertificate with the SCT list extension removed:
     * what the log signed (the precertificate's TBS, RFC 6962 3.2).
     */
    static byte[] tbsWithoutSctList(byte[] certDer) {
        byte[] tbs = derContentTlv(certDer, 0x30, 0); // Certificate -> first element
        byte[] tbsBody = derContent(tbs, 0x30);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        int pos = 0;
        while (pos < tbsBody.length) {
            int[] h = header(tbsBody, pos);
            int tag = tbsBody[pos] & 0xFF;
            int next = h[0] + h[1];
            if (tag == 0xA3) {
                byte[] extsSeq = derContent(Arrays.copyOfRange(tbsBody, pos, next), 0xA3);
                byte[] exts = derContent(extsSeq, 0x30);
                ByteArrayOutputStream kept = new ByteArrayOutputStream();
                int e = 0;
                while (e < exts.length) {
                    int[] eh = header(exts, e);
                    int eEnd = eh[0] + eh[1];
                    byte[] ext = Arrays.copyOfRange(exts, e, eEnd);
                    byte[] extBody = derContent(ext, 0x30);
                    boolean isSct = extBody.length >= SCT_LIST_OID_DER.length
                        && Arrays.equals(Arrays.copyOfRange(extBody, 0, SCT_LIST_OID_DER.length), SCT_LIST_OID_DER);
                    if (!isSct) kept.write(ext, 0, ext.length);
                    e = eEnd;
                }
                byte[] newSeq = tlv(0x30, kept.toByteArray());
                byte[] wrapped = tlv(0xA3, newSeq);
                out.write(wrapped, 0, wrapped.length);
            } else {
                out.write(tbsBody, pos, next - pos);
            }
            pos = next;
        }
        return tlv(0x30, out.toByteArray());
    }

    // ── minimal DER ──────────────────────────────────────────────────────────

    /** [contentStart, contentLength] of the TLV at `pos`. */
    private static int[] header(byte[] d, int pos) {
        int p = pos + 1;
        int len = d[p++] & 0xFF;
        if ((len & 0x80) != 0) {
            int n = len & 0x7F;
            if (n == 0 || n > 4) throw new IllegalArgumentException("bad DER length");
            len = 0;
            for (int i = 0; i < n; i++) len = (len << 8) | (d[p++] & 0xFF);
        }
        if (p + len > d.length) throw new IllegalArgumentException("DER overrun");
        return new int[] {p, len};
    }

    /** Content of the TLV at the start of `d`, which must carry `tag`. */
    private static byte[] derContent(byte[] d, int tag) {
        if ((d[0] & 0xFF) != tag) throw new IllegalArgumentException("unexpected DER tag");
        int[] h = header(d, 0);
        return Arrays.copyOfRange(d, h[0], h[0] + h[1]);
    }

    /** The whole TLV of element `index` inside the TLV `d` (tag `tag`). */
    private static byte[] derContentTlv(byte[] d, int tag, int index) {
        byte[] body = derContent(d, tag);
        int pos = 0;
        for (int i = 0; pos < body.length; i++) {
            int[] h = header(body, pos);
            int end = h[0] + h[1];
            if (i == index) return Arrays.copyOfRange(body, pos, end);
            pos = end;
        }
        throw new IllegalArgumentException("DER element missing");
    }

    private static byte[] tlv(int tag, byte[] content) {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        o.write(tag);
        int n = content.length;
        if (n < 0x80) {
            o.write(n);
        } else if (n < 0x100) {
            o.write(0x81);
            o.write(n);
        } else if (n < 0x10000) {
            o.write(0x82);
            o.write(n >> 8);
            o.write(n & 0xFF);
        } else {
            o.write(0x83);
            o.write(n >> 16);
            o.write((n >> 8) & 0xFF);
            o.write(n & 0xFF);
        }
        o.write(content, 0, content.length);
        return o.toByteArray();
    }

    private static int u16(byte[] d, int pos) {
        return ((d[pos] & 0xFF) << 8) | (d[pos + 1] & 0xFF);
    }
}
