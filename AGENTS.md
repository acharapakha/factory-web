# Agent instructions

Read `README.md` first, then `CHARTER.md`. A change to the charter is a change of a boundary and needs the owner's review.

- This repository is public. Name no private document, path or login in code, commits or branch names.
- The page takes only types from the server, which holds the factory's login.
- Everything the page can change is a kind of `Action` in `src/actions.ts`. Nothing else of the server sends a command.
- Never edit what comes in `@acharapakha/factory-client`. A missing word or operation is a change in the engine.
- Judge a change to the page in a real browser, at 1280 and at 400 pixels.
- Only CI builds a release.
