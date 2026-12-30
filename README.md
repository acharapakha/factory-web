<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/mark-dark.svg">
  <img src="assets/mark-light.svg" width="64" alt="Factory mark: three blocks that form an F">
</picture>

# Factory board

The board of a [factory](https://github.com/acharapakha/factory) in the browser: what waits for a decision, what is under way, what has ended, and the exact change of each approval. The factory itself, called the engine here, lives in its own repository and works without the board.

The board defines fifteen presses. Twelve concern tickets. The owner can approve, reject or send back a change, start, resume, cancel or take over work, instruct an agent, stop a run, report a manual step, decide a direction or ask in the ticket chat. The current client doesn't support ticket chat. The other three presses add, stop or start a project.

- `src/main.ts`, `server.ts`, `sessions.ts`, `reads.ts`, `actions.ts`: a small server of its own. It alone holds the factory's login, asks the engine over HTTP and opens the page only with a one-time code.
- `src/page/next/` contains the React page, its styles and its local font. The controller, reads and rules it uses live in `src/page/`. The page asks only this server.
- `scripts/build.ts`: makes the board that is installed.

`CHARTER.md` says what the board promises and where its limits are.

## Install and use

You install the board through the engine, in a checkout of it:

```bash
pnpm factory:board install
```

It starts with the factory, at `http://factory.localhost:8093`. Overview opens at `/`. The board (`#board`) and inbox (`#inbox`) keep their filters in the address. Choose All projects in Overview, Inbox or Agents to see work across the factory.

Settings (`#settings`) offers System, Light and Dark and lists projects in the factory’s order. Each row shows its own open tickets, waiting count and start policy. "At least" marks a minimum. Retry asks just that project again. Old `#system` and `#/projects` links still open Settings.

Choose a project’s name to open its settings (`/?project=<id>#settings/project`). Open goes to its Overview. The project page shows the repository, tracker, last sync and initial agent setup when available. Sync now asks the tracker for an update. Starts shows the number of open tickets against the limit, whether starts are automatic or manual and whether new starts are open or closed. These facts are read-only. Stop project and Start project ask for confirmation at the foot of the page.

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

The browser tests drive an installed Chrome. Build first. The tests of the installed server and its browser sessions also need a checkout of the engine with its packages installed. Its development API gives made-up answers.

```bash
pnpm run build
FACTORY_ENGINE=../factory pnpm run test:browser
```

`pnpm test` runs `tests/*.test.ts` without Chrome or the engine. To check the installed server alone after building, run `FACTORY_ENGINE=../factory node --test tests/server.engine.ts`.

CI splits the installed server and browser tests into five parts. Only `engine` needs the engine checkout. The other parts are `tickets`, `board`, `keys` and `rest`. Run one with `pnpm run test:browser <part>`. A new `tests/*.browser.ts` goes into `rest` unless `scripts/browser-tests.ts` names it in another part.

## What comes from the engine

The HTTP client, the shared words and the board's test cases come in one package, `@acharapakha/factory-client`, which the engine releases. To take a newer one, change its version in `package.json`, and in `.github/workflows/board.yml` the engine's commit whose API answers in the browser tests. An engine that is older than this package can't start the board and says so.

## Before a pull request

```bash
pnpm run format
pnpm run lint && pnpm run typecheck && pnpm test && pnpm run public-text
```

CI runs these as separate jobs, and `ci-ok` is the one that a merge needs. A merge doesn't repeat what its pull request has just proven for the same files. Once a week everything runs in any case.

## Release

Raise `version` in `package.json` in a pull request. After the merge, start the workflow "release" on `main`. It builds the archive and publishes it once. A released version never changes.

## Licence

[PolyForm Noncommercial 1.0.0](LICENSE). For commercial use see [COMMERCIAL.md](COMMERCIAL.md).
