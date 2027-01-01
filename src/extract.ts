import { pluginRoots } from './plugin-roots.js';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import matter from 'gray-matter';
import { glob } from 'glob';
import { join } from 'node:path';
import { classifyFile, skillSubdirIndex } from './classify.js';
import { type ExtractResult, type ParseError, type RepoFormat } from './types.js';

/**
 * Extract frontmatter and synthetic metadata from a single markdown file.
 *
 * Returns a structured ExtractResult — never throws. Parse errors are
 * captured in the `errors` array.
 */
export function extractFile(filePath: string): ExtractResult {
  const errors: ParseError[] = [];
  let raw: string;
  let fileSize: number;

  try {
    const buf = readFileSync(filePath);
    fileSize = buf.byteLength;
    raw = buf.toString('utf-8');
  } catch (err) {
    return {
      data: {},
      errors: [
        {
          message: `Failed to read file: ${(err as Error).message}`,
          filePath,
        },
      ],
      filePath,
      fileType: 'unknown',
    };
  }

  let data: Record<string, unknown> = {};
  let body = '';
  let hasFrontmatter = false;

  try {
    const parsed = matter(raw);
    data = parsed.data as Record<string, unknown>;
    body = parsed.content;
    // gray-matter returns an empty object when there is no frontmatter,
    // but it also returns an empty object for `---\n---`. Detect real
    // frontmatter by checking whether the raw input starts with the
    // delimiter.
    hasFrontmatter = raw.trimStart().startsWith('---');
  } catch (err) {
    // Invalid YAML — capture the error, keep going with body-only result (AC-4).
    errors.push({
      message: `YAML parse error: ${(err as Error).message}`,
      filePath,
    });
    // When gray-matter throws, we still have the raw content as the body.
    body = raw;
    hasFrontmatter = false;
  }

  // Inject synthetic metadata (AC-3).
  data['___has_frontmatter'] = hasFrontmatter;
  data['___body_length'] = body.length;
  data['___file_size'] = fileSize!;
  data['___body_text'] = body;
  data['___file_path'] = filePath;

  // Classify the file (AC-7: unknown when unclassifiable).
  const fileType = classifyFile(filePath, hasFrontmatter);
  data['___file_type'] = fileType;

  // Only skills, commands and agents have frontmatter the runtime reads. A bundled template
  // with placeholder YAML isn't broken, and must stay resolvable as a reference target.
  const bundledContext = fileType === 'context' && skillSubdirIndex(filePath.split('/')) !== -1;
  if (fileType === 'reference' || fileType === 'unknown' || bundledContext) {
    return { data, errors: [], filePath, fileType };
  }

  return { data, errors, filePath, fileType };
}

/**
 * Build glob patterns for plugin format discovery.
 *
 * Plugin format: skills/{name}/**\/*.md (all markdown in skill dirs),
 * context/{name}.md, agents/{name}.md
 */
function pluginPatterns(root: string): string[] {
  return [
    `${root}/SKILL.md`,          // single-skill plugin with a root-level SKILL.md (SR-013)
    `${root}/skills/**/*.md`,
    `${root}/context/*.md`,
    `${root}/agents/*.md`,
  ];
}

/**
 * Build glob patterns for multi-plugin format discovery, per plugin directory:
 * skills/**\/*.md (all markdown in skill dirs), context/{n}.md, agents/{n}.md
 *
 * A repo with plugins outside `plugins/` also gets each plugin's commands/ and whatever the
 * repo root holds: before 0.8.0 such a repo was linted as loose files, and must not lose
 * that coverage. A pure `plugins/` layout is scanned as it always was.
 */
