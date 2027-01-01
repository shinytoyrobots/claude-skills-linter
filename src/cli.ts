import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { runLint } from './lint.js';
import { runGraph } from './graph.js';
import { runInit } from './init.js';
import { ConfigError } from './config.js';
import { ChangedFilesError } from './changed-files.js';

const cli = yargs(hideBin(process.argv))
  .scriptName('claude-skill-lint')
  .usage('$0 <command> [options]')
  .command(
    'lint [paths..]',
    'Validate skill files for structural correctness',
    (yargs) =>
      yargs
        .positional('paths', {
          describe: 'File or directory paths to lint',
          type: 'string',
          array: true,
        })
        .option('level', {
          alias: 'l',
          describe: 'Quality level to enforce (0-3)',
          type: 'number',
          default: 0,
        })
        .option('changed-only', {
          describe: 'Only lint files changed since base ref',
          type: 'boolean',
          default: false,
        })
        .option('base', {
          describe: 'Git base ref for --changed-only',
          type: 'string',
          default: 'origin/main',
        })
        .option('format', {
          alias: 'f',
          describe: 'Output format',
          choices: ['terminal', 'json', 'github'] as const,
          default: 'terminal' as const,
        })
        .option('strict', {
          describe: 'Treat warnings as errors',
          type: 'boolean',
          default: false,
        })
        .option('ratchet', {
          describe: 'Enforce anti-regression (never go below current level)',
          type: 'boolean',
          default: false,
        })
        .option('portable', {
          describe: 'Flag Claude-Code-only frontmatter fields not portable to the Agent Skills spec (claude.ai / Skills API)',
          type: 'boolean',
          default: false,
        })
        .option('config', {
          describe: 'Config file to use instead of .skill-lint.yaml',
          type: 'string',
        })
        .option('fail-on-empty', {
          describe: 'Exit 1 when no files were checked',
          type: 'boolean',
          default: false,
        })
        .option('run-plugin-validate', {
          describe: 'Also run the official `claude plugin validate` (requires the Claude Code CLI) and merge its findings; plugin repos only',
          type: 'boolean',
          default: false,
        })
        .option('plugin-validate-profile', {
          describe: 'Run `claude plugin validate` with this profile (implies --run-plugin-validate)',
          choices: ['directory'] as const,
        }),
    async (argv) => {
      try {
        const exitCode = await runLint({
          paths: argv.paths as string[] | undefined,
          level: argv.level,
          changedOnly: argv.changedOnly,
          base: argv.base,
          format: argv.format,
          strict: argv.strict,
          ratchet: argv.ratchet,
          portable: argv.portable,
          runPluginValidate: argv.runPluginValidate,
          pluginValidateProfile: argv.pluginValidateProfile,
          failOnEmpty: argv.failOnEmpty,
          config: argv.config,
        });
        // Not process.exit(): it drops output still queued for a pipe.
        process.exitCode = exitCode;
      } catch (err) {
        if (err instanceof ConfigError || err instanceof ChangedFilesError) {
          process.stderr.write(`${err.message}\n`);
          process.exit(2);
        }
        throw err;
      }
    },
  )
  .command(
    'graph [paths..]',
    'Validate cross-file references and dependency graph',
    (yargs) =>
      yargs
        .positional('paths', {
          describe: 'File or directory paths to analyze',
          type: 'string',
          array: true,
        })
        .option('format', {
          alias: 'f',
          describe: 'Output format',
          choices: ['terminal', 'json', 'github'] as const,
          default: 'terminal' as const,
        })
        .option('strict', {
          describe: 'Treat warnings as errors',
          type: 'boolean',
          default: false,
        })
        .option('config', {
          describe: 'Config file to use instead of .skill-lint.yaml',
          type: 'string',
        })
        .option('fail-on-empty', {
          describe: 'Exit 1 when no files were checked',
          type: 'boolean',
          default: false,
        }),
    async (argv) => {
      try {
        const exitCode = await runGraph({
          paths: argv.paths as string[] | undefined,
          format: argv.format,
          strict: argv.strict,
          failOnEmpty: argv.failOnEmpty,
          config: argv.config,
        });
        // Not process.exit(): it drops output still queued for a pipe.
        process.exitCode = exitCode;
      } catch (err) {
        if (err instanceof ConfigError) {
          process.stderr.write(`${err.message}\n`);
          process.exit(2);
        }
        throw err;
      }
    },
  )
  .command(
    'promote <path>',
    'Promote a skill file to the next quality level',
    (yargs) =>
      yargs.positional('path', {
        describe: 'Path to the skill file to promote',
        type: 'string',
        demandOption: true,
      }),
    () => {
      // Stub handler — exits 0
      process.exit(0);
    },
  )
  .command(
    'init',
    'Create a .skill-lint.yaml configuration file',
    (yargs) =>
      yargs.option('force', {
        describe: 'Overwrite existing .skill-lint.yaml',
        type: 'boolean',
        default: false,
      }),
    (argv) => {
      const exitCode = runInit(process.cwd(), { force: argv.force });
      process.exit(exitCode);
    },
  )
  .demandCommand(1, 'You must specify a command')
  .strict()
  .help()
  .alias('h', 'help')
  .alias('v', 'version');

await cli.parseAsync();
