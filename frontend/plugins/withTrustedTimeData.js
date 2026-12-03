// plugins/withTrustedTimeData.js
//
// Bundles, at prebuild, what modules/trusted-time needs to trust the time
// server (the wait after wrong PINs, lib/pinLock.ts), into the app's assets:
//
//   trusted-time/roots.pem    Mozilla's CA list (as used by Firefox), from
//                             curl.se, checked against its published SHA-256.
//                             ONLY these roots are trusted for the time request:
//                             no certificate installed on the phone (by the user,
//                             a work profile, the maker) counts there.
//   trusted-time/ct_logs.txt  Google's public Certificate Transparency log list
//                             (what Chrome enforces), one line per log:
//                             `<log_id> <key> <operator> <valid until ms|0>`.
//                             The time server's certificate must carry valid
//                             SCTs from 2+ operators in it (CtVerifier.java), so
//                             a certificate issued in secret is refused.
//
// Both are downloaded fresh on every prebuild, so each build carries the lists
// of its day. The prebuild FAILS when a download or check fails: a build
// without them would have no secure time (the module reports "unavailable").
//
// Why a snapshot and not a live download on the phone: the lists themselves
// would then need a trusted channel, which is the problem being solved.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { withDangerousMod } = require('@expo/config-plugins');

const ROOTS_URL = 'https://curl.se/ca/cacert.pem';
const ROOTS_SHA_URL = 'https://curl.se/ca/cacert.pem.sha256';
const CT_LOGS_URL = 'https://www.gstatic.com/ct/log_list/v3/log_list.json';

async function download(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`withTrustedTimeData: ${url} answered ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
}

/** The roots file, checked against curl.se's published SHA-256. */
async function fetchRoots() {
    const pem = await download(ROOTS_URL);
    const expected = (await download(ROOTS_SHA_URL)).toString('utf8').trim().split(/\s+/)[0];
    const actual = crypto.createHash('sha256').update(pem).digest('hex');
    if (actual !== expected) throw new Error('withTrustedTimeData: cacert.pem does not match its SHA-256');
    // Only the certificate blocks: no names or comments between them.
    const blocks = pem.toString('utf8').match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) || [];
    if (blocks.length < 50) throw new Error(`withTrustedTimeData: only ${blocks.length} roots in cacert.pem`);
    return blocks.join('\n') + '\n';
}

/**
 * Google's log list as `<log_id> <key> <operator> <valid until ms|0>` lines.
 * Accepted: usable, qualified and read-only logs (no end), retired logs (SCTs
 * from before their retirement). Pending and rejected logs are left out.
 */
function ctLogLines(list) {
    const lines = [`# ${CT_LOGS_URL} ${list.log_list_timestamp}`];
    for (const op of list.operators || []) {
        const operator = String(op.name).replace(/\s+/g, '_');
        for (const log of [...(op.logs || []), ...(op.tiled_logs || [])]) {
            const state = log.state || {};
            let until;
            if (state.usable || state.qualified || state.readonly) until = 0;
            else if (state.retired) until = Date.parse(state.retired.timestamp);
            else continue;
            if (!log.log_id || !log.key || Number.isNaN(until)) continue;
            lines.push(`${log.log_id} ${log.key} ${operator} ${until}`);
        }
    }
    return lines.join('\n') + '\n';
}

async function fetchCtLogs() {
    const list = JSON.parse((await download(CT_LOGS_URL)).toString('utf8'));
    const text = ctLogLines(list);
    const logs = text.split('\n').filter(l => l && !l.startsWith('#')).length;
    if (logs < 5) throw new Error(`withTrustedTimeData: only ${logs} usable CT logs in the list`);
    return text;
}

function withTrustedTimeData(config) {
    return withDangerousMod(config, [
        'android',
        async cfg => {
            const dir = path.join(cfg.modRequest.platformProjectRoot, 'app/src/main/assets/trusted-time');
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, 'roots.pem'), await fetchRoots());
            fs.writeFileSync(path.join(dir, 'ct_logs.txt'), await fetchCtLogs());
            return cfg;
        },
    ]);
}

module.exports = withTrustedTimeData;
module.exports.ctLogLines = ctLogLines;
