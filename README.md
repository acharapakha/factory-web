# Factory board

The board of a [factory](https://github.com/acharapakha/factory) in the browser: what waits for a decision, what is under way, what has ended, and the exact change of each approval. The owner decides there, too: approve, reject or send back a change, start, resume or cancel a ticket, and tell its agent something. The factory itself, called the engine here, lives in its own repository and works without the board.

- `src/main.ts`, `server.ts`, `sessions.ts`, `reads.ts`, `actions.ts`: a small server of its own. It alone holds the factory's login, asks the engine over HTTP and opens the page only with a one-time code.
- `src/page/`: the page, in React with Astryx. It asks only this server.
- `src/themes.ts`, `tokens.json`: the two themes.
- `scripts/build.ts`: makes the board that is installed.

`CHARTER.md` says what the board promises and where its limits are.

## Install and use

You install the board through the engine, in a checkout of it:

```bash
pnpm factory:board install
```

It starts with the factory, at `http://factory.localhost:8093`. The engine's README under `deploy/local` says how to sign in and how to go back to an earlier version.

## Work on it

Node (`.nvmrc`) and pnpm.

```bash
pnpm install
pnpm test
pnpm run build
pnpm run test:build
```

`pnpm run build` writes `dist/`: `main.js`, which needs only Node, `page/` and `factory-client.json`, which tells the engine's launcher the version of the board and of the contract it was built with. To see it in a real factory, start both `pnpm factory:up` and `pnpm factory:board` in the engine with `FACTORY_BOARD_APP=<this folder>/dist`.

The browser tests drive an installed Chrome and the files in `dist/`, so build first. They get their answers from the engine's own API with made-up data, so they need a checkout of the engine with its packages installed:

```bash
pnpm run build
FACTORY_ENGINE=../factory pnpm run test:browser
```

A test that needs neither a browser nor the engine is `tests/<name>.test.ts`. One that needs a browser is `tests/<name>.browser.ts`. CI runs those in parts side by side, and `pnpm run test:browser <part>` runs one of them. A new test goes into the last part by itself. `scripts/browser-tests.ts` holds the parts.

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
