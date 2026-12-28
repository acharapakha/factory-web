# Agent instructions

Read `README.md` first, then `CHARTER.md`. A change to the charter is a change of a boundary and needs the owner's review.

- This repository is public. Name no private document, path or login in code, commits or branch names.
- That goes for the keys of real tickets too, also in tests and examples. Where one is needed, use the invented `TICKET-12`.
- The page takes only types from the server, which holds the factory's login.
- Everything the page can change is a kind of `Action` in `src/actions.ts`. Nothing else of the server sends a command.
- Never edit what comes in `@acharapakha/factory-client`. A missing word or operation is a change in the engine.
- Judge a change to the page in a real browser, at 1280 and at 400 pixels.
- Only CI builds a release.
- Git hooks (`scripts/git-hooks.ts`, entered by `pnpm install`, Git 2.54 or newer) run Biome on the staged files before a commit, writing corrections except to partly staged files (those are checked as they are on disk), and the type check before a push of a branch. Without installed dependencies they check nothing.
