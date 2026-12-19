# CI

Every check runs on the organisation's `boxd-public` runner, because the repository is public. The code gate is the
organisation's reusable plugin CI, called from `.github/workflows/ci.yml`, and the `ci` job is the one required check on
`master`.

## The jobs

| Job | What it does |
|---|---|
| `plugin` | Calls the reusable plugin CI: `plugin / check`, `plugin / docs`, `plugin / actionlint` and `plugin / install`. |
| `pack` | Installs Node 24 and checks the packed tarball the manifest names. |
| `docs` | Builds the site with `mkdocs build --strict`, then proves the built site carries its own OpenMono and Inter faces and names no font host. |
| `brand-check` | Runs `scripts/check-brand.mjs --self-test` and the same guard over the tree, so a planted name or a stale allowlist entry fails. |
| `repo-check` | Calls the reusable repository check: the managed README header, the `AGENTS.md` baseline, CODEOWNERS, the workflow pins and the house style. |
| `ci` | Needs `plugin`, `pack`, `docs`, `brand-check` and `repo-check`, runs with `if: always()`, and fails unless every one succeeded. |

A called workflow's checks report as `<caller> / <callee>`, so the calling job is `plugin`; the required check is the
top-level `ci` aggregate. A skipped job never passes it: `ci` always runs and compares each needed job's result, so a
failed or skipped job fails `ci` too.

The reusable `plugin / check` job:

- checks out the repository and installs Node 24;
- runs `npm ci --ignore-scripts`, with the contract resolving over HTTPS and no SSH key;
- runs `npm run lint`, `npm run typecheck`, a bundle that must leave `dist/` unchanged, `npm test`,
  `npx --no-install plugin-kit check` and `npx --no-install plugin-kit docs --check`.

`plugin / docs` builds the site with `mkdocs build --strict` and the pinned `docs/requirements.txt`. `plugin / actionlint`
lints every workflow against the runner labels in `.github/actionlint.yaml`, and `plugin / install` installs the pushed
commit in OpenCode 2.6.4. The `pack` job runs `npm run pack`, the one step the reusable does not run. The `docs` job
repeats the strict build and checks the faces, and `brand-check` runs the repository's own self-tested brand guard.

`npm run check` runs the same steps in the same order locally, and adds the pack check and the brand guard. A pull request from a fork waits
for approval before the jobs run.

## The site

`.github/workflows/docs.yml` builds the site with `mkdocs build --strict` and publishes it to GitHub Pages with
`actions/configure-pages`, `actions/upload-pages-artifact` and `actions/deploy-pages`, each pinned by commit. Its deploy
job runs only on a push to `master`, so a manual run from another branch builds the site without publishing it. The
build also proves the site carries its own OpenMono and Inter faces and names no font host. Pages must be on for the
repository, which is a repository setting.

## Release

`.github/workflows/release.yml` calls the reusable plugin release workflow on a `v*` tag. It checks that the tag is on
`master` and names the version in `package.json`, packs the release files and creates the non-draft GitHub release.
[Release](release.md) has the steps.
