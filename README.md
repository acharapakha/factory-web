<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/mark-dark.svg">
  <img src="assets/mark-light.svg" width="64" alt="Factory mark: three blocks that form an F">
</picture>

# Factory board

The board of a [factory](https://github.com/acharapakha/factory) in the browser: what waits for a decision, what is under way, what has ended, and the exact change of each approval. The owner decides there, too: approve, reject or send back a change, start, resume or cancel a ticket, and tell its agent something. The factory itself, called the engine here, lives in its own repository and works without the board.

- `src/main.ts`, `server.ts`, `sessions.ts`, `reads.ts`, `actions.ts`: a small server of its own. It alone holds the factory's login, asks the engine over HTTP and opens the page only with a one-time code.
- `src/page/next/` contains the React page, its styles and its local font. The controller, reads and rules it uses live in `src/page/`. The page asks only this server.
- `scripts/build.ts`: makes the board that is installed.

`CHARTER.md` says what the board promises and where its limits are.

## Install and use

You install the board through the engine, in a checkout of it:

```bash
pnpm factory:board install
```

It starts with the factory, at `http://factory.localhost:8093`. Overview opens at `/`. The board (`#board`) and inbox (`#inbox`) keep their filters in the address. Choose All projects in Overview, Inbox or Agents to see work across the factory. Another project opens inside the page, which shows what it last read of that project at once while it asks anew.

Settings (`#settings`) lists projects in the factory’s order. Each row opens the project’s settings and shows its own open tickets, waiting count and start policy. Retry asks just that project again. System settings holds the browser theme and board version. Old `#system` and `#/projects` links still open Settings.

When the factory has a newer version of itself, every page shows one notice about it, with the buttons Update now and Update once idle. The factory decides and keeps the choice. The board only shows and sends it, in `src/page/next/shell/Update.tsx`. The version that runs is named once an update is over. While the factory doesn’t answer, every page keeps what it read last, paler and with its time. After three minutes (`src/page/silence.ts`) the page says that the factory doesn’t answer.

Click a project row or focus its link and press Enter to open its settings (`/?project=<id>#settings/project`). On the project settings page, Open goes to Overview. Models and effort changes the project’s model selection. Without a chosen model, the factory’s existing model settings apply. An open ticket keeps its models and the factory applies a saved selection when open tickets finish. Ticket starts changes the start policy for the next start. Environment and Tracker and work save separately, once open tickets finish. The factory restarts the project to apply these changes. Editing the tools list can require approval of the generated setup before tickets start. A notice at the top then leads to the proposed steps, and Approve setup asks for confirmation. Sync now asks the tracker for an update. Stop project and Start project ask for confirmation at the foot of the page.

The engine's README under `deploy/local` says how to sign in and how to go back to an earlier version.

## Work on it

Node (`.nvmrc`) and pnpm.

```bash
pnpm install
pnpm test
pnpm run build
pnpm run test:build
```

`pnpm run build` writes `dist/`: `main.js`, which needs only Node, `page/` and `factory-client.json`, which tells the engine's launcher the version of the board and of the contract it was built with. To see it in a real factory, start both `pnpm factory:up` and `pnpm factory:board` in the engine with `FACTORY_BOARD_APP=<this folder>/dist`.

`pnpm run check:changed` builds the board and runs the affected browser and installed-server suites. To run just that selection after building, use `pnpm run test:browser --changed`. Both compare the worktree, including untracked files, to `HEAD` by default. Set `BASE` to an earlier commit to include committed changes. The factory supplies its pinned base commit.

On Linux the runner uses Chrome when installed and downloads pinned Chromium when needed. On macOS and Windows it uses installed Chrome. The installed-server and browser session suites use a pinned engine checkout and its test API, which gives made-up answers. The runner fetches the checkout and installs its API packages when needed. Set `FACTORY_ENGINE` to reuse a checkout with those packages installed. The engine suites require `pnpm run build` first.

`pnpm test` runs `tests/*.test.ts` without a browser or engine. `pnpm run test:browser` runs all the installed-server and browser suites. CI runs all seven parts, `engine`, `tickets`, `board`, `keys`, `live`, `offline` and `rest`. Run one with `pnpm run test:browser <part>`. A new `tests/*.browser.ts` goes into `rest` unless `scripts/browser-tests.ts` names it in another part.

## What comes from the engine

The HTTP client, the shared words and the board's test cases come in one package, `@acharapakha/factory-client`, which the engine releases. To take a newer one, change its version in `package.json`, and in `.github/workflows/board.yml` the engine's commit whose API answers in the browser tests. An engine that is older than this package can't start the board and says so.

## Before a pull request

```bash
pnpm run format
pnpm run lint && pnpm run typecheck && pnpm test && pnpm run public-text
```

CI runs these as separate jobs, and `ci-ok` is the one that a merge needs. A merge doesn't repeat what its pull request has just proven for the same files. Once a week everything runs in any case.

## Release

After `ci-ok` passes for a push to `main`, CI calls the release workflow, which compares the board's build inputs with the latest published version. Changes confined to docs and tests need no release. The workflow uses the next patch version, or the version in `package.json` if it is higher. It sets that version in the build checkout and publishes the board archive. A released version never changes.

Failed releases are visible in the CI run under Actions. Rerun the failed job there or start the release workflow by hand on `main` to try the current green commit. An unfinished draft can be reused. To publish the first version in a repository with no board release, start the workflow by hand.

## Licence

[PolyForm Noncommercial 1.0.0](LICENSE). For commercial use see [COMMERCIAL.md](COMMERCIAL.md).
