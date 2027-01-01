import { readFileSync } from 'node:fs';
import { resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import spectralCore from '@stoplight/spectral-core';
import spectralFunctions from '@stoplight/spectral-functions';
import type { Config, ExtractResult, RepoFormat, ValidationResult } from './types.js';
import { resolveLevel } from './profiles.js';

const { Spectral } = spectralCore;
const { schema } = spectralFunctions;

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Map Spectral severity numbers to our string severities. */
const SEVERITY_MAP: Record<number, ValidationResult['severity']> = {
  0: 'error',
  1: 'warning',
  2: 'info',
  3: 'info',
};

/** Load a JSON schema from the schemas/ directory. */
function loadSchema(filename: string): Record<string, unknown> {
  const schemaPath = resolve(__dirname, '..', 'schemas', filename);
  return JSON.parse(readFileSync(schemaPath, 'utf-8')) as Record<string, unknown>;
}

const commandSchema = loadSchema('command.schema.json');
const agentSchema = loadSchema('agent.schema.json');
const skillSchema = loadSchema('skill.schema.json');

/**
 * Known built-in Claude Code tools (PascalCase, case-sensitive).
 *
 * The roster moves faster than this package's release cadence, so `unknown-tool`
 * stays a warning (never an error) — a stale allow-list must not false-positive a
 * skill that declares a newer built-in. Refreshed 2027-01 against
 * code.claude.com/docs/en/tools-reference. Task{Create,Get,List,Update} are current but only
 * on some models and session types. SendToProject, SavePlugin and McpTaskCheck aren't listed
 * there, but sessions do offer them.
 */
const BUILTIN_TOOLS: ReadonlySet<string> = new Set([
  'Read', 'Write', 'Edit', 'Bash', 'Glob', 'Grep', 'Agent',
  'WebSearch', 'WebFetch', 'AskUserQuestion', 'TodoRead', 'TodoWrite', 'NotebookEdit',
  'EnterWorktree', 'ExitWorktree', 'EnterPlanMode', 'ExitPlanMode',
  'Task', 'TaskStop', 'TaskOutput',
  'Skill', 'ToolSearch', 'SlashCommand', 'SendMessage', 'Monitor', 'ScheduleWakeup',
  'BashOutput', 'KillShell', 'Artifact', 'ReportFindings',
  'CronCreate', 'CronDelete', 'CronList', 'RemoteTrigger', 'PushNotification',
  'ReadMcpResourceTool', 'ListMcpResourcesTool', 'ReadMcpResourceDirTool',
  'TaskCreate', 'TaskGet', 'TaskList', 'TaskUpdate',
  'Workflow', 'ListAgents', 'SendToProject', 'SavePlugin', 'EndConversation', 'McpTaskCheck',
]);

/**
 * Extract the base tool name from a pattern-style declaration.
 * e.g. "Bash(python*)" → "Bash", "Read" → "Read", "(orphan)" → ""
 */
export function extractBaseToolName(tool: string): string {
  const parenIndex = tool.indexOf('(');
  if (parenIndex === -1) return tool;
  return tool.slice(0, parenIndex);
}

/**
 * Tokenize an `allowed-tools` string into individual grants.
 *
 * A single linear paren-depth scan (SR-016): whitespace and commas are delimiters
 * only at paren-depth 0, so a `Bash(...)`/`Tool(...)` pattern whose argument contains
 * spaces (e.g. `Bash(git status:*)`) stays one token instead of being split into a
 * bogus tool. Linear-time by construction — no backtracking, satisfies INV-4 (no ReDoS).
 */
export function tokenizeAllowedTools(value: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let depth = 0;
  for (const ch of value) {
    if (ch === '(') {
      depth++;
      current += ch;
    } else if (ch === ')') {
      if (depth > 0) depth--;
      current += ch;
    } else if ((ch === ',' || /\s/.test(ch)) && depth === 0) {
      if (current) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current) tokens.push(current);
  return tokens;
}

/**
 * Normalize allowed-tools to an array of strings.
 * Handles both array format and comma/space-delimited string format.
 */
function normalizeAllowedTools(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string') return tokenizeAllowedTools(value).filter(Boolean);
  return [];
}

/** Boolean-typed frontmatter fields that accept the extended truthy/falsy forms (SR-015). */
const BOOLEAN_TOLERANT_FIELDS = ['disable-model-invocation', 'user-invocable', 'background'];
const BOOLEAN_TOKENS = new Set(['true', 'false', 'yes', 'no', 'on', 'off', '1', '0']);

/**
 * SR-015: coerce accepted string/number forms of boolean fields to real booleans
 * (in place) so schema type-checking does not false-positive on `off`/`yes`/`1`/etc.
 * (v2.1.218+). A value NOT in the accepted set is left untouched, so a genuinely
 * invalid value (e.g. `banana`) still fails schema validation.
 */
function coerceBooleanFields(data: Record<string, unknown>): void {
  for (const field of BOOLEAN_TOLERANT_FIELDS) {
    const v = data[field];
    if (typeof v === 'boolean') continue;
    if (typeof v === 'string' && BOOLEAN_TOKENS.has(v.toLowerCase())) {
      data[field] = ['true', 'yes', 'on', '1'].includes(v.toLowerCase());
    } else if (typeof v === 'number' && (v === 0 || v === 1)) {
      data[field] = v === 1;
    }
  }
}

/** The frontmatter fields valid under the portable Agent Skills spec (SR-012). */
const PORTABLE_FIELDS = new Set([
  'name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools',
]);

/**
 * SR-010: warn (never error) when a skill's frontmatter `name` differs from its
 * parent directory name, naming which identifier governs invocation in the detected
 * format. Defaults to "directory name governs" when the format is undetermined.
 * In suite-monorepo format the two must match, so a mismatch is an error.
 */
export function checkNameDirMismatch(
  result: ExtractResult,
  format: RepoFormat | undefined,
): ValidationResult | null {
  if (result.fileType !== 'skill') return null;
  const name = result.data['name'];
  if (typeof name !== 'string' || name.length === 0) return null;
  const dirName = basename(dirname(result.filePath));
  if (name === dirName) return null;
  const frontmatterWins = format === 'plugin' || format === 'multi-plugin';
  const message = frontmatterWins
    ? `frontmatter name "${name}" overrides the directory name "${dirName}" for invocation in ${format} format`
    : `frontmatter name "${name}" differs from directory "${dirName}"; the directory name governs invocation`;
  return {
    filePath: result.filePath,
    rule: 'name-dir-mismatch',
    severity: format === 'suite-monorepo' ? 'error' : 'warning',
    message,
  };
}

/** Angle brackets, controls, and invisible, direction-changing or non-plain blank characters. */
const UNLOADABLE_CHARS = /[<>\p{Cc}\p{Cf}\p{Co}\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]/u;

/**
 * Claude Code doesn't offer a skill or command whose folder or file name has these
 * characters, and ignores such a frontmatter `name`. Nothing says so at runtime.
 */
function checkLoadableName(result: ExtractResult): ValidationResult[] {
  if (result.fileType !== 'skill' && result.fileType !== 'command') return [];
  const onDisk = result.fileType === 'skill' ? basename(dirname(result.filePath)) : basename(result.filePath);
  const out: ValidationResult[] = [];
  const add = (message: string) => out.push({ filePath: result.filePath, rule: 'unloadable-name', severity: 'warning', message });
  if (UNLOADABLE_CHARS.test(onDisk)) {
    add(`${result.fileType === 'skill' ? 'directory' : 'file'} name has angle brackets or invisible characters, so Claude Code will not offer this ${result.fileType}`);
  }
  const name = result.data['name'];
  if (typeof name === 'string' && UNLOADABLE_CHARS.test(name)) {
    add('frontmatter name has angle brackets or invisible characters, so Claude Code ignores it');
  }
  return out;
}

/**
 * SR-012: in portable mode, flag every frontmatter field outside the portable set
 * as non-portable to the Agent Skills spec (claude.ai upload / Skills API). Warning
 * severity — the field is valid in Claude Code, just not portable elsewhere.
 */
function checkPortableFields(result: ExtractResult): ValidationResult[] {
  if (result.fileType !== 'skill') return [];
  const out: ValidationResult[] = [];
  for (const key of Object.keys(result.data)) {
    if (key.startsWith('___')) continue;
    if (PORTABLE_FIELDS.has(key)) continue;
    out.push({
      filePath: result.filePath,
      rule: 'non-portable-field',
      severity: 'warning',
      message: `frontmatter field "${key}" is Claude-Code-only and not portable to the Agent Skills spec (claude.ai upload / Skills API)`,
    });
  }
  return out;
}

/**
 * In portable mode, flag skill names containing "anthropic" or "claude": the Skills API
 * and claude.ai upload reject them. Not a general rule — Claude Code loads such names
 * (Anthropic's own `claude-api` skill), so it only applies when portability is requested.
 */
function checkPortableName(result: ExtractResult): ValidationResult[] {
  if (result.fileType !== 'skill') return [];
  const name = result.data['name'];
  if (typeof name !== 'string') return [];
  const hit = ['anthropic', 'claude'].find((w) => name.toLowerCase().includes(w));
  if (!hit) return [];
  return [{
    filePath: result.filePath,
    rule: 'non-portable-name',
    severity: 'warning',
    message: `skill name "${name}" contains reserved word "${hit}"; the Skills API and claude.ai upload reject it`,
  }];
}

/**
 * In portable mode, `name` and `description` are required: the Skills API and claude.ai
 * upload reject a skill without them, although Claude Code loads it.
 */
function checkPortableRequired(result: ExtractResult): ValidationResult[] {
  if (result.fileType !== 'skill') return [];
  return ['name', 'description']
    .filter((field) => !result.data[field])
    .map((field) => ({
      filePath: result.filePath,
      rule: 'portable-missing-field',
      severity: 'warning' as const,
      message: `"${field}" is required by the Skills API and claude.ai upload`,
    }));
}

/** A rule definition with the x-skill-lint-level extension. */
export interface LevelRule {
  given: string;
  severity: number;
  message: string;
  then: {
    function: unknown;
    functionOptions?: unknown;
  };
  extensions: { 'x-skill-lint-level': number };
}

/** Default config values used when no config is provided. */
const DEFAULT_CONFIG: Pick<Config, 'models' | 'tools' | 'limits'> = {
  models: ['opus', 'sonnet', 'haiku', 'fable'],
  tools: { mcp_pattern: 'mcp__*', custom: [] },
  limits: { max_file_size: 15360 },
};

/**
 * Build the complete ruleset (Level 0 + Level 1) programmatically.
 *
 * Level 0 rules:
 * - required-fields-command: JSON Schema validation for command frontmatter
 * - required-fields-agent: JSON Schema validation for agent frontmatter
 * - required-fields-skill: JSON Schema validation for skill (SKILL.md) frontmatter
 * - non-empty-body: Checks ___body_length > 0
 * - missing-description: Warns when a skill has no description
 * - agent-name: Warns about names that stop an agent from loading
 *
 * Level 1 rules:
 * - model-enum: Checks model value is in config.models list
 * - unknown-tool: Checks allowed-tools entries are known
 * - tools-not-in-body: Checks at least one allowed tool appears in body
 * - file-size-limit: Checks ___file_size <= config.limits.max_file_size
 * - skill-name-format: Checks skill name matches kebab-case pattern
 * - effort-invalid: Checks effort value is one of [low, medium, high, xhigh, max]
 * - skill-name-length: Warns when a skill name exceeds the 64-character Agent Skills limit
 * - compatibility-length: Warns when `compatibility` exceeds 500 characters
 * - paths-in-command: Warns when a command declares `paths`
 */
function buildRules(config?: Pick<Config, 'models' | 'tools' | 'limits'>): Record<string, LevelRule> {
  const cfg = config ?? DEFAULT_CONFIG;
  const level0Extensions = { 'x-skill-lint-level': 0 as const };
  const level1Extensions = { 'x-skill-lint-level': 1 as const };

  /** Custom inline function: checks ___body_length > 0. */
  const nonEmptyBodyFn = (targetVal: unknown): Array<{ message: string }> => {
    const target = targetVal as Record<string, unknown>;
    const bodyLength = target['___body_length'];
    if (typeof bodyLength === 'number' && bodyLength <= 0) {
      return [{ message: 'File body must not be empty' }];
    }
    return [];
  };

  /** Custom inline function: Claude Code recommends a description but doesn't require one. */
  const missingDescriptionFn = (targetVal: unknown): Array<{ message: string }> => {
    const description = (targetVal as Record<string, unknown>)['description'];
    if (description === undefined || description === null || description === '') {
      return [{ message: 'no description; Claude falls back to the first line of the body when deciding whether to use the skill' }];
    }
    return [];
  };

  /** Custom inline function: the Agent Skills spec caps `compatibility` at 500 characters. */
  const compatibilityLengthFn = (targetVal: unknown): Array<{ message: string }> => {
    const LIMIT = 500;
    if (typeof targetVal === 'string' && targetVal.length > LIMIT) {
      return [{ message: `compatibility is ${targetVal.length} characters, exceeding the ${LIMIT}-character Agent Skills limit` }];
    }
    return [];
  };

  /** Custom inline function: `paths` scopes a skill's auto-loading; command files don't take it. */
  const pathsInCommandFn = (targetVal: unknown): Array<{ message: string }> =>
    (targetVal as Record<string, unknown>)['paths'] === undefined
      ? []
      : [{ message: '"paths" has no effect in a command file; move the command to skills/{name}/SKILL.md to use it' }];

  /** Custom inline function: Claude Code silently skips an agent whose name breaks these rules. */
  const agentNameFn = (targetVal: unknown): Array<{ message: string }> => {
    if (typeof targetVal !== 'string') return [];
    const problem = targetVal.includes(':') ? 'contains ":"'
      : targetVal.startsWith('-') ? 'starts with "-"'
      : targetVal.length > 256 ? 'is longer than 256 characters'
      : undefined;
    return problem ? [{ message: `agent name ${problem}, so Claude Code will not load this agent` }] : [];
  };

  /** Custom inline function: checks model is in the allowed models list. */
  const modelEnumFn = (targetVal: unknown): Array<{ message: string }> => {
    if (targetVal === undefined || targetVal === null) {
      return [];
    }
    const value = String(targetVal);
    // SR-002: `inherit` keeps the active session model — always valid.
    if (value === 'inherit') return [];
    // SR-003: full model identifiers are valid regardless of the short-name list.
    if (/^claude-/.test(value) || /^us\.anthropic\./.test(value)) return [];
    const models = cfg.models;
    if (!models.includes(value)) {
      return [{ message: `model "${targetVal}" is not in the allowed list: ${models.join(', ')} (or "inherit" / a full claude-* id)` }];
    }
    return [];
  };

  /** Custom inline function: checks each tool in allowed-tools is known. */
  const unknownToolFn = (targetVal: unknown): Array<{ message: string }> => {
    const tools = normalizeAllowedTools(targetVal);
    if (tools.length === 0) return [];
    const customTools = new Set(cfg.tools.custom);
    const results: Array<{ message: string }> = [];
    for (const tool of tools) {
      const baseName = extractBaseToolName(tool);
      if (baseName === '') {
        results.push({ message: `unknown tool "${tool}" in allowed-tools` });
        continue;
      }
      if (BUILTIN_TOOLS.has(baseName)) continue;
      if (baseName.startsWith('mcp__')) continue;
      if (customTools.has(baseName)) continue;
      results.push({ message: `unknown tool "${baseName}" in allowed-tools` });
    }
    return results;
  };

  /** Custom inline function: checks at least one allowed tool appears in body text. */
  const toolsNotInBodyFn = (targetVal: unknown): Array<{ message: string }> => {
    const target = targetVal as Record<string, unknown>;
    const tools = normalizeAllowedTools(target['allowed-tools']);
    if (tools.length === 0) return [];
    const bodyText = String(target['___body_text'] ?? '');
    const anyFound = tools.some((tool) => {
      const baseName = extractBaseToolName(tool);
      return baseName !== '' && bodyText.includes(baseName);
    });
    if (!anyFound) {
      return [{ message: 'none of the declared allowed-tools appear in the file body' }];
    }
    return [];
  };

  /** Custom inline function: checks file size is within limit. */
  const fileSizeLimitFn = (targetVal: unknown): Array<{ message: string }> => {
    if (typeof targetVal !== 'number') {
      return [];
    }
    const limit = cfg.limits.max_file_size;
    if (targetVal > limit) {
      return [{ message: `file size ${targetVal} bytes exceeds limit of ${limit} bytes` }];
    }
    return [];
  };

  /** Custom inline function: checks effort is one of [low, medium, high, xhigh, max] when present. */
  const effortInvalidFn = (targetVal: unknown): Array<{ message: string }> => {
    if (targetVal === undefined || targetVal === null) {
      return [];
    }
    const allowed = ['low', 'medium', 'high', 'xhigh', 'max'];
    if (!allowed.includes(String(targetVal))) {
      return [{ message: `effort "${targetVal}" is not valid; expected one of: ${allowed.join(', ')}` }];
    }
    return [];
  };

  /**
   * Custom inline function (SR-011): warn when description + when_to_use together exceed
   * the 1536-char listing budget Claude scans for auto-invocation. Operates on `$`.
   */
  const descriptionBudgetFn = (targetVal: unknown): Array<{ message: string }> => {
    const target = targetVal as Record<string, unknown>;
    const desc = typeof target['description'] === 'string' ? target['description'] : '';
    const when = typeof target['when_to_use'] === 'string' ? target['when_to_use'] : '';
    const total = desc.length + when.length;
    const LIMIT = 1536;
    if (total > LIMIT) {
      return [{ message: `description + when_to_use is ${total} characters, exceeding the ${LIMIT}-character listing budget` }];
    }
    return [];
  };

  /** Custom inline function: checks skill name matches kebab-case pattern. */
  const skillNameFormatFn = (targetVal: unknown): Array<{ message: string }> => {
    if (targetVal === undefined || targetVal === null || typeof targetVal !== 'string') {
      return [];
    }
    const pattern = /^[a-z][a-z0-9-]*$/;
    if (!pattern.test(targetVal)) {
      return [{ message: `skill name "${targetVal}" does not match kebab-case pattern ^[a-z][a-z0-9-]*$` }];
    }
    return [];
  };

  /** Custom inline function: Agent Skills spec caps skill names at 64 characters. */
  const skillNameLengthFn = (targetVal: unknown): Array<{ message: string }> => {
    const LIMIT = 64;
    if (typeof targetVal === 'string' && targetVal.length > LIMIT) {
      return [{ message: `skill name is ${targetVal.length} characters, exceeding the ${LIMIT}-character limit (agentskills.io/specification)` }];
    }
    return [];
  };

  return {
    // Level 0 rules
    'required-fields-command': {
      given: '$',
      severity: 0,
      message: '{{error}}',
      then: {
        function: schema,
        functionOptions: {
          schema: commandSchema,
          allErrors: true,
        },
      },
      extensions: level0Extensions,
    },

    'required-fields-agent': {
      given: '$',
      severity: 0,
      message: '{{error}}',
      then: {
        function: schema,
        functionOptions: {
          schema: agentSchema,
          allErrors: true,
        },
      },
      extensions: level0Extensions,
    },

    'required-fields-skill': {
      given: '$',
      severity: 0,
      message: '{{error}}',
      then: {
        function: schema,
        functionOptions: {
          schema: skillSchema,
          allErrors: true,
        },
      },
      extensions: level0Extensions,
    },

    'non-empty-body': {
      given: '$',
      severity: 0,
      message: 'File body must not be empty',
      then: {
        function: nonEmptyBodyFn,
      },
      extensions: level0Extensions,
    },

    'missing-description': {
      given: '$',
      severity: 1,
      message: '{{error}}',
      then: {
        function: missingDescriptionFn,
      },
      extensions: level0Extensions,
    },

    'agent-name': {
      given: '$.name',
      severity: 1,
      message: '{{error}}',
      then: {
        function: agentNameFn,
      },
      extensions: level0Extensions,
    },

    // Level 1 rules
    'compatibility-length': {
      given: '$.compatibility',
      severity: 1,
      message: '{{error}}',
      then: {
        function: compatibilityLengthFn,
      },
      extensions: level1Extensions,
    },

    'paths-in-command': {
      given: '$',
      severity: 1,
      message: '{{error}}',
      then: {
        function: pathsInCommandFn,
      },
      extensions: level1Extensions,
    },

    'skill-name-format': {
      given: '$.name',
      severity: 1,
      message: '{{error}}',
      then: {
        function: skillNameFormatFn,
      },
      extensions: level1Extensions,
    },

    'skill-name-length': {
      given: '$.name',
      severity: 1,
      message: '{{error}}',
      then: {
        function: skillNameLengthFn,
      },
      extensions: level1Extensions,
    },

    'model-enum': {
      given: '$.model',
      severity: 1,
      message: '{{error}}',
      then: {
        function: modelEnumFn,
      },
      extensions: level1Extensions,
    },

    'unknown-tool': {
      given: '$.allowed-tools',
      severity: 1,
      message: '{{error}}',
      then: {
        function: unknownToolFn,
      },
      extensions: level1Extensions,
    },

    'tools-not-in-body': {
      given: '$',
      severity: 1,
      message: '{{error}}',
      then: {
        function: toolsNotInBodyFn,
      },
      extensions: level1Extensions,
    },

    'file-size-limit': {
      given: '$.___file_size',
      severity: 1,
      message: '{{error}}',
      then: {
        function: fileSizeLimitFn,
      },
      extensions: level1Extensions,
    },

    'effort-invalid': {
      given: '$.effort',
      severity: 1,
      message: '{{error}}',
      then: {
        function: effortInvalidFn,
      },
      extensions: level1Extensions,
    },

    'description-budget': {
      given: '$',
      severity: 1,
      message: '{{error}}',
      then: {
        function: descriptionBudgetFn,
      },
      extensions: level1Extensions,
    },
  };
}

/**
 * Determine which rules to enable for a given file type.
 * - command: Level 0 schema + body + all Level 1 rules
 * - agent: Level 0 schema + body + model-enum + file-size-limit (not tool rules)
 * - skill: Level 0 schema + body + skill-name rules + file-size-limit
 * - legacy-agent, context, readme, unknown: Level 0 body only
 */
function getRulesForFileType(fileType: string): Set<string> {
  switch (fileType) {
    case 'command':
      return new Set([
        'required-fields-command', 'non-empty-body', 'paths-in-command', 'compatibility-length',
        'model-enum', 'unknown-tool', 'tools-not-in-body', 'file-size-limit', 'effort-invalid',
      ]);
    case 'agent':
      return new Set([
        'required-fields-agent', 'non-empty-body', 'agent-name', 'compatibility-length',
        'model-enum', 'file-size-limit', 'effort-invalid',
      ]);
    case 'skill':
      return new Set([
        'required-fields-skill', 'non-empty-body', 'missing-description',
        'skill-name-format', 'skill-name-length', 'model-enum', 'unknown-tool', 'tools-not-in-body', 'file-size-limit', 'effort-invalid',
        'description-budget', 'compatibility-length',
      ]);
    default:
      return new Set(['non-empty-body']);
  }
}

/**
 * Validate extracted frontmatter against Spectral rules (Level 0 + Level 1).
 *
 * For each ExtractResult:
 * - If it has pre-existing errors, converts them to ValidationResults (skips Spectral).
 * - Otherwise, resolves the effective quality level per file and runs appropriate rules.
 *
 * The `cliLevel` parameter sets a floor: effectiveLevel = max(resolvedLevel, cliLevel).
 * When no files declare `quality_level` and no directory overrides exist,
 * behavior is identical to the previous global-level approach.
 *
 * @param results - Extracted frontmatter results to validate.
 * @param cliLevel - CLI --level flag value (floor for effective level).
 * @param config - Optional config for model list, tool registry, limits, levels, and skills_root.
 */
export async function validateFrontmatter(
  results: ExtractResult[],
  cliLevel: number,
  config?: Pick<Config, 'models' | 'tools' | 'limits' | 'default_level' | 'levels' | 'skills_root'>,
  opts?: { format?: RepoFormat; portable?: boolean },
): Promise<ValidationResult[]> {
  const validationResults: ValidationResult[] = [];
  const allRules = buildRules(config);

  // Build profile config for resolveLevel — use defaults if not provided.
  const profileConfig = {
    default_level: config?.default_level ?? 0,
    levels: config?.levels ?? {},
    skills_root: config?.skills_root ?? '.',
  };

  for (const result of results) {
    // AC-6: Pre-existing errors pass through, skip Spectral.
    if (result.errors.length > 0) {
      for (const err of result.errors) {
        validationResults.push({
          filePath: err.filePath,
          rule: 'parse-error',
          severity: 'error',
          message: err.message,
        });
      }
      continue;
    }

    // `description:` with nothing after it parses as null: the same as leaving the key out.
    if (result.fileType === 'skill') {
      for (const [key, value] of Object.entries(result.data)) {
        if (value === null) delete result.data[key];
      }
    }

    // SR-015: coerce accepted boolean-field forms before schema validation.
    coerceBooleanFields(result.data);

    // Resolve per-file quality level.
    const resolvedLevel = resolveLevel(result.filePath, result.data, profileConfig);

    let effectiveLevel: number;
    if (resolvedLevel.kind === 'out-of-range') {
      // Out-of-range quality_level — warn and use default.
      const badValue = result.data['quality_level'];
      process.stderr.write(
        `warning: ${result.filePath}: quality_level ${badValue} is out of range (0-3), using default_level ${profileConfig.default_level}\n`,
      );
      effectiveLevel = Math.max(profileConfig.default_level, cliLevel);
    } else if (resolvedLevel.kind === 'default') {
      // No explicit file or directory override — cliLevel is the effective level.
      // This preserves backward compatibility: when no files declare quality_level,
      // the global --level flag behavior is unchanged.
      effectiveLevel = cliLevel;
    } else {
      // Explicit file or directory level — apply max(resolved.level, cliLevel).
      effectiveLevel = Math.max(resolvedLevel.level, cliLevel);
    }

    // Determine which rules apply to this file type.
    const enabledRuleNames = getRulesForFileType(result.fileType);

    // Build the filtered ruleset: only include rules matching file type + effective level.
    const spectralRules: Record<string, unknown> = {};
    for (const [name, rule] of Object.entries(allRules)) {
      if (!enabledRuleNames.has(name)) continue;
      if (rule.extensions['x-skill-lint-level'] > effectiveLevel) continue;
      spectralRules[name] = {
        given: rule.given,
        severity: rule.severity,
        message: rule.message,
        then: rule.then,
      };
    }

    const spectral = new Spectral();
    // Use type assertion — Spectral's RulesetDefinition type is complex but
    // this shape is valid at runtime (confirmed in spike).
    spectral.setRuleset({ rules: spectralRules } as never);

    const spectralResults = await spectral.run(result.data);

    for (const sr of spectralResults) {
      validationResults.push({
        filePath: result.filePath,
        rule: sr.code as string,
        severity: SEVERITY_MAP[sr.severity] ?? 'info',
        message: sr.message,
        effectiveLevel,
      });
    }

    // SR-010: name↔directory mismatch (warning). Level-1-gated to keep the default
    // level quiet (INV-3). Fires from the lint pass so authors running `lint` see it.
    // suite-monorepo enforces it at every level.
    if (effectiveLevel >= 1 || opts?.format === 'suite-monorepo') {
      const mismatch = checkNameDirMismatch(result, opts?.format);
      if (mismatch) validationResults.push({ ...mismatch, effectiveLevel });
    }

    validationResults.push(...checkLoadableName(result).map((r) => ({ ...r, effectiveLevel })));

    // SR-012: portable-mode findings run regardless of --level, only when enabled.
    if (opts?.portable) {
      for (const pf of [...checkPortableRequired(result), ...checkPortableFields(result), ...checkPortableName(result)]) {
        validationResults.push({ ...pf, effectiveLevel });
      }
    }
  }

  return validationResults;
}

/**
 * Get the full ruleset for inspection (e.g., testing).
 * Returns the raw rules object with extensions metadata.
 */
export function getRuleset(config?: Pick<Config, 'models' | 'tools' | 'limits'>): Record<string, LevelRule> {
  return buildRules(config);
}
