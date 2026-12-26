/**
 * Files out of the installed Expo SDK's prebuild template (`node_modules/expo/template.tgz`):
 * the android/ tree `expo prebuild` starts from, BEFORE any config plugin touches it.
 *
 * A config plugin that rewrites a template file by pattern is only as good as the pattern's fit
 * to that file, and an SDK upgrade reshapes the file without a word. A plugin test that runs the
 * rewrite on the installed SDK's real file fails at the PR gate, not in the release lane.
 * Reads the tarball with node's zlib alone (ustar headers), so no `tar` dependency.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import { APP_ROOT } from './sourceScan';

const TEMPLATE_TGZ = path.join(APP_ROOT, 'node_modules', 'expo', 'template.tgz');

/** Text of `relPath` (e.g. `android/build.gradle`) from the installed SDK's template. */
export function expoTemplateFile(relPath: string): string {
  const tar = zlib.gunzipSync(fs.readFileSync(TEMPLATE_TGZ));
  const field = (block: Buffer, start: number, end: number) =>
    block.toString('utf8', start, end).split('\0')[0];
  for (let offset = 0; offset + 512 <= tar.length; ) {
    const header = tar.subarray(offset, offset + 512);
    const name = field(header, 0, 100);
    if (!name) break;
    const prefix = field(header, 345, 500);
    const size = parseInt(field(header, 124, 136).trim(), 8) || 0;
    const body = offset + 512;
    const entry = prefix ? `${prefix}/${name}` : name;
    // Entries sit under a `package/` folder, hence the leading slash on the match.
    if (entry.endsWith(`/${relPath}`)) {
      return tar.toString('utf8', body, body + size);
    }
    offset = body + Math.ceil(size / 512) * 512;
  }
  throw new Error(`${relPath} not found in ${TEMPLATE_TGZ}`);
}
