# Plan: claude-skill-lint 0.8.0

Written 2027-01-01 from the audit of 0.7.1 + `[Unreleased]` against Claude Code 2.1.358 and the
current docs (code.claude.com). Shipped as 0.8.0 on 2027-01-01; releases now use npm trusted publishing rather than the token
step described below. Replaces the original March 2026 plan, which is in
git history.

## Goal

Get the linter back to "no valid skill is reported as an error" (INV-1), make it read the
`skill-suites` layout correctly, refresh the lists that have gone stale, and ship the two months
of unreleased work.

Out of scope for 0.8.0: new agent-field validation beyond the fixes below, re-implementing
anything `claude plugin validate` owns, and any change to `/sk-review`.

## Work, in order

Each numbered item is one PR with tests and eval fixtures. Items 1 to 3 are the release
blockers; 4 to 7 can slip to 0.8.1 if they grow.

### 1. Remove false errors on valid files (INV-1)

| Case | Today | Change |
|------|-------|--------|
| `SKILL.md` without `name` | error `required-fields-skill` | Drop `name` from `required` in `schemas/skill.schema.json`. Claude Code defaults it to the directory name. |
| `SKILL.md` without `description` | error | Downgrade to a warning (new rule `missing-description`, level 0). Docs call it recommended, not required. |
| `model: fable` | error `model-enum` at level 1 | Add `fable` to the default `models` in `src/config.ts` and `src/validate-frontmatter.ts`, and to the README config sample. |
| Agent `tools: Read, Glob, Grep` | schema error (array only) | Accept string or array in `schemas/agent.schema.json`, same `oneOf` as skill `allowed-tools`. |

Also:

- `--portable` must still require `name` and `description`, since the Skills API and claude.ai
  upload do. Add `portable-missing-field` (warning) for that.
- `name-dir-mismatch` and `skill-name-*` rules must skip cleanly when `name` is absent.
- Downgrade `model-enum` to a warning, for the same reason `unknown-tool` is one: the list
  will go stale again.

Acceptance: new eval fixtures for all four cases pass at `--level 1` with zero errors; the
README "Frontmatter lint: honest assessment" section is updated to match.

### 2. Read marketplace-driven layouts (`skill-suites`)

Problem: multi-plugin detection only looks in `plugins/`. `skill-suites` lists plugins in
`marketplace.json` with `source: ./skills/dr`, so detection falls back to `legacy-commands`,
and forcing `multi-plugin` checks 0 files and exits 0.

- `src/detect-format.ts`: `hasMultiPlugin` reads `marketplace.json` and treats the repo as
  multi-plugin when any relative string `source` (other than `./`) has a
  `.claude-plugin/plugin.json`. Keep the `plugins/` scan as a fallback for unlisted plugins.
- Discovery, manifest validation and the unlisted-plugin check
  (`src/lint.ts`, `src/graph.ts`, `src/validate-manifest.ts`) take plugin roots from those
  sources (honoring `metadata.pluginRoot`) instead of a hardcoded `plugins/`.
- Object sources (`github`, `url`, `npm`, and so on) are remote: skip them, no finding.
- Multi-plugin with zero files found prints a warning naming the plugin roots it looked in.

Acceptance: `skill-suites` auto-detects as `multi-plugin` with no config and checks its four
suites; the existing `plugins/`-layout fixtures are unchanged.

### 3. Stop treating bundled resources as colliding skill files

Problem: in `skill-suites`, `_shared/*.md`, `skills/{name}/assets/*.md` and test fixtures
classify as `unknown`, which produces 8 `name-collision` errors, 3 `parse-error`s on template
files with `<<fill: …>>` frontmatter, and 52 `duplicate-content` warnings.

- `src/classify.ts`: generalize the `reference` type from `skills/{name}/references/` to any
  subdirectory of a skill (`assets/`, `scripts/`, `examples/`, and so on). Identity stays
  `skills/{skill}/{subdir}/{path}`, so same-named files in two skills cannot collide.
- Plugin-level shared directories (`{plugin}/_shared/`, `{plugin}/docs/`): scope identity to
  the owning plugin root, so `dr/_shared/DERIVATION.md` and `ev/_shared/DERIVATION.md` are
  distinct.
- `unknown` files never take part in `name-collision`. A file the linter cannot classify
  cannot be installed over another.
