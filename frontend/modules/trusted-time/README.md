# trusted-time

One HTTPS GET to the time server for the wait after wrong PINs
(`lib/trustedTime.ts`, `lib/pinLock.ts`). It exists because that wait is the
only thing between a 4 to 8 digit PIN and someone typing all of them, and the
phone's clock is set by whoever holds the phone.

## What it trusts

- **Only Mozilla's CA list** (the one Firefox ships), bundled at build time
  from curl.se and checked against its published SHA-256
  (`plugins/withTrustedTimeData.js`). The phone's own trust store is not used
  for this request, so a certificate the holder installs, or one a work profile
  or the phone's maker added, does not count. Mozilla's list is broad enough
  that any certificate authority Cloudflare moves to is on it.
- **Certificate Transparency**: the server's certificate must carry embedded
  signed certificate timestamps (SCTs) from at least **two log operators** on
  Google's public CT log list (Chrome's policy), also bundled at build time.
  `CtVerifier.java` checks each SCT signature (RFC 6962, precertificate entry).
  A certificate issued in secret has no such SCTs and is refused; one issued in
  the open is visible to anyone watching the logs.

Android checks CT by itself only from Android 16, hence the own check.

## Errors

Never thrown; the lock screen names each one (`TIME_FAILURE_COPY`):
`unavailable` (lists missing from the build), `untrusted_certificate`,
`no_transparency`, `timeout`, `unreachable`, `server`.

## Limits

- The lists are the build day's snapshot. CT logs are renewed about yearly; a
  very old build can refuse a certificate logged only to newer logs and says
  so (`no_transparency`). Below 10 wrong PINs the phone's clock then times the
  wait; from 10 on, an app update is needed.
- A rooted phone can change the app itself; there the Keystore protects the
  PINs, not this wait.

## Checking CtVerifier on a desktop JVM

`CtVerifier` has no Android dependencies:

```sh
openssl s_client -connect cloudflare.com:443 -servername cloudflare.com -showcerts </dev/null \
  | awk '/BEGIN CERT/{n++} n{print > ("cert-" n ".pem")}'
node -e "const {ctLogLines}=require('./plugins/withTrustedTimeData.js');fetch('https://www.gstatic.com/ct/log_list/v3/log_list.json').then(r=>r.json()).then(j=>require('fs').writeFileSync('ct_logs.txt',ctLogLines(j)))"
# then call CtVerifier.verifiedOperators(cert-1, cert-2, CtVerifier.readLogs(ct_logs.txt)): 2 or more
```
