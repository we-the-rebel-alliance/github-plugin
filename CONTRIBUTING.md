# Contributing

This repository is an OpenCode plugin on [plugin-contract](https://github.com/we-the-rebel-alliance/plugin-contract) v0.
The contract is [docs/reference/contract.md](https://github.com/we-the-rebel-alliance/plugin-contract/blob/master/docs/reference/contract.md),
the bar for every plugin repository is
[docs/reference/plugin-standard.md](https://github.com/we-the-rebel-alliance/plugin-contract/blob/master/docs/reference/plugin-standard.md),
and [AGENTS.md](AGENTS.md) is the working guide.

## Set up and check

You need Node 24.

```sh
npm ci --ignore-scripts
npm run check
```

`npm run check` runs the whole gate:

| Step | What it proves |
|---|---|
| `npm run lint` | `@biomejs/biome` finds no lint error |
| `npm run typecheck` | the sources and tests typecheck under strict settings |
| `npm run bundle` | `dist/index.js` is built from `src/index.ts` with esbuild; commit the result |
| `npm test` | the options, accounts, permissions, grants, skills, manifest, provider, handlers, repository-style, lockfile and fixture tests pass |
| `npm run pack` | the tarball carries the built entry, the manifest, the skills, the icons, `README.md` and `LICENSE`, and nothing else |
| `node scripts/check-brand.mjs --self-test && node scripts/check-brand.mjs` | the brand guard passes its own planted-name and stale-allowlist cases, then reads every path and comment-stripped file |
| `plugin-kit check` | conformance T0 and T1, the doc file set, the forbidden patterns and no bundled kit |
| `plugin-kit docs --check` | every generated doc section matches the manifest |

CI runs lint, typecheck, the bundle check, `npm test`, `plugin-kit check` and `plugin-kit docs --check` in the reusable
plugin CI's `plugin / check` job, and builds the docs site in `plugin / docs`. The repository's own `docs` job repeats the
strict build and checks the fonts, `brand-check` runs the brand guard, and `pack` checks the tarball. The required `ci`
check needs `plugin`, `pack`, `docs` and `brand-check`. `dist/` is generated
and committed; CI bundles it again and fails when the committed copy is stale.

## The docs site

The site is MkDocs on Material, in `mkdocs.yml` and `docs/`. The virtual environment lives in `.cache`, outside the tree
`plugin-kit check` scans, and Git ignores it.

```sh
python3 -m venv .cache/docs-venv
.cache/docs-venv/bin/pip install -r docs/requirements.txt
.cache/docs-venv/bin/mkdocs build --strict
```

Every page outside `docs/fonts/` is in the `nav`, and `test/unit/repository-style.test.ts` holds it there: `mkdocs build
--strict` fails on a `nav` entry that names a page the documentation does not hold, and on a relative link that does not
resolve. The generated sections come from the manifest, so run `npx plugin-kit docs` after a manifest change and commit
the result. `test/unit/repository-style.test.ts` also holds the README's sections, the workflows, every relative link
and the repository style's legacy words.

## The contract pin

`package.json` pins the contract to a release tag over `git+https://`, and the lockfile records that tag's commit.
[`docs/reference/contract.md`](docs/reference/contract.md) holds the current tag and commit, so read them there rather
than here. Move the pin to the contract's next release tag; never follow a branch. Never copy a contract module into
this repository.

The committed `package-lock.json` records the contract's repository over `git+https`, so a fresh `npm ci` needs no SSH
key; keep it that way.

## Pull requests

One change per pull request, based on `master`, with a conventional commit (`feat:`, `fix:`, `docs:`, `chore:`). The
pull request says what changed and why, the contract section it implements, and the exact `npm run check` result.

A new method, source or action starts in `package.json` `capabilities`, then its handler in `src/handlers/` (an
action's plan and commit in `src/actions.ts`), then its tests, then `npx plugin-kit docs`, then `npx plugin-kit check`. A
grant or key change goes through `src/grant.ts` and `test/unit/grant.test.ts`. Every capability has tests, including its
negative cases.

## Fixtures

`fixtures/conformance.json` is the plugin's evidence to the conformance kit. The fake GitHub under `test/support/`
answers two invented accounts, and `test/conformance/fixture.test.ts` replays every recorded answer through the handlers
so the fixture cannot drift. Rebuild it with `npm run fixtures`, then run `npx plugin-kit record` to redact it.

Recording from a real account uses the kit:

```sh
npx plugin-kit record --account work
npx plugin-kit record --account personal
```

`plugin-kit record` redacts credentials, emails, phone numbers and home directories before it writes.

## Releases

Releases are tags, not npm packages. A release is prepared in one pull request,
`chore(release): prepare vX.Y.Z`: the version in `package.json` and `package-lock.json`, the `CHANGELOG.md` section, and
`npx plugin-kit docs` if the manifest changed. The owner pushes the tag after `master`'s CI passed; the release workflow
checks that the tag is on `master` and names the version, packs the committed `dist/`, and creates the GitHub release
with the tarball, the conformance report and `SHA256SUMS`.
