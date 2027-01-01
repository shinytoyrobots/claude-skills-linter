import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { detectFormat } from '../src/detect-format.js';
import { extractAll } from '../src/extract.js';
import { loadConfig } from '../src/config.js';
import { listedPluginRoots, pluginRoots } from '../src/plugin-roots.js';
import { validateManifest } from '../src/validate-manifest.js';

const dirs: string[] = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'skill-lint-roots-'));
  dirs.push(root);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
}

const market = (plugins: unknown[], extra: object = {}) =>
  JSON.stringify({ name: 'm', owner: { name: 'o' }, plugins, ...extra });
const plugin = (name: string) => JSON.stringify({ name });
const skill = (name: string) => `---\nname: ${name}\ndescription: d\n---\n\nBody.\n`;

const suites = () => repo({
  '.claude-plugin/marketplace.json': market([
    { name: 'dr', source: './skills/dr' },
    { name: 'remote', source: { source: 'github', repo: 'a/b' } },
  ]),
  'skills/dr/.claude-plugin/plugin.json': plugin('dr'),
  'skills/dr/skills/explore/SKILL.md': skill('explore'),
});

describe('plugins listed outside plugins/', () => {
  it('detects multi-plugin from marketplace sources', () => {
    const root = suites();
    assert.equal(detectFormat(root, loadConfig(root)), 'multi-plugin');
  });

  it('discovers their skills and skips remote sources', async () => {
    const root = suites();
    assert.deepEqual(listedPluginRoots(root), ['skills/dr']);
    const results = await extractAll([`${root}/**/*.md`], [], 'multi-plugin');
    assert.deepEqual(results.map((r) => r.filePath), [join(root, 'skills/dr/skills/explore/SKILL.md')]);
  });

  it('reports nothing for a valid manifest', () => {
    const root = suites();
    assert.deepEqual(validateManifest(root, 'multi-plugin', loadConfig(root)), []);
  });

  it('warns about an unlisted sibling plugin', () => {
    const root = suites();
    mkdirSync(join(root, 'skills/extra/.claude-plugin'), { recursive: true });
    writeFileSync(join(root, 'skills/extra/.claude-plugin/plugin.json'), plugin('extra'));
    const found = validateManifest(root, 'multi-plugin', loadConfig(root));
    assert.deepEqual(found.map((r) => r.rule), ['unlisted-plugin']);
  });

  it('honors metadata.pluginRoot', () => {
    const root = repo({
      '.claude-plugin/marketplace.json': market([{ name: 'a', source: 'a' }], { metadata: { pluginRoot: './pkgs' } }),
      'pkgs/a/.claude-plugin/plugin.json': plugin('a'),
      'pkgs/a/skills/s/SKILL.md': skill('s'),
    });
    assert.deepEqual(pluginRoots(root), ['pkgs/a']);
    assert.deepEqual(validateManifest(root, 'multi-plugin', loadConfig(root)), []);
  });

  it('does not follow a source out of the repo', () => {
    const root = repo({ '.claude-plugin/marketplace.json': market([{ name: 'x', source: '../x' }]) });
    assert.deepEqual(listedPluginRoots(root), []);
  });
});
