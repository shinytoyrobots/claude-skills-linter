import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const CLI = resolve(import.meta.dirname, '..', 'bin', 'cli.js');
const root = mkdtempSync(join(tmpdir(), 'skill-lint-large-'));
after(() => rmSync(root, { recursive: true, force: true }));

describe('piped output', () => {
  it('is complete when it is larger than a pipe buffer', () => {
    mkdirSync(join(root, 'commands'));
    for (let i = 0; i < 600; i++) {
      writeFileSync(join(root, 'commands', `c${i}.md`), '---\nname: x\n---\n\nBody.\n');
    }
    for (const command of ['lint', 'graph']) {
      const r = spawnSync(process.execPath, [CLI, command, root, '--format', 'json'], { encoding: 'utf-8', maxBuffer: 1 << 24 });
      assert.doesNotThrow(() => JSON.parse(r.stdout), `${command} output was truncated at ${r.stdout.length}`);
    }
  });
});
