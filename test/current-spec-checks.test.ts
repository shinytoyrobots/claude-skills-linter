import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateFrontmatter } from '../src/validate-frontmatter.js';
import type { ExtractResult, FileType } from '../src/types.js';

const file = (fileType: FileType, data: Record<string, unknown>): ExtractResult => ({
  filePath: `/repo/${fileType}s/x/${fileType === 'skill' ? 'SKILL' : 'x'}.md`,
  fileType,
  errors: [],
  data: { name: 'x', description: 'd', ___body_length: 4, ___body_text: 'Body', ___file_size: 40, ___file_type: fileType, ...data },
});

const rules = async (input: ExtractResult, level = 1) =>
  (await validateFrontmatter([input], level)).map((r) => r.rule);

describe('compatibility-length', () => {
  it('warns past 500 characters, at level 1 only', async () => {
    const long = file('skill', { compatibility: 'x'.repeat(501) });
    assert.deepEqual(await rules(long), ['compatibility-length']);
    assert.deepEqual(await rules(long, 0), []);
    assert.deepEqual(await rules(file('skill', { compatibility: 'x'.repeat(500) })), []);
  });
});

describe('paths-in-command', () => {
  it('warns for a command and not for a skill', async () => {
    assert.deepEqual(await rules(file('command', { paths: 'src/**' })), ['paths-in-command']);
    assert.deepEqual(await rules(file('skill', { paths: 'src/**' })), []);
  });
});

describe('agent-name', () => {
  it('warns at level 0 for names Claude Code will not load', async () => {
    for (const name of ['a:b', '-a', 'a'.repeat(257)]) {
      assert.deepEqual(await rules(file('agent', { name }), 0), ['agent-name'], name);
    }
    assert.deepEqual(await rules(file('agent', { name: 'code-reviewer' }), 0), []);
  });
});

describe('unloadable-name', () => {
  it('warns for a folder or frontmatter name Claude Code will not offer', async () => {
    const byFolder = { ...file('skill', {}), filePath: '/repo/skills/a<b/SKILL.md' };
    assert.deepEqual(await rules(byFolder, 0), ['unloadable-name']);
    assert.deepEqual(await rules(file('skill', { name: 'a\u200Bb' }), 0), ['unloadable-name']);
    assert.deepEqual(await rules(file('skill', { name: 'plain-name' }), 0), []);
  });
});

describe('tool roster', () => {
  it('knows the current tools', async () => {
    const tools = 'TaskCreate TaskGet TaskList TaskUpdate Workflow ListAgents SendToProject';
    assert.ok(!(await rules(file('skill', { 'allowed-tools': tools, ___body_text: 'Use Workflow.' }))).includes('unknown-tool'));
  });
});