function multiPluginPatterns(root: string): string[] {
  const plugins = pluginRoots(root);
  const elsewhere = plugins.some((p) => p !== '.' && !p.startsWith('plugins/'));
  const patterns = plugins.flatMap((plugin) => {
    const base = plugin === '.' ? root : `${root}/${plugin}`;
    return [
      `${base}/skills/**/*.md`,
      `${base}/context/*.md`,
      `${base}/agents/*.md`,
      ...(elsewhere ? [`${base}/commands/**/*.md`] : []),
    ];
  });
  if (!elsewhere) return patterns;

  patterns.push(`${root}/SKILL.md`, `${root}/commands/**/*.md`, `${root}/context/*.md`, `${root}/agents/*.md`);
  // Root skills, minus any directory that is a plugin or holds one.
  let rootSkills: string[] = [];
  try {
    rootSkills = readdirSync(join(root, 'skills'), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {
    // no root skills/
  }
  for (const name of rootSkills) {
    const dir = `skills/${name}`;
    if (plugins.some((p) => p === dir || p.startsWith(`${dir}/`))) continue;
    patterns.push(`${root}/${dir}/**/*.md`);
  }
  return patterns;
}

/**
 * Build glob patterns for project-skills format discovery.
 *
 * Project-skills: **\/.claude/skills/{name}/**\/*.md (all markdown in skill dirs)
 * The ** prefix matches zero or more path segments, so this discovers BOTH
 * root-level .claude/skills/ AND nested monorepo .claude/skills/ directories
 * (e.g. packages/frontend/.claude/skills/). node_modules exclusion in the
 * glob ignore list prevents discovery there.
 */
function projectSkillsPatterns(root: string): string[] {
  return [
    `${root}/**/.claude/skills/**/*.md`,
  ];
}

/**
 * Build glob patterns for legacy directory discovery.
 *
 * Legacy: commands/**\/*.md, agents/**\/*.md, context/**\/*.md
 */
function legacyPatterns(root: string): string[] {
  return [
    `${root}/commands/**/*.md`,
    `${root}/agents/**/*.md`,
    `${root}/context/**/*.md`,
  ];
}

/**
 * Extract frontmatter from all markdown files matching the given glob
 * patterns. Returns one ExtractResult per file.
 *
 * When `format` is provided, overrides `patterns` with format-specific
 * discovery globs rooted at `patterns[0]`'s parent (the skills root).
 *
 * Returns an empty array when no files match (AC-6).
 */
export async function extractAll(
  patterns: string[],
  ignore: string[] = [],
  format?: RepoFormat,
): Promise<ExtractResult[]> {
  let effectivePatterns: string[];

  if (format === 'plugin' || format === 'multi-plugin' || format === 'project-skills') {
    // For structured formats, the first pattern is expected to be a glob
    // rooted at the skills root. Extract the root directory from it.
    // Convention: patterns[0] is something like "/path/to/root/**/*.md"
    // We take the root from patterns[0] by stripping the glob suffix.
    const root = extractRoot(patterns);

    if (format === 'plugin') {
      effectivePatterns = pluginPatterns(root);
      // AC-3b (story-032): plugin format + .claude/skills/ → also extract project-skills
      if (existsSync(join(root, '.claude', 'skills'))) {
        effectivePatterns.push(...projectSkillsPatterns(root));
      }
    } else if (format === 'multi-plugin') {
      effectivePatterns = multiPluginPatterns(root);
      // AC-3b (story-032): multi-plugin format + .claude/skills/ → also extract project-skills
      if (existsSync(join(root, '.claude', 'skills'))) {
        effectivePatterns.push(...projectSkillsPatterns(root));
      }
    } else {
      // project-skills format
      effectivePatterns = projectSkillsPatterns(root);
      // AC-3 (story-032): project-skills + legacy dirs → extract from BOTH
      if (existsSync(join(root, 'commands')) ||
          existsSync(join(root, 'agents')) ||
          existsSync(join(root, 'context'))) {
        effectivePatterns.push(...legacyPatterns(root));
      }
    }
  } else {
    effectivePatterns = patterns;
  }

  const allMatched = await Promise.all(
    effectivePatterns.map((pattern) =>
      glob(pattern, { nodir: true, ignore: ['**/node_modules/**', ...ignore] })
    )
  );
  const files: string[] = allMatched.flat();

  // Deduplicate in case patterns overlap, and sort for a stable processing order.
  // glob returns filesystem order, which can vary run-to-run; sorting keeps the graph
  // engine's "first-seen" (duplicate-content, name-collision) and cycle-representative
  // reporting deterministic (INV-2).
  const unique = [...new Set(files)].sort();

  return unique.map((f) => extractFile(f));
}

/**
 * Extract the root directory from a set of glob patterns.
 *
 * Takes the first pattern and strips any glob suffix (everything from
 * the first `*` or `{` character onward), then removes trailing slashes.
 */
function extractRoot(patterns: string[]): string {
  const first = patterns[0] ?? '.';
  // Find the first glob metacharacter
  const globIdx = first.search(/[*?{[]/);
  if (globIdx === -1) {
    // No glob chars — the pattern is a literal path
    return first;
  }
  // Strip from the glob char back to the last directory separator
  const prefix = first.slice(0, globIdx);
  return prefix.replace(/\/+$/, '') || '.';
}
