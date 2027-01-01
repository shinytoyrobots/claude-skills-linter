# claude-skills-linter (npm: claude-skill-lint)

CLI that validates Claude Code skill files: frontmatter, cross-file reference graph, plugin formats. Public, MIT.

- npm. `npm run build` (tsc), `npm test` (tsx --test), evals `node evals/run.mjs`.
- Release: push a `v*` tag → `release.yml` stages on npm (trusted publishing, no token) and drafts a GitHub Release. Approve on npmjs.com, then publish the draft. Tag must match a `## [version]` heading in `CHANGELOG.md`. Update CHANGELOG before tagging.
- `dist/` is untracked; `prepare` builds it on git installs.
- `PLAN.md` is the 0.8.0 plan; CHANGELOG is the truth for what shipped.

Start here: `README.md`, `CHANGELOG.md`, `spec/spec.md`.
