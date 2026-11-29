// The connect flow of the phone: it picks the screen, and runs every call on the
// connection of one start of the app.
import {
	APP_API_VERSION,
	capabilitiesFromHealth,
	type ConnectError,
	type ConnectInput,
	type ConnectionView,
	type ConnectResult,
	evaluateServerCompatibility,
} from "@waw/api-contract/connect";
import { theme } from "@waw/design-tokens";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { fontFamilies } from "../fonts";
import { Banner } from "../ui/Banner";
import { Button } from "../ui/Button";
import { type TodayActions, TodayScreen } from "../today/TodayScreen";
import { ConnectedShell } from "./ConnectedShell";
import { Brand, ConnectScreen } from "./ConnectScreen";
import type { CameraPort } from "./camera-port";
import {
	connectErrorText,
	KEYCHAIN_UNREADABLE,
	loadErrorText,
	NOT_A_PAIRING_CODE,
	scannedInput,
} from "./connect-text";
import { ScanQrScreen } from "./ScanQrScreen";
import type { Startup } from "./startup";
import { UpdateServerScreen } from "./UpdateServerScreen";
import { useFlowRunner } from "./useFlowRunner";

export type ScreenName =
	| "loading"
	| "keychain"
	| "retry"
	| "connect"
	| "scan"
	| "update"
	| "shell";
export type FlowControl = {
	screen: ScreenName;
	submit(i: ConnectInput): void;
	scan(data: string): void;
	openScan(): void;
	/** Leaves Scan for Connect, abandoning a pending pairing. */
	back(): void;
	signOut(): void;
	continueLimited(): void;
	checkAgain(): void;
	tryAgain(): void;
	/** Present only while the shell shows Today; for the dev actions. */
	today?: TodayActions;
};

type Screen =
	| { name: "loading" }
	| { name: "keychain" }
	| { name: "retry"; error: ConnectError }
	| { name: "connect"; error?: ConnectError }
	| { name: "scan"; error?: string; connectingHost?: string }
	| { name: "update"; view: ConnectionView }
	| { name: "shell"; view: ConnectionView; signOutError?: string };

const SIGN_OUT_FAILED = "Sign-out failed. Try again.";

// The answer of a call that rejected: it shows the generic failure.
const REJECTED = {
	ok: false,
	error: "invalid-response",
	rejected: true,
} as const;

/** The error of a rejected call is dropped: it can name the URL or a header. */
async function answered<T>(
	call: () => Promise<ConnectResult<T>>,
): Promise<ConnectResult<T> | typeof REJECTED> {
	try {
		return await call();
	} catch {
		return REJECTED;
	}
}

