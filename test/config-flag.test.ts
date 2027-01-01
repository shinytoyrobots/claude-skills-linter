import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const CLI = resolve(import.meta.dirname, '..', 'bin', 'cli.js');
const root = mkdtempSync(join(tmpdir(), 'skill-lint-config-'));
after(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(join(root, 'commands'));
writeFileSync(join(root, 'commands', 'bad.md'), '---\nname: bad\n---\n\nBody.\n');
writeFileSync(join(root, 'skip.yaml'), 'ignore:\n  - "**/bad.md"\n');

const run = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: root, encoding: 'utf-8' });

describe('--config', () => {
  it('uses the named file for lint and graph', () => {
    assert.equal(run('lint', '.').status, 1);
    for (const command of ['lint', 'graph']) {
      const r = run(command, '.', '--config', 'skip.yaml');
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /0 files checked/);
    }
  });

  it('exits 2 when the file does not exist', () => {
    const r = run('lint', '.', '--config', 'nope.yaml');
    assert.equal(r.status, 2);
    assert.match(r.stderr, /not found/);
  });
});
