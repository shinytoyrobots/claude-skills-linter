/**
 * Opt-in bridge to the official `claude plugin validate` command.
 * The official validator owns the plugin/marketplace schema (name reservation,
 * MCP paths, URLs, dependency sources); we fold its report into ours rather
 * than copying its rules.
 */

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import type { ValidationResult } from './types.js';

const RULE = 'claude-plugin-validate';
const UNAVAILABLE_RULE = 'claude-plugin-validate-unavailable';

type Issue = { path?: string; message?: string };
type Report = { file?: string; errors?: Issue[]; warnings?: Issue[] };
type DirectoryReport = {
  findings?: Array<{ severity?: string; file?: string; message?: string }>;
  failure?: string | null;
  notes?: string[];
};
/** Only the keys we read; anything else the CLI adds is ignored. */
type ValidatorOutput = {
  manifest?: Report | null;
  contents?: Report[];
  advice?: Array<Issue | string>;
  directory?: DirectoryReport | null;
};

export interface PluginValidateOptions {
  /** Forward `--strict`. */
  strict?: boolean;
  /** Forward `--profile directory`: the checks the plugin directory runs on a submission. */
  profile?: 'directory';
}

function fromReport(report: Report, fallbackFile: string): ValidationResult[] {
  const filePath = report.file ?? fallbackFile;
  const toResult = (severity: 'error' | 'warning') => (issue: Issue): ValidationResult => ({
    filePath,
    rule: RULE,
    severity,
    message: issue.path ? `${issue.path}: ${issue.message ?? ''}` : (issue.message ?? ''),
  });
  return [
    ...(report.errors ?? []).map(toResult('error')),
    ...(report.warnings ?? []).map(toResult('warning')),
  ];
}

function fromDirectory(report: DirectoryReport, rootDir: string): ValidationResult[] {
  const results: ValidationResult[] = (report.findings ?? []).map((f) => ({
    filePath: f.file ? join(rootDir, f.file) : rootDir,
    rule: RULE,
    severity: f.severity === 'error' ? 'error' : 'warning',
    message: f.message ?? '',
  }));
  // A refusal with no blocking finding means the checks couldn't run at all.
  if (report.failure && !results.some((r) => r.severity === 'error')) {
    results.push({
      filePath: rootDir,
      rule: RULE,
      severity: 'error',
      message: [report.failure, ...(report.notes ?? [])].join(' '),
    });
  }
  return results;
}

/**
 * Run `claude plugin validate <rootDir> --json` and map its findings.
 * A missing CLI, a timeout, or unparseable output is reported as an error:
 * the flag was requested explicitly, so a silent pass would hide a CI gap.
 */
export function runPluginValidate(
  rootDir: string,
  command = 'claude',
  options: PluginValidateOptions = {},
): ValidationResult[] {
  const args = ['plugin', 'validate', rootDir, '--json'];
  if (options.strict) args.push('--strict');
  if (options.profile) args.push('--profile', options.profile);
  const proc = spawnSync(command, args, { encoding: 'utf-8', timeout: 60_000 });

  if (proc.error) {
    const code = (proc.error as NodeJS.ErrnoException).code;
    const why = code === 'ENOENT' ? `"${command}" not found on PATH` : proc.error.message;
    return [{
      filePath: rootDir,
      rule: UNAVAILABLE_RULE,
      severity: 'error',
      message: `--run-plugin-validate requested but the Claude Code CLI could not run: ${why}`,
    }];
  }

  let output: ValidatorOutput;
  try {
    output = JSON.parse(proc.stdout) as ValidatorOutput;
  } catch {
    return [{
      filePath: rootDir,
      rule: UNAVAILABLE_RULE,
      severity: 'error',
      message: `claude plugin validate did not return JSON (exit ${proc.status}): ${(proc.stderr || proc.stdout).trim().slice(0, 200)}`,
    }];
  }

  const advice: ValidationResult[] = (output.advice ?? []).map((a) => {
    const issue = typeof a === 'string' ? { message: a } : a;
    return {
      filePath: rootDir,
      rule: RULE,
      severity: 'warning',
      message: issue.path ? `${issue.path}: ${issue.message ?? ''}` : (issue.message ?? ''),
    };
  });

  return [
    ...(output.manifest ? fromReport(output.manifest, rootDir) : []),
    ...(output.contents ?? []).flatMap((c) => fromReport(c, rootDir)),
    ...advice,
    ...(output.directory ? fromDirectory(output.directory, rootDir) : []),
  ];
}
