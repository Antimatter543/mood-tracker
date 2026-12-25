/**
 * __tests__/r8OptimizationPlugin.test.ts
 *
 * Play DEX requirement (answer/18852573, enforced 2027-02-15): an app with more
 * than 10 MB of DEX needs >= 25% coverage on obfuscation, optimization AND
 * shrinking. 2.21.1 shipped with R8's optimizer OFF (the AAB's r8.json:
 * isOptimizationsEnabled false) because the Expo template's release buildType
 * names AGP's proguard-android.txt, which carries -dontoptimize.
 * plugins/withR8Optimization.js swaps it for proguard-android-optimize.txt.
 *
 * This pins the swap at the PR gate, against the template the INSTALLED Expo SDK
 * prebuilds from (so an SDK upgrade that reshapes the line fails here, not in the
 * release lane). The release lane's "Assert R8 optimized the Play AAB" step checks
 * the shipped artifact itself.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';

// Run the mod callback directly on a fake config instead of Expo's mod pipeline.
jest.mock('@expo/config-plugins', () => ({
  withAppBuildGradle: jest.fn((config: unknown, action: (c: unknown) => unknown) => action(config)),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports -- plain CJS config plugin
const withR8Optimization = require('../plugins/withR8Optimization');
const { enableR8Optimization } = withR8Optimization;

const FRONTEND = path.resolve(__dirname, '..');
const OPTIMIZE_CALL = 'getDefaultProguardFile("proguard-android-optimize.txt")';
const NO_OPTIMIZE_FILE = /["']proguard-android\.txt["']/;

/** android/app/build.gradle from the installed SDK's template (what `expo prebuild` starts from). */
function templateAppBuildGradle(): string {
  const tgz = path.join(FRONTEND, 'node_modules', 'expo', 'template.tgz');
  const tar = zlib.gunzipSync(fs.readFileSync(tgz));
  const field = (block: Buffer, start: number, end: number) =>
    block.toString('utf8', start, end).split('\0')[0];
  for (let offset = 0; offset + 512 <= tar.length; ) {
    const header = tar.subarray(offset, offset + 512);
    const name = field(header, 0, 100);
    if (!name) break;
    const prefix = field(header, 345, 500);
    const size = parseInt(field(header, 124, 136).trim(), 8) || 0;
    const body = offset + 512;
    if ((prefix ? `${prefix}/${name}` : name).endsWith('android/app/build.gradle')) {
      return tar.toString('utf8', body, body + size);
    }
    offset = body + Math.ceil(size / 512) * 512;
  }
  throw new Error(`android/app/build.gradle not found in ${tgz}`);
}

describe('enableR8Optimization', () => {
  it("points the installed Expo template's release build at the optimizing ProGuard file", () => {
    const out = enableR8Optimization(templateAppBuildGradle());
    expect(out).toContain(OPTIMIZE_CALL);
    expect(out).not.toMatch(NO_OPTIMIZE_FILE);
  });

  it('handles the single-quoted, paren-less Groovy call and is idempotent', () => {
    expect(
      enableR8Optimization("proguardFiles getDefaultProguardFile 'proguard-android.txt', 'proguard-rules.pro'")
    ).toBe("proguardFiles getDefaultProguardFile 'proguard-android-optimize.txt', 'proguard-rules.pro'");
    const once = enableR8Optimization(`proguardFiles ${OPTIMIZE_CALL}, "proguard-rules.pro"`);
    expect(enableR8Optimization(once)).toBe(once);
  });

  it('fails the prebuild when the build file names no default ProGuard file it knows', () => {
    expect(() =>
      enableR8Optimization('android { buildTypes { release { minifyEnabled true } } }')
    ).toThrow(/withR8Optimization/);
  });
});

describe('withR8Optimization', () => {
  it('rewrites app/build.gradle through withAppBuildGradle', () => {
    const config = {
      modResults: {
        language: 'groovy',
        contents: 'proguardFiles getDefaultProguardFile("proguard-android.txt"), "proguard-rules.pro"',
      },
    };
    expect(withR8Optimization(config).modResults.contents).toBe(
      `proguardFiles ${OPTIMIZE_CALL}, "proguard-rules.pro"`
    );
  });

  it('refuses a Kotlin DSL build file instead of skipping it', () => {
    const config = { modResults: { language: 'kt', contents: '' } };
    expect(() => withR8Optimization(config)).toThrow(/Groovy/);
  });

  it('is registered in app.json, with R8 minify on for release builds', () => {
    const appJson = JSON.parse(fs.readFileSync(path.join(FRONTEND, 'app.json'), 'utf8'));
    const plugins: unknown[] = appJson.expo.plugins;
    expect(plugins).toContain('./plugins/withR8Optimization');
    const buildProperties = plugins.find(
      (p: unknown) => Array.isArray(p) && p[0] === 'expo-build-properties'
    ) as [string, { android: Record<string, unknown> }];
    const android = buildProperties[1].android;
    // Optimization only runs when R8 runs at all.
    expect(android.enableMinifyInReleaseBuilds ?? android.enableProguardInReleaseBuilds).toBe(true);
  });
});
