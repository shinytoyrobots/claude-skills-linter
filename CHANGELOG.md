# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.8.0] - 2027-01-01

The linter no longer errors on files Claude Code accepts without a name, description or frontmatter, and it reads marketplaces whose plugins live outside `plugins/`. Node 22 or later is now required.

Finding counts on three real repos (`lint`, `lint --level 1`, `graph`): a suite repo of 280 files gives 0, 12 warnings, 2 warnings; a four-plugin marketplace of 72 files gives 0, 0, 0; anthropics/skills (719bc4d) gives 1 error, 1 error and 5 warnings, and 171 errors and 32 warnings. The last set is mostly reference cycles among the `claude-api` skill's own documents, which 0.7.1 also reported.

### Fixed

- A `SKILL.md` without `name` is no longer an error; Claude Code uses the directory name.
- A `SKILL.md` without `description` is a `missing-description` warning instead of an error.
- Agent `tools` may be a comma-delimited string.
- Marketplaces whose plugins live outside `plugins/` are now detected as `multi-plugin`, following `source` and `metadata.pluginRoot`. A repo that previously linted as `plugin` or `legacy-commands` for this reason will now lint as `multi-plugin`.
- Marketplace entries with an object `source` (github, url, npm) are no longer `marketplace-manifest-error`.
- A multi-plugin repo with nothing to check now says which directories it looked in.
- A `SKILL.md` with no frontmatter is no longer a `parse-error`; it gets `missing-description`.
- Files in any subdirectory of a skill (`assets/`, `scripts/`, …) are bundled `reference` files, so same-named files in two skills are not a `name-collision`. Unclassified files never collide either.
- YAML errors are reported only for commands, agents and skills. Template files with placeholder frontmatter no longer fail.
- `duplicate-content` no longer flags copies held by different plugins or bundled by different skills.
- Paths into a working-directory dot folder (`./.dr/index.md`) are runtime state, not broken references.
- `fable` is an accepted model, and `model-enum` is now a warning.
- Piped `--format json` output is no longer cut off at 64 KB on large repos.
- The same skill, command or agent name in two different plugins is no longer a `name-collision`; Claude Code namespaces them.
- A marketplace entry with `strict: false` needs no `plugin.json`.
- A frontmatter key with no value (`description:`) is treated as absent, not as a type error.
- Manifest errors are reported even when there are no files to check.
- `--changed-only` now includes renamed files (`--diff-filter=ACMR`). A moved file with a small edit was skipped, so a rename-only change linted nothing.
- `npm install` from a git ref now builds `dist/` through a `prepare` script. `dist/` stopped being committed after 0.3.0, which left git-pinned installs without a working binary.

### Added

- **`suite-monorepo` format** — explicit-only (`format: suite-monorepo`), for a repo moving `{suite}/commands/{name}.md` to `{suite}/skills/{name}/SKILL.md` a skill at a time. Accepts both layouts and both install-path forms, resolves `references/` against the owning skill, counts `SKILL.md` as a referrer, and makes `name-dir-mismatch` an error at every level. See the README.
- **`compatibility-length`** (Level 1), **`paths-in-command`** (Level 1), **`agent-name`** and **`unloadable-name`** warnings for things Claude Code ignores or refuses to load without saying so.
- Current built-in tools are recognized, including `TaskCreate`/`TaskGet`/`TaskList`/`TaskUpdate`, which were wrongly dropped as retired.
- **`--plugin-validate-profile directory`** runs the official validator with the plugin directory's submission checks, per plugin in a marketplace repo. `--strict` is now forwarded to the validator, and its `advice` entries are reported.
- **`--config <path>`** on `lint` and `graph`.
- **`portable-missing-field`** warning (`--portable`) for a skill without `name` or `description`.
- **`reference` file type** with the identity `skills/{skill}/references/{path}`.
- **`--fail-on-empty`** on `lint` and `graph` — exit 1 when no files were checked, so a gate can't pass by scanning nothing.

### Changed

- Releases use npm trusted publishing with provenance, staged from CI and approved by the maintainer. No npm token is involved.
- **Node.js 22 or later is required.** Node 20 is end-of-life.
- Dependencies updated within their major versions, clearing the high-severity advisories. Two moderate ones remain in `glob` and `minimatch`, fixed only in new major versions; both concern crafted glob patterns, which here come from your own config.
- Files in `skills/{name}/references/` are no longer classified `unknown` in any format, so same-named files in two skills stop failing `graph` with `name-collision`. Plugin and project-skills repos get this fix too.

