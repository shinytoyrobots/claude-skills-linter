import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const CLI = resolve(import.meta.dirname, '..', 'bin', 'cli.js');
const dirs: string[] = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function run(command: string, files: Record<string, string>, under = '') {
  const tmp = mkdtempSync(join(tmpdir(), 'skill-lint-review-'));
  dirs.push(tmp);
  const root = join(tmp, under);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  const r = spawnSync(process.execPath, [CLI, command, root, '--format', 'json'], { encoding: 'utf-8' });
  const found = JSON.parse(r.stdout) as Array<{ rule: string; severity: string; filePath: string }>;
  return { status: r.status, errors: found.filter((f) => f.severity === 'error').map((f) => f.rule).sort() };
}

const market = (plugins: unknown[], extra: object = {}) =>
  JSON.stringify({ name: 'm', owner: { name: 'o' }, plugins, ...extra });
const plugin = (name: string) => JSON.stringify({ name });
const skill = (name: string) => `---\nname: ${name}\ndescription: d\n---\n\nBody.\n`;
const broken = '---\nname: [\n---\n\nBody.\n';
const listedTool = {
  '.claude-plugin/marketplace.json': market([{ name: 'x', source: './tools/x' }]),
  'tools/x/.claude-plugin/plugin.json': plugin('x'),
  'tools/x/skills/s/SKILL.md': skill('s'),
};

describe('release review', () => {
  it('still checks root skills, commands and plugin commands outside plugins/', () => {
    for (const path of ['SKILL.md', 'skills/r/SKILL.md', 'commands/c.md', 'tools/x/commands/c.md']) {
      assert.deepEqual(run('lint', { ...listedTool, [path]: broken }).errors, ['parse-error'], path);
    }
  });

  it('reports same-named skills in one namespace, wherever the repo is checked out', () => {
    const files = { 'skills/g1/deploy/SKILL.md': skill('deploy'), 'skills/g2/deploy/SKILL.md': skill('deploy') };
    const collision = ['name-collision', 'name-collision'];
    assert.deepEqual(run('graph', files).errors, collision);
    const commands = { 'commands/a/go.md': skill('go'), 'commands/b/go.md': skill('go') };
    assert.deepEqual(run('graph', commands, 'skills/org/repo').errors, collision);
  });

  it('allows the same skill name in two plugins', () => {
    assert.deepEqual(run('graph', {
      '.claude-plugin/marketplace.json': market([{ name: 'a', source: './a' }, { name: 'b', source: './b' }]),
      'a/.claude-plugin/plugin.json': plugin('a'),
      'b/.claude-plugin/plugin.json': plugin('b'),
      'a/skills/setup/SKILL.md': skill('setup'),
      'b/skills/setup/SKILL.md': skill('setup'),
    }).errors, []);
  });

  it('accepts a strict:false entry with no plugin.json', () => {
    assert.deepEqual(run('lint', {
      ...listedTool,
      '.claude-plugin/marketplace.json': market([{ name: 'x', source: './tools/x' }, { name: 'y', source: './tools/y', strict: false }]),
      'tools/y/skills/t/SKILL.md': skill('t'),
    }).errors, []);
  });

  it('does not prefix pluginRoot onto a ./ source', () => {
    assert.deepEqual(run('lint', {
      '.claude-plugin/marketplace.json': market([{ name: 'root', source: './' }, { name: 'x', source: 'x' }], { metadata: { pluginRoot: './plugins' } }),
      '.claude-plugin/plugin.json': plugin('root'),
      'plugins/x/.claude-plugin/plugin.json': plugin('x'),
      'plugins/x/skills/s/SKILL.md': skill('s'),
    }).errors, []);
  });

  it('ignores placeholder YAML in any bundled directory', () => {
    const template = '---\nslug: <<fill: slug>>\n---\n\nT.\n';
    assert.deepEqual(run('lint', {
      'skills/a/SKILL.md': skill('a'),
      'skills/a/templates/t.md': template,
      'skills/a/examples/t.md': template,
    }).errors, []);
  });

  it('accepts a key with no value', () => {
    assert.deepEqual(run('lint', { 'skills/a/SKILL.md': '---\nname: a\ndescription:\n---\n\nBody.\n' }).errors, []);
  });

  it('reports a broken source when there are no files to check', () => {
    const r = run('lint', {
      '.claude-plugin/marketplace.json': market([{ name: 'x', source: './tools/x' }, { name: 'gone', source: './tools/gone' }]),
      'tools/x/.claude-plugin/plugin.json': plugin('x'),
    });
    assert.equal(r.status, 1);
    assert.ok(r.errors.includes('broken-plugin-source'), r.errors.join());
  });
});