- Frontmatter parse failures in `reference` and `unknown` files are not reported. Only
  commands, agents and skills have frontmatter the runtime reads.
- `duplicate-content` is skipped between files owned by different plugins (vendored copies
  are the point of a self-contained plugin) and kept within one plugin.
- Runtime paths: add dot-directory paths relative to the working directory (`./.dr/index.md`)
  to the existing runtime-output guard in `src/validate-graph.ts`.

Acceptance: `skill-suites` gives zero errors on `lint` and `graph`. Every remaining warning is
reviewed by hand and is either a real finding or gets its own fix. `claude-skills` and the
anthropics/skills baseline show no new findings (cross-boundary eval).

### 4. Refresh stale lists and add the cheap current-spec checks

- `BUILTIN_TOOLS`: add `Workflow`, `SendToProject`, `ListAgents`, `SavePlugin`,
  `EndConversation`, `McpTaskCheck`. Verify the `Task{Create,Get,List,Update}` family against
  the current tools reference before deciding; `dr-lean` and `orch-run` declare them.
- `compatibility` over 500 characters: warning (`compatibility-length`), level 1.
- `paths` in a command file: warning (`paths-in-command`), since the docs disallow it there.
- Agent name: warning for a `:` or a leading `-`, or over 256 characters. Claude Code skips
  such agents silently.
- Re-verify the 64-character skill name limit against agentskills.io. If it still holds, cite
  the source in the rule message; if not, move the rule under `--portable`.
- Close the research gap from the audit: read the October and November 2026 changelog entries
  and add anything they surface to this item.

### 5. `--run-plugin-validate` bridge

- Pass through `--strict` when the linter itself runs with `--strict`.
- Surface the validator's `advice` entries as warnings; ignore `notes`.
- Add an opt-in `--plugin-validate-profile directory` that forwards `--profile directory`.
- Keep the tolerant parser: unknown top-level keys are ignored, and a test pins the 2.1.358
  output shape captured during the audit.

### 6. Dependencies and runtime

- `npm update` for in-range bumps (Spectral 1.24, yaml, ajv, tsx, minimatch, glob).
- Re-run `npm audit --omit=dev`. For what remains under Spectral, add `overrides` for
  `minimatch`, `lodash`, `js-yaml`, `fast-uri` and `brace-expansion` if tests stay green.
  Anything left is documented in the release notes, not forced.
- Node: `engines` to `>=22`, CI matrix to 22 and 24, publish on 22. This is the reason the
  release is a minor bump with a "Changed" note rather than a patch.
- No major bumps of yargs, chalk, glob or TypeScript in this release.

### 7. Docs and housekeeping

- README: docs link to `code.claude.com`, `node-version` in the CI sample, format table (the
  orphaned `suite-monorepo` row), the model list, and a short "how this relates to
  `claude plugin validate`" section: the official tool owns schema and now reads component
  frontmatter; this tool owns the reference graph, symlinked skills, and migration layouts.
- Delete `HANDOFF.md` and `SKILLS-ARCHITECTURE-UPDATE.md` (stale, in git history). Update
  `CLAUDE.md` to drop the line about them and commit it.
- Add a `--config <path>` flag. Small, and it would have made this audit's probes possible
  without copying a repo.

### 8. Release

1. Run the full suite, `node evals/run.mjs`, and the three real repos (`claude-skills`,
   `skill-suites`, anthropics/skills) and record the finding counts in the release notes.
2. Move `[Unreleased]` to `## [0.8.0] - <date>` in `CHANGELOG.md`, with the INV-1 fixes first
   and the Node floor under "Changed".
3. Bump `package.json`, merge, push tag `v0.8.0`. CI publishes and cuts the GitHub Release.
4. Add `.skill-lint.yaml` plus a CI step to `skill-suites` once the release is on npm.

## Decisions (2027-01-01)

1. `model-enum` is a warning, not an error.
2. Node floor is `>=22` in 0.8.0.
3. `missing-description` is a warning at level 0.

## Risks

- Item 3 changes file identities in the graph. Orphan detection could go quiet for files that
  were previously reported. The cross-boundary eval baselines are the guard; any drop in
  finding counts on `claude-skills` needs an explanation before merge.
- Item 2 changes auto-detection. A repo with a marketplace that points at non-`plugins/`
  sources and previously linted as `plugin` will now lint as `multi-plugin`. Call this out in
  the changelog.
