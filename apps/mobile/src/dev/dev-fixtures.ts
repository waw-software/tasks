// The data behind the dev links. No link and no command carries a credential:
// the real one comes from the env file the host harness owns.
import { isDeviceToken } from "@waw/api-contract/connect";
import type { ClientConnection } from "@waw/api-contract/connection";

const LOCAL_SERVER_URL = "http://127.0.0.1:3100";

export const NOT_PAIRING_QR = "https://example.com/hello";

// A synthetic pairing token, for a port on which nothing listens.
export const UNREACHABLE_PAIRING_QR: string = `https://localhost:1/pair#token=waw_pair_${"x".repeat(43)}`;

/** The local server of the host harness, or null outside a harness run. */
export function localServer(): {
	serverUrl: typeof LOCAL_SERVER_URL;
	token: string;
} | null {
	// Dot access: Expo inlines only this form.
	const url = process.env.EXPO_PUBLIC_WAW_DEV_SERVER_URL;
	const token = process.env.EXPO_PUBLIC_WAW_DEV_SERVER_TOKEN;
	return url === LOCAL_SERVER_URL && token !== undefined && isDeviceToken(token)
		? { serverUrl: LOCAL_SERVER_URL, token }
		: null;
}

// What the task-detail dev actions type, as in the mockups.
export const DEV_SUBTASK_TITLE = "Call the landlord";
export const DEV_NEW_LABEL = "bills";
export const DEV_QUICK_ADD_LABEL = "errands";
export const DEV_PROJECT_TASK = "Fix the gate";
export const DEV_UPCOMING_TASK = "Call Anna";

// What the screen captures show, as in the mockups.
export const FIXTURE_SERVER_URL = "https://tasks.example.com";

export const fixtureProbe: ClientConnection["probe"] = async () => ({
	ok: true,
	value: {
		serverUrl: FIXTURE_SERVER_URL,
		health: {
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
		},
	},
});

export const FIXTURE_UPDATE = {
	health: { apiVersion: 1, capabilities: ["connect"] },
	appApiVersion: 2,
};
