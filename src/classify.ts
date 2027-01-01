import { type FileType } from './types.js';

/** Known directory segments that map to file types. */
const SEGMENT_TYPE_MAP: ReadonlyMap<string, FileType> = new Map([
  ['commands', 'command'],
  ['agents', 'agent'],
  ['context', 'context'],
  ['skills', 'skill'],
  ['reference', 'context'],
  ['shared', 'context'],
  ['examples', 'context'],
  ['templates', 'context'],
  ['themes', 'context'],
]);

/**
 * Index of the `references` segment in `skills/{name}/references/`, or -1. A directory named
 * `references` nested below that one doesn't count, since it isn't the skill's.
 */
export function skillReferencesIndex(segments: string[]): number {
  for (let i = segments.length - 2; i >= 2; i--) {
    if (segments[i] === 'references' && segments[i - 2] === 'skills') return i;
  }
  return -1;
}

/**
 * Index of the directory a skill bundles a file in (`skills/{name}/{dir}/…`), or -1. Covers
 * any directory except the ones Claude Code gives their own meaning. It also matches a
 * plugin-level directory such as `skills/{suite}/_shared/`, which scopes it the same way.
 */
export function skillSubdirIndex(segments: string[]): number {
  for (let i = segments.length - 2; i >= 2; i--) {
    if (segments[i - 2] === 'skills' && !['agents', 'commands', 'context', 'skills'].includes(segments[i])) return i;
  }
  return -1;
}

/**
 * Classify a skill file by its path and frontmatter presence.
 *
 * Classification rules (in priority order):
 * 1. Basename `SKILL.md` (case-sensitive) → skill
 * 2. Basename `README.md` or `CLAUDE.md` (case-insensitive) → readme
 * 3. Inside `skills/{name}/references/` → reference
 * 4. Rightmost known directory segment → command | agent | context | skill
 * 5. Agent path + hasFrontmatter false → legacy-agent
 * 6. Any other file inside a skill's subdirectory → reference
 * 7. No match → unknown
 */
export function classifyFile(
  filePath: string,
  hasFrontmatter: boolean,
): FileType {
  const basename = filePath.split('/').pop() ?? '';

  // AC-3 (story-016): SKILL.md basename (case-sensitive) → skill
  if (basename === 'SKILL.md') {
    return 'skill';
  }

  // AC-9 (story-016): CLAUDE.md (case-insensitive) → readme
  if (basename.toLowerCase() === 'claude.md') {
    return 'readme';
  }

  // AC-4: README.md basename check (case-insensitive)
  if (basename.toLowerCase() === 'readme.md') {
    return 'readme';
  }

  // Split into segments and find the rightmost known directory segment (AC-7).
  const segments = filePath.split('/');

  // Bundled with one skill, so this outranks any directory nested beneath references/.
  if (skillReferencesIndex(segments) !== -1) {
    return 'reference';
  }

  let matchedType: FileType | undefined;

  for (const segment of segments) {
    const type = SEGMENT_TYPE_MAP.get(segment);
    if (type !== undefined) {
      matchedType = type;
      // Don't break — keep scanning so the rightmost wins.
    }
  }

  if (matchedType === undefined) {
    return 'unknown'; // AC-9
  }

  // AC-5 / AC-6: legacy-agent reclassification
  if (matchedType === 'agent') {
    return hasFrontmatter ? 'agent' : 'legacy-agent';
  }

  // Non-SKILL.md markdown in skills/ dirs: a loose file is a readme, and a file in a
  // subdirectory of the skill is one of its bundled resources.
  if (matchedType === 'skill') {
    if (skillSubdirIndex(segments) !== -1) return 'reference';
    const afterSkills = segments.slice(segments.lastIndexOf('skills') + 1);
    return afterSkills.length > 2 ? 'unknown' : 'readme';
  }

  return matchedType;
}
