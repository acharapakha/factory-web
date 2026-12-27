import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const checkout = process.env.FACTORY_ENGINE;
assert.ok(checkout, "Set FACTORY_ENGINE to a checkout of acharapakha/factory with its packages installed");
/** The engine's own API with made-up answers. */
export const STAND_IN = resolve(checkout, "apps/api/tests/stand-in/start.sh");
assert.ok(existsSync(STAND_IN), `The engine in FACTORY_ENGINE has no ${STAND_IN}`);
