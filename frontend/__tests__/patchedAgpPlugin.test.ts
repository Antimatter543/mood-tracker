/**
 * __tests__/patchedAgpPlugin.test.ts
 *
 * Play reads a bundle's shrinking / optimization stats from its r8.json, and AGP 8.10.0-8.10.1,
 * 8.11.0-8.11.1 and 8.12.0-8.12.2 can overflow those stats for a large app, so Play Console shows
 * Optimization "-" and Shrinking "-" (patched: AGP 8.11.2+, 8.12.3+, 8.13.0+, 9.0.0+; the DEX
 * requirement is enforced 2027-02-15). React Native's catalog brings AGP 8.12.0 and the Expo
 * template names it with no version, so plugins/withPatchedAgp.js writes 8.12.3 onto that line.
 *
 * This pins the rewrite at the PR gate, against the root build.gradle the INSTALLED Expo SDK
 * prebuilds from (so an SDK upgrade that reshapes the line fails here, not in the release lane).
 */
import { expoTemplateFile } from '@/testing/expoTemplate';
import { readSource } from '@/testing/sourceScan';

// Run the mod callback directly on a fake config instead of Expo's mod pipeline.
jest.mock('@expo/config-plugins', () => ({
  withProjectBuildGradle: jest.fn((config: unknown, action: (c: unknown) => unknown) => action(config)),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports -- plain CJS config plugin
const withPatchedAgp = require('../plugins/withPatchedAgp');
const { pinPatchedAgp } = withPatchedAgp;

const UNVERSIONED = "classpath('com.android.tools.build:gradle')";
const PINNED = "classpath('com.android.tools.build:gradle:8.12.3')";

/** A root build.gradle with `line` among its buildscript dependencies, one per line like the template. */
const withLine = (line: string) => `buildscript {\n  dependencies {\n    ${line}\n  }\n}\n`;

describe('pinPatchedAgp', () => {
  it("pins the installed Expo template's unversioned AGP classpath to 8.12.3, and moves nothing else", () => {
    const template = expoTemplateFile('android/build.gradle');
    // The premise of the whole plugin: the template carries no AGP version of its own.
    expect(template).toContain(UNVERSIONED);
    expect(pinPatchedAgp(template)).toBe(template.replace(UNVERSIONED, PINNED));
  });

  it.each([
    ['double-quoted', 'classpath("com.android.tools.build:gradle")', 'classpath("com.android.tools.build:gradle:8.12.3")'],
    ['paren-less', "classpath 'com.android.tools.build:gradle'", "classpath 'com.android.tools.build:gradle:8.12.3'"],
  ])('handles the %s Groovy call', (_shape, input, expected) => {
    expect(pinPatchedAgp(withLine(input))).toBe(withLine(expected));
  });

  it('is idempotent: a second prebuild over an already pinned file changes nothing', () => {
    const once = pinPatchedAgp(withLine(UNVERSIONED));
    expect(once).toContain(PINNED);
    expect(pinPatchedAgp(once)).toBe(once);
  });

  it.each([
    ['no AGP line at all', "classpath('org.jetbrains.kotlin:kotlin-gradle-plugin')"],
    ['a different explicit AGP version', "classpath('com.android.tools.build:gradle:8.12.0')"],
    ['AGP only in a comment', `// ${UNVERSIONED}`],
  ])('fails the prebuild on %s instead of silently dropping the pin', (_shape, line) => {
    expect(() => pinPatchedAgp(withLine(line))).toThrow(/withPatchedAgp/);
  });
});

describe('withPatchedAgp', () => {
  it('rewrites the root build.gradle through withProjectBuildGradle', () => {
    const config = { modResults: { language: 'groovy', contents: withLine(UNVERSIONED) } };
    expect(withPatchedAgp(config).modResults.contents).toBe(withLine(PINNED));
  });

  it('refuses a Kotlin DSL build file instead of skipping it', () => {
    const config = { modResults: { language: 'kt', contents: '' } };
    expect(() => withPatchedAgp(config)).toThrow(/Groovy/);
  });

  it('is registered in app.json', () => {
    expect(JSON.parse(readSource('app.json')).expo.plugins).toContain('./plugins/withPatchedAgp');
  });
});