export function ConnectFlow({
	start,
	camera,
	appApiVersion = APP_API_VERSION,
	onControl,
	onOpenGallery,
}: {
	/** Stable: a new function starts the app again. */
	start: () => Startup;
	camera: CameraPort;
	appApiVersion?: number;
	onControl?: (c: FlowControl) => void;
	onOpenGallery?: () => void;
}): React.JSX.Element {
	const [screen, setScreen] = useState<Screen>({ name: "loading" });
	const { pending, blocked, run, abandon, isBusy } = useFlowRunner();
	const startup = useRef<Startup | null>(null);
	const todayActions = useRef<TodayActions | null>(null);
	// A ref: a second code or press can come before the next render.
	const submitting = useRef(false);
	const checking = useRef(false);
	const busy = pending !== null || blocked;

	const screenFor = useCallback(
		(view: ConnectionView): Screen =>
			evaluateServerCompatibility(view.health, appApiVersion) &&
			!view.limitedAccepted
				? { name: "update", view }
				: { name: "shell", view },
		[appApiVersion],
	);

	const load = useCallback(
		(from: Startup) => {
			setScreen({ name: "loading" });
			run(
				"load",
				() => answered(() => from.connection.load()),
				(result) => {
					if (result.ok && result.value === null && from.storeUnreadable()) {
						setScreen({ name: "keychain" });
						return;
					}
					from.endStartup();
					if (!result.ok) setScreen({ name: "retry", error: result.error });
					else if (result.value === null) setScreen({ name: "connect" });
					else setScreen(screenFor(result.value));
				},
			);
		},
		[run, screenFor],
	);

	const begin = useCallback(() => {
		const fresh = start();
		startup.current = fresh;
		load(fresh);
	}, [start, load]);

	useEffect(begin, [begin]);

	const connection = () => startup.current?.connection;

	function signOut() {
		const active = connection();
		if (screen.name !== "shell" || pending === "signOut" || !active) return;
		const { view } = screen;
		setScreen({ name: "shell", view });
		run(
			"signOut",
			() => answered(() => active.signOut()),
			(result) =>
				setScreen(
					result.ok
						? { name: "connect" }
						: { name: "shell", view, signOutError: SIGN_OUT_FAILED },
				),
		);
	}

	/** A pairing the user walked away from: a success is signed out again. */
	function signOutLate(view: ConnectionView) {
		const active = connection();
		if (!active) return;
		run(
			"signOut",
			() => answered(() => active.signOut()),
			(result) => {
				if (!result.ok) {
					setScreen({ name: "shell", view, signOutError: SIGN_OUT_FAILED });
				}
			},
		);
	}

	function send(
		input: ConnectInput,
		failed: (error: ConnectError) => Screen,
		late?: (view: ConnectionView) => void,
	) {
		const active = connection();
		if (!active) return;
		submitting.current = true;
		run(
			"submit",
			() =>
				answered(() => active.submit(input)).finally(() => {
					submitting.current = false;
				}),
			(result) =>
				setScreen(result.ok ? screenFor(result.value) : failed(result.error)),
			(result) => {
				if (result.ok) late?.(result.value);
			},
		);
	}

	function submit(input: ConnectInput) {
		if (screen.name !== "connect" || busy || submitting.current) return;
		setScreen({ name: "connect" });
		send(input, (error) => ({ name: "connect", error }));
	}

	function scan(data: string) {
		if (screen.name !== "scan" || busy || submitting.current) return;
		const scanned = scannedInput(data);
		if (scanned === null) {
			setScreen({ name: "scan", error: NOT_A_PAIRING_CODE });
			return;
		}
		const { kind, link, host } = scanned;
		setScreen({ name: "scan", connectingHost: host });
		send(
			{ kind, link },
			(error) => ({ name: "scan", error: connectErrorText(error) }),
			signOutLate,
		);
	}

	function openScan() {
		if (screen.name === "connect" && !busy) setScreen({ name: "scan" });
	}

	function back() {
		if (screen.name !== "scan") return;
		abandon();
		setScreen({ name: "connect" });
	}

	function checkAgain() {
		const active = connection();
		const offered =
			screen.name === "update" ||
			(screen.name === "shell" &&
				evaluateServerCompatibility(screen.view.health, appApiVersion));
		if (!offered || pending !== null || !active) return;
		checking.current = true;
		run(
			"recheck",
			() =>
				answered(() => active.recheck()).finally(() => {
					checking.current = false;
				}),
			applyRecheck,
		);
	}

	function applyRecheck(
		result: ConnectResult<ConnectionView> | typeof REJECTED,
	) {
		if (result.ok) setScreen(screenFor(result.value));
		else if ("rejected" in result) {
			setScreen({ name: "retry", error: result.error });
		} else if (result.error === "unauthorized") {
			setScreen({ name: "connect" });
		}
	}

	/**
	 * The recheck after a 401 on Today. It supersedes no running action, and
	 * resolves when it is over, or at once when it is skipped.
	 */
	function recheckToday(): Promise<void> {
		const active = connection();
		// Not `pending`: it misses an action started since the last render.
		if (screen.name !== "shell" || isBusy() || !active) {
			return Promise.resolve();
		}
		checking.current = true;
		return new Promise<void>((resolve) => {
			run(
				"recheck",
				() =>
					answered(() => active.recheck()).finally(() => {
						checking.current = false;
						resolve();
					}),
				applyRecheck,
			);
		});
	}

	function showsToday(s: Screen): boolean {
		return (
			s.name === "shell" &&
			startup.current !== null &&
			capabilitiesFromHealth(s.view.health).hasCapability("today")
		);
	}

	function continueLimited() {
		const active = connection();
		// A pending check is never superseded: it may find the token refused.
		if (screen.name !== "update" || pending !== null || !active) return;
		if (checking.current) return;
		run(
			"continue",
			() => answered(() => active.acknowledgeLimited()),
			(result) =>
				setScreen(
					result.ok
						? { name: "shell", view: result.value }
						: { name: "retry", error: result.error },
				),
		);
	}

	function tryAgain() {
		if (pending !== null) return;
		// An unreadable store is read once per startup: only a fresh one reads again.
		if (screen.name === "keychain") begin();
		else if (screen.name === "retry" && startup.current) load(startup.current);
	}

	useEffect(() => {
		onControl?.({
			screen: screen.name,
			submit,
			scan,
			openScan,
			back,
			signOut,
			continueLimited,
			checkAgain,
			tryAgain,
			...(showsToday(screen)
				? {
						today: {
							completeFirst: () => todayActions.current?.completeFirst(),
							showCompleted: () => todayActions.current?.showCompleted(),
							reopenFirstCompleted: () =>
								todayActions.current?.reopenFirstCompleted(),
							refresh: () => todayActions.current?.refresh(),
						},
					}
				: {}),
		});
	});

	switch (screen.name) {
		case "loading":
			return (
				<View style={styles.page}>
					<Brand />
					<Text style={styles.status}>Connecting…</Text>
				</View>
			);
		case "keychain":
			return (
				<View style={styles.page}>
					<Brand />
					<Banner
						tone="warning"
						title={KEYCHAIN_UNREADABLE}
						action={{ label: "Try again", onPress: tryAgain }}
					/>
				</View>
			);
		case "retry":
			return (
				<View style={styles.page}>
					<Brand />
					<Banner
						tone="warning"
						title={loadErrorText(screen.error)}
						action={{ label: "Try again", onPress: tryAgain }}
					/>
					<Button
						variant="secondary"
						fullWidth
						label="Connect to another server"
						onPress={() => setScreen({ name: "connect" })}
					/>
				</View>
			);
		case "connect":
			return (
				<ConnectScreen
					// A late sign-out is part of the abandoned attempt.
					pending={busy}
					{...(screen.error ? { error: screen.error } : {})}
					onSubmit={submit}
					onScan={openScan}
					probe={async (text) => (await connection()?.probe(text)) ?? REJECTED}
				/>
			);
		case "scan":
			return (
				<ScanQrScreen
					camera={camera}
					pending={busy}
					{...(screen.connectingHost === undefined
						? {}
						: { connectingHost: screen.connectingHost })}
					{...(screen.error === undefined ? {} : { error: screen.error })}
					onScanned={scan}
					onManual={back}
					onBack={back}
				/>
			);
		case "update":
			return (
				<UpdateServerScreen
					health={screen.view.health}
					appApiVersion={appApiVersion}
					pending={pending !== null}
					onRetry={checkAgain}
					onContinue={continueLimited}
				/>
			);
		case "shell":
			return (
				<ConnectedShell
					limited={evaluateServerCompatibility(
						screen.view.health,
						appApiVersion,
					)}
					persisted={screen.view.persisted}
					onSignOut={signOut}
					signOutPending={pending === "signOut"}
					{...(screen.signOutError === undefined
						? {}
						: { signOutError: screen.signOutError })}
					onCheckAgain={checkAgain}
					{...(onOpenGallery === undefined ? {} : { onOpenGallery })}
				>
					{showsToday(screen) && startup.current ? (
						<TodayScreen
							tasks={startup.current.connection.tasks}
							onUnauthorized={recheckToday}
							actions={todayActions}
						/>
					) : null}
				</ConnectedShell>
			);
	}
}

const styles = StyleSheet.create({
	page: {
		flex: 1,
		gap: theme.space.dialogPadding,
		paddingTop: 72,
		paddingBottom: theme.space.mainBlock,
		paddingHorizontal: theme.space.dialogPadding,
		backgroundColor: theme.color.bg,
	},
	status: {
		fontFamily: fontFamilies.bodyRegular,
		fontSize: theme.type.bodyMax,
		color: theme.color.muted,
	},
});
