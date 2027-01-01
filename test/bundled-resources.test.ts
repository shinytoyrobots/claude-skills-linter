import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { extractAll } from '../src/extract.js';
import { loadConfig } from '../src/config.js';
import { validateGraph } from '../src/validate-graph.js';

const dirs: string[] = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

async function graph(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'skill-lint-bundle-'));
  dirs.push(root);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  const results = await extractAll([`${root}/**/*.md`]);
  const config = { ...loadConfig(root), format: 'plugin' as const };
  return validateGraph(results, config, root);
}

const skill = (name: string, body = 'Body.') => `---\nname: ${name}\ndescription: d\n---\n\n${body}\n`;
const template = '---\nslug: <<fill: slug>>\n---\n\nTemplate.\n';
const rules = (results: Awaited<ReturnType<typeof graph>>) => results.map((r) => r.rule).sort();

describe('bundled resources', () => {
  it('same-named assets in two skills neither collide nor count as duplicates', async () => {
    assert.deepEqual(rules(await graph({
      'skills/a/SKILL.md': skill('a'),
      'skills/b/SKILL.md': skill('b'),
      'skills/a/assets/record.md': template,
      'skills/b/assets/record.md': template,
    })), []);
  });

  it('allows vendored copies across plugins but not within one skill', async () => {
    const copy = 'Shared notes.\n';
    const across = await graph({
      'one/.claude-plugin/plugin.json': '{"name":"one"}',
      'two/.claude-plugin/plugin.json': '{"name":"two"}',
      'one/docs/notes.md': copy,
      'two/docs/notes.md': copy,
    });
    assert.deepEqual(rules(across), []);
    const within = await graph({
      'skills/a/SKILL.md': skill('a'),
      'skills/a/assets/x.md': copy,
      'skills/a/assets/y.md': copy,
    });
    assert.deepEqual(rules(within), ['duplicate-content']);
  });

  it('ignores a runtime state path but still reports a real missing file', async () => {
    const found = await graph({
      'skills/a/SKILL.md': skill('a', 'Read ./.dr/index.md, then ./missing.md.'),
    });
    assert.deepEqual(found.map((r) => r.message), ['Broken reference to "./missing.md"']);
  });
});
