import { expect, type Page, test } from "@playwright/test";
import { withSetupServer } from "./support/setup.ts";

// The server serves the API and the web client on one origin. This one stays unclaimed.
const ORIGIN = "http://127.0.0.1:3000";

const FRAME_ANCESTORS = "frame-ancestors 'none'";

const faces = [
	{ family: "Inter", weight: "400" },
	{ family: "Inter", weight: "500" },
	{ family: "Inter", weight: "600" },
	{ family: "Space Grotesk", weight: "500" },
	{ family: "Space Grotesk", weight: "600" },
];

const viewports = [
	{ width: 390, height: 844 },
	{ width: 1440, height: 900 },
];

test("REQ-001 AC-01 REQ-010 AC-36 serves GET /health over HTTP", async ({
	request,
}) => {
	const response = await request.get(`${ORIGIN}/health`);
	expect(response.status()).toBe(200);
	expect(response.headers()["content-type"]).toContain("application/json");
	expect(await response.json()).toEqual({
		apiVersion: 1,
		capabilities: [
			"connect",
			"today",
			"quick-add",
			"task-detail",
			"projects",
			"upcoming",
			"filters",
		],
	});
});

test("REQ-011 AC-39 redirects a fresh server's root to /setup", async ({
	request,
}) => {
	const response = await request.get(`${ORIGIN}/`, { maxRedirects: 0 });
	expect(response.status()).toBe(302);
	expect(response.headers().location).toBe("/setup");
});

test("REQ-001 AC-03 answers 404 for missing assets and unknown API paths", async ({
	request,
}) => {
	for (const path of [
		"/assets/nope.js",
		"/fonts/nope.woff2",
		"/nope",
		"/tokens/nope/nope",
	]) {
		const response = await request.get(`${ORIGIN}${path}`);
		expect({ path, status: response.status() }).toEqual({ path, status: 404 });
	}
});

test("#50 the shell and the setup page refuse to be framed", async ({
	request,
}) => {
	const root = await request.get(`${ORIGIN}/`, { maxRedirects: 0 });
	expect(root.status()).toBe(302);
	expect(root.headers()["content-security-policy"]).toBe(FRAME_ANCESTORS);
	const setup = await request.get(`${ORIGIN}/setup`);
	expect(setup.status()).toBe(200);
	expect(setup.headers()["content-security-policy"]).toBe(FRAME_ANCESTORS);
});

// The shell is behind the setup page until a server is claimed, so these tests run on their own.
test.describe("on a claimed server", () => {
	let claimedOrigin: string;
	let token: string;
	let release: () => void;
	let released: Promise<void>;

	test.beforeAll(async () => {
		const done = new Promise<void>((resolve) => {
			release = resolve;
		});
		claimedOrigin = await new Promise<string>((resolve, reject) => {
			// The server and its database live until afterAll releases them.
			released = withSetupServer(async ({ origin, setupCode }) => {
				const response = await fetch(`${origin}/setup/claim`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ code: setupCode }),
				});
				expect(response.status).toBe(201);
				({ accessToken: token } = (await response.json()) as {
					accessToken: string;
				});
				resolve(origin);
				await done;
			});
			released.catch(reject);
		});
	});

	test.afterAll(async () => {
		release();
		await released;
	});

	// The shell needs a session: its cookie goes into the page's own context.
	async function signIn(page: Page) {
		const response = await page.request.post(`${claimedOrigin}/session`, {
			headers: { authorization: `Bearer ${token}`, origin: claimedOrigin },
		});
		expect(response.status()).toBe(201);
	}

	test("REQ-001 AC-01 REQ-010 AC-36 serves the same GET /health once claimed", async ({
		request,
	}) => {
		const response = await request.get(`${claimedOrigin}/health`);
		expect(response.status()).toBe(200);
		expect(await response.json()).toEqual({
			apiVersion: 1,
			capabilities: [
				"connect",
				"today",
				"quick-add",
				"task-detail",
				"projects",
				"upcoming",
				"filters",
			],
		});
	});

	test("REQ-001 AC-03 shows the web shell heading on the server origin", async ({
		page,
	}) => {
		await signIn(page);
		await page.goto(`${claimedOrigin}/`);
		await expect(
			page
				.getByRole("main")
				.getByRole("heading", { level: 1, name: "WAW Tasks", exact: true }),
		).toBeVisible();
	});

	test("#50 the claimed shell answers frame-ancestors 'none'", async ({
		page,
	}) => {
		await signIn(page);
		const shell = await page.request.get(`${claimedOrigin}/`);
		expect(shell.status()).toBe(200);
		expect(shell.headers()["content-security-policy"]).toBe(FRAME_ANCESTORS);
	});

	test("#50 a page of another origin cannot frame the shell", async ({
		page,
	}) => {
		await signIn(page);
		await page.setContent(`<iframe src="${claimedOrigin}/"></iframe>`);
		await expect.poll(() => page.frames().length).toBe(2);
		// Chromium puts its error page in a blocked frame; an allowed one keeps the server's URL.
		await expect
			.poll(() => page.frames()[1]?.url(), { timeout: 10_000 })
			.toMatch(/^chrome-error:/);
	});

	for (const viewport of viewports) {
		test(`REQ-001 AC-03 loads the five bundled typefaces at ${viewport.width}`, async ({
			page,
		}) => {
			await page.setViewportSize(viewport);
			await page.route("**/*", (route) => {
				const { origin } = new URL(route.request().url());
				return origin === claimedOrigin ? route.continue() : route.abort();
			});
			const fontResponses: { origin: string; status: number }[] = [];
			page.on("response", (response) => {
				if (response.request().resourceType() === "font") {
					fontResponses.push({
						origin: new URL(response.url()).origin,
						status: response.status(),
					});
				}
			});
			await signIn(page);
			await page.goto(`${claimedOrigin}/`);

			// "Connecting…" comes first; the heading under test is the shell's.
			await expect(
				page.getByRole("heading", { level: 1, name: "WAW Tasks" }),
			).toBeVisible();

			const loaded = await page.evaluate(async (wanted) => {
				const results: boolean[] = [];
				for (const { family, weight } of wanted) {
					await document.fonts.load(`${weight} 16px "${family}"`, "WAW Tasks");
					let found = false;
					document.fonts.forEach((face) => {
						found ||=
							face.family.replace(/["']/g, "") === family &&
							face.weight === weight &&
							face.status === "loaded";
					});
					results.push(found);
				}
				return results;
			}, faces);

			expect(loaded).toEqual([true, true, true, true, true]);
			await expect.poll(() => fontResponses.length).toBeGreaterThanOrEqual(5);
			for (const response of fontResponses) {
				expect(response).toEqual({ origin: claimedOrigin, status: 200 });
			}
			const heading = page.getByRole("heading", {
				level: 1,
				name: "WAW Tasks",
			});
			await expect(heading).toHaveCSS("font-family", /^"Space Grotesk"/);
			await expect(heading).toHaveCSS("font-weight", "600");
		});
	}
});