## [0.7.1] - 2026-10-07

No linter changes. The bundled companion audit skill is updated and renamed; the npm package is unchanged apart from the version and README.

### Changed

- **`/te-review` is now `/sk-review`**, synced to the latest upstream version and repackaged as a standard Agent Skill directory (`skills/sk-review/SKILL.md` with `references/`). Adds Opus 5.5 instruction checks, effort routing alongside model routing, vague-negative detection, and skill discovery across `.claude/skills/` as well as `.claude/commands/`. Suite-mode, Opus 5.5, and report-template detail now load on demand from reference files. Reinstall from the new path; the old `skills/te-review.md` URL no longer exists.

## [0.7.0] - 2026-10-01

Plays nicely with Anthropic's own tooling instead of competing with it. Plugin *schema* validation (reserved plugin names, MCP server paths, insecure URLs, dependency sources) belongs to `claude plugin validate`, so 0.7.0 lets the linter run it and fold the results into one report, and adds the skill-name checks that validator doesn't make. Checked against anthropics/skills (3b3fad9): identical findings to 0.6.0 at `--level 1`.

### Added

- **`--run-plugin-validate`** — opt-in; runs the official `claude plugin validate --json` on plugin repos and merges its manifest and content findings into the report (`claude-plugin-validate`). A missing or unparseable CLI is an error (`claude-plugin-validate-unavailable`), not a silent skip. The plugin schema stays owned by Anthropic's validator rather than being copied here.
- **`skill-name-length`** warning (Level 1) — skill names over the 64-character Agent Skills limit.
- **`non-portable-name`** warning (`--portable` only) — skill names containing `anthropic` or `claude`, which the Skills API and claude.ai upload reject. Portable-only because Claude Code loads them (Anthropic's own `claude-api` skill).

### Fixed

- Stale `effort-invalid` doc comment omitted `xhigh`.

## [0.6.0] - 2026-08-22

Skills architecture currency update — re-anchors the linter to the 2026 Agent Skills spec. Verified against three real repos (anthropics/skills, a 958-file legacy suite, a multi-plugin production repo, ~1,150 skill files total) with zero new false-positive errors.

### Added

- **Progressive-disclosure reference tracking** — `graph` now resolves references to bundled resources from `SKILL.md` bodies: markdown links (`[text](path)`), bare relative paths, non-`.md` files (`scripts/*.sh`, `references/*.txt`, assets), `${CLAUDE_SKILL_DIR}` / `${CLAUDE_PROJECT_DIR}` variables, and script paths inside `allowed-tools: Bash(...)` grants. Fenced code blocks are stripped first; runtime-output files and glob patterns are not existence-checked (false-positive guards).
- **`--portable` mode** — flags Claude-Code-only frontmatter fields that are not portable to the Agent Skills spec (claude.ai upload / Skills API), which accepts only `name`, `description`, `license`, `compatibility`, `metadata`, `allowed-tools`.
- **`name-dir-mismatch`** warning — when a skill's frontmatter `name` differs from its directory, naming which identifier governs invocation in the detected format (surfaces on both `lint` and `graph`).
- **`description-budget`** warning — when `description` + `when_to_use` exceeds the 1536-character listing budget.
- **Single-plugin format detection** — a repo with `.claude-plugin/plugin.json` and a root-level `SKILL.md` (or `skills/`) is detected as a plugin even without `marketplace.json`, and the root `SKILL.md` is discovered and validated.
- **`claude-plugin-contents`** error — a `.claude-plugin/` directory must contain only `plugin.json` and/or `marketplace.json`; a stray file or subdirectory (skills/, commands/) there silently breaks plugin loading.
- Schema: recognizes current frontmatter fields `when_to_use`, `arguments`, `disallowed-tools`, `background`, `paths`, `shell`, `license`, `model`.

### Fixed

- **False positives on valid 2026 skills** (the priority): `effort: xhigh` now accepted; `model: inherit` and full model IDs (`claude-*`, `us.anthropic.*`) accepted; refreshed the built-in tool registry (dropped retired `TaskCreate`/`TaskGet`/`TaskList`/`TaskUpdate`, added `SendMessage`, `Monitor`, `SlashCommand`, `ScheduleWakeup`, and others).
- Boolean frontmatter fields (`disable-model-invocation`, `user-invocable`, `background`) accept the extended forms `yes`/`no`/`on`/`off`/`1`/`0` (v2.1.218+).
- `allowed-tools` string parsing no longer splits inside a `Bash(...)` pattern that contains spaces (e.g. `Bash(git status:*)`).
- File discovery is now sorted, making `duplicate-content`, `name-collision`, and `reference-cycle` reporting deterministic.

### Removed

- The spurious `invocable` frontmatter field (not part of the spec; `user-invocable` and `disable-model-invocation` are the real fields).

## [0.5.1] - 2026-04-12

### Changed

- CI now auto-creates GitHub Releases with changelog notes after npm publish
- Added Releases link to README for npm page visitors

## [0.5.0] - 2026-04-12

Skill-root-relative reference resolution, CI documentation, and programmatic API.

### Added

- **Skill-root-relative resolution** — bare references like `shared/prompt-caching.md` from nested subdirectories now resolve relative to the nearest `SKILL.md` parent directory. Eliminates false-positive broken-reference errors in repos where files cross-reference siblings by skill-root-relative paths (the pattern used by Anthropic's official skills repo).
- **Programmatic API** — all core functions exported via package entry point (`import { runLint, validateFrontmatter } from 'claude-skill-lint'`)
- **CI workflow** — GitHub Actions with tests on Node 20/22 and automated npm publish on version tags
- **CHANGELOG** — version history for npm consumers

### Fixed

- SKILL.md files with YAML parse errors no longer prevent skill root discovery — they still mark the directory boundary for reference resolution
- README te-review install instruction now points to GitHub raw URL (not the npm package, which doesn't include it)

### Changed

- `dist/` no longer tracked in git — built in CI and at publish time
- README CI section now documents exit codes, `--strict` behavior, and when warnings fail the build

## [0.3.0] - 2026-04-12

First npm release. Full structural linting and graph validation for Claude Code skills.

### Added

- **Programmatic API** — all core functions exported from the package entry point for integration into custom tooling
- **Four repository formats** — auto-detection and validation for `legacy-commands`, `plugin`, `multi-plugin`, and `project-skills`
- **Graph validation** — broken references, orphaned files, name collisions, dependency cycles
- **Frontmatter validation** — JSON Schema-based structural checks at progressive quality levels (0-3)
- **Manifest validation** — `marketplace.json` and `plugin.json` structure and consistency checks for plugin formats
- **Progressive quality levels** — per-file `quality_level` frontmatter field with directory-level defaults
- **Anti-regression ratchet** — `--ratchet` flag prevents quality_level from decreasing vs a base branch
- **Three output formats** — `terminal` (human-readable), `json` (machine-parseable), `github` (PR annotations)
- **Git-aware filtering** — `--changed-only` to lint only files changed since a base ref
- **Modern frontmatter fields** — `context`, `agent`, `effort`, `hooks`, `compatibility`, `metadata`
- **`allowed-tools` pattern syntax** — glob patterns like `mcp__*` and `Bash(python*)` validated correctly
- **`init` subcommand** — auto-detect format and generate `.skill-lint.yaml` config
- **Monorepo support** — discovers nested `.claude/skills/` directories and hybrid layouts
- **Relative path resolution** — `../../context/foo.md`, `./reference/guide.md`, and bare `agents/scanner.md` references all resolve correctly
- **Suite-monorepo detection** — recognizes repos with skill suites nested under named directories
- **Security** — `execFileSync` instead of `execSync` to prevent shell injection in git operations

### Changed

- Package renamed from `skill-lint` to `claude-skill-lint` (old binary name still works with deprecation notice)
- `dist/` no longer tracked in git — built in CI and at publish time via `prepublishOnly`

## [0.2.1] - 2026-03-28

### Fixed

- Bare relative path references (`agents/scanner.md`) now resolve correctly in graph validation
- Sub-files in plugin skill directories are discovered during extraction
- Anthropic official skills repo regression tests added

## [0.2.0] - 2026-03-25

### Added

- Anti-regression ratchet for `quality_level`
- Progressive per-file quality level enforcement
- `init` subcommand for config generation
- Level 1 rules applied to skill file type
- `quality_level` field added to all schemas

### Fixed

- SKILL.md canonical names use parent directory name instead of "SKILL"

## [0.1.0] - 2026-03-18

### Added

- Initial release
- Level 0 frontmatter validation (valid YAML, required fields, non-empty body)
- Graph validation (broken references, orphaned files, dependency cycles)
- GitHub Actions output format
- `.skill-lint.yaml` configuration with ignore patterns
- CLI with `lint` and `graph` commands
