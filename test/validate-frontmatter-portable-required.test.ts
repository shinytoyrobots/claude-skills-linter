import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateFrontmatter } from '../src/validate-frontmatter.js';
import type { ExtractResult } from '../src/types.js';

const skill = (data: Record<string, unknown>): ExtractResult => ({
  filePath: '/skills/x/SKILL.md',
  fileType: 'skill',
  errors: [],
  data: { ___body_length: 4, ___body_text: 'Body', ___file_size: 40, ___file_type: 'skill', ...data },
});

describe('portable-missing-field', () => {
  it('warns for each of name and description', async () => {
    const results = await validateFrontmatter([skill({})], 0, undefined, { portable: true });
    const missing = results.filter((r) => r.rule === 'portable-missing-field');
    assert.equal(missing.length, 2);
    assert.ok(missing.every((r) => r.severity === 'warning'));
  });

  it('is silent without --portable', async () => {
    const results = await validateFrontmatter([skill({})], 0);
    assert.ok(!results.some((r) => r.rule === 'portable-missing-field'));
  });
});
