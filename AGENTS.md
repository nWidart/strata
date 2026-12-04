# Agent rules

Rules for coding agents working in this repo. The README covers setup, architecture and tests;
PLAN.md covers scope, milestones and the roadmap. Read both first.

## Worktrees

- Do every change in its own git worktree on its own branch. Never edit, commit or switch
  branches in the main checkout; other agents and the user work there.
- Create the worktree next to the repo, named after the branch, from an up-to-date `main`:

  ```sh
  git fetch origin
  git worktree add -b <branch> ../strata-<branch> origin/main
  ```

- Branch names are short and kebab-case, describing the change (`lossless-core`, `model-tree`).
- A new worktree has no `node_modules`, no `target` and no generated `web/src/wasm`. Run
  `npm install` in `web/` (and `desktop/` for desktop work) before building or testing. The first
  cargo build is cold; that is expected.
- Pick a free `PORT` for browser tests in a worktree (`PORT=5321 npm run test:e2e`). Locally
  Playwright reuses any server already on the port, so the default 5320 can silently test another
  checkout's code.
- While iterating, run single specs headless (`npx playwright test e2e/edit.spec.ts:42`), not the
  whole suite. Run the full suite once before committing.
- Stay inside your worktree. Do not touch other worktrees or branches you did not create.
- After the branch merges, remove the worktree and the branch:
  `git worktree remove ../strata-<branch> && git branch -d <branch>`.

## Changes

- Keep a branch to one change. Unrelated fixes go in their own branch.
- The `.archimate` file is the source of truth. Edits must produce minimal changes through
  `strata-core`; never rewrite or reformat the whole file. Bytes we did not touch are saved
  verbatim, unknown elements and attributes survive, and line endings are never converted. An
  unmodified model saves byte-identical.
- The ArchiMate metamodel and relationship rules live only in `strata-core` (from Archi's
  `archimate.ecore` and `relationships.xml`). The web app gets them from `metamodel()`; never copy
  the rules into TypeScript.
- The JSON contract between core and web is `web/src/model.ts`. Change it together with the
  Rust side in `crates/strata-wasm` and `crates/strata-core`, in the same branch.
- Never edit generated files: `web/src/wasm/` (from `scripts/build-wasm.sh`).
- `desktop/src-tauri` is a separate Cargo workspace. Run cargo commands there for desktop code.
- Pin exact versions when adding npm dependencies, as `package.json` does. Add a dependency only
  when the platform or an existing one cannot do the job.
- Notation changes (glyphs in `web/src/archimateIcons.tsx`, shapes, line styles, layer colours)
  are checked on the notation sheet in both themes; refresh `docs/notation-*.png` with
  `STRATA_SCREENSHOTS=1 npm run test:e2e`.
- Add or update tests with each behavior change: Rust unit tests for core logic, fixtures in
  `fixtures/` for document cases, Playwright tests in `web/e2e/` for user-facing behavior.

## Before committing

Run `/simplify` on your changes and apply its fixes before the checks below.

Run the checks CI runs, for the parts you touched:

```sh
cargo fmt --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test
cd web && npm run typecheck && npm run test:e2e
cd desktop/src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

Report any check you could not run.

## Commits and pull requests

- Commit messages: `Area: what changed`, one sentence, sentence case, no trailing period
  (`Core: keep attribute order when setting bounds`). Areas in use: `Core`, `Web`, `Desktop`,
  `CLI`, `CI`, `Tests`, `Design`, `README`.
- Commit or push only when asked. Never push to `main`; open a pull request from the branch.
- Never create or push `v*` tags. A tag publishes a release to every channel.
- Add user-facing changes to `CHANGELOG.md` only when preparing a release.
