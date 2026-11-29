import Fastify from "fastify";
import { app } from "../../src/app.js";

/**
 * The first register(app) in a vitest worker imports every plugin and route module
 * (@fastify/autoload in src/app.ts): about 0.6 s idle, 13 s measured under machine load, where
 * it timed out a file's first case. Vitest runs each file in its own worker, so each file pays it
 * once. Call as `beforeAll(warmApp, WARM_APP_TIMEOUT)`: the cases keep vitest's 5 s, and this
 * hook's timeout covers the measured load. Files that register app in their own beforeAll call
 * it in a beforeAll before that one.
 */
export const WARM_APP_TIMEOUT = 60_000;

export async function warmApp(): Promise<void> {
	const warm = Fastify();
	await warm.register(app);
	await warm.close();
}
