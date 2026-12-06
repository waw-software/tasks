import {
	type ConnectError,
	type ConnectionView,
	type ConnectResult,
	capabilitiesFromHealth,
	type FiltersBridge,
	type HealthResponse,
	needsServerUpdate,
	type PairingBridge,
	type ProjectsBridge,
	type TaskDetailBridge,
	type TasksBridge,
	type UpcomingBridge,
	type WebConnectAdapter,
} from "@waw/api-contract/connect";
import { localToday } from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppShell } from "../nav/AppShell.tsx";
import { createBrowserPairing } from "../pair/browser-pairing.ts";
import { PairPhoneDialog } from "../pair/PairPhoneDialog.tsx";
import { pairingClock, usePairing } from "../pair/usePairing.ts";
import type { QuickAddRequests } from "../quick-add/useQuickAdd.ts";
import {
	createBrowserFiltersPort,
	createBrowserProjectsPort,
	createBrowserTaskDetailPort,
	createBrowserTodayPort,
	createBrowserUpcomingPort,
} from "../today/browser-port.ts";
import { TodayScreen } from "../today/TodayScreen.tsx";
import { Banner } from "../ui/Banner.tsx";
import { Button } from "../ui/Button.tsx";
import { ConnectView } from "./ConnectView.tsx";
import { DesktopConnectView } from "./DesktopConnectView.tsx";
import {
	createDesktopFiltersAdapter,
	createDesktopProjectsAdapter,
	createDesktopTaskDetailAdapter,
	createDesktopUpcomingAdapter,
	findDesktopFilters,
	findDesktopProjects,
	findDesktopTaskDetail,
	findDesktopUpcoming,
	type ProbeReply,
} from "./desktop.ts";
import { Shell } from "./Shell.tsx";
import { UpdateServer } from "./UpdateServer.tsx";

type Screen =
	| { name: "loading" }
	| { name: "retry"; error: ConnectError }
	| { name: "connect"; error?: ConnectError }
	| { name: "update"; view: ConnectionView }
	| {
			name: "shell";
			limited: boolean;
			health: HealthResponse;
			serverUrl: string;
			signOutError?: string;
	  };

type Action = "load" | "submit" | "recheck" | "continue" | "signOut";

const failed = "Something went wrong. Try again.";

const loadErrors: Partial<Record<ConnectError, string>> = {
	unreachable: "Can't reach the server",
	"https-required": "Open this page over HTTPS to sign in.",
	"csrf-forbidden": "Sign-in was refused. Reload the page and try again.",
};

function screenFor(view: ConnectionView): Screen {
	const limited = needsServerUpdate(view.health);
	return limited && !view.limitedAccepted
		? { name: "update", view }
		: {
				name: "shell",
				limited,
				health: view.health,
				serverUrl: view.serverUrl,
			};
}

function clientToday(): string {
	return localToday(
		new Date(),
		Intl.DateTimeFormat().resolvedOptions().timeZone,
	);
}

const pageStyle: React.CSSProperties = {
	maxWidth: 560,
	marginInline: "auto",
	padding: `${theme.space.mainBlock}px ${theme.space.sheetPadding}px`,
	color: theme.color.muted,
	fontFamily: `${theme.font.body}, system-ui, sans-serif`,
};

const desktopRetryStyle: React.CSSProperties = {
	...pageStyle,
	display: "flex",
	flexDirection: "column",
	gap: theme.space.optionGap,
};

/**
 * The web client knows its server; the desktop app asks for it and can probe it.
 * Without `tasks` the web client reads its own origin and the desktop shows no
 * Today; `null` never shows it.
 */
export type ConnectFlowProps =
	| {
			origin: string;
			adapter: WebConnectAdapter;
			tasks?: TasksBridge | null;
			taskDetail?: TaskDetailBridge | null;
			quickAddRequests?: QuickAddRequests;
			pairing?: PairingBridge | null;
			projects?: ProjectsBridge | null;
	  }
	| {
			adapter: WebConnectAdapter;
			probe(origin: string): Promise<ProbeReply>;
			tasks?: TasksBridge | null;
			taskDetail?: TaskDetailBridge | null;
			quickAddRequests?: QuickAddRequests;
			pairing?: PairingBridge | null;
			projects?: ProjectsBridge | null;
	  };

function PairPhoneAction({
	bridge,
}: {
	bridge: PairingBridge;
}): React.JSX.Element {
	const pairing = usePairing(bridge, pairingClock);
	return (
		<>
			<Button
				variant="secondary"
				label="Pair a phone"
				onPress={() => void pairing.issue()}
			/>
			<PairPhoneDialog pairing={pairing} />
		</>
	);
}

type Emitter = {
	emit(): void;
	subscribe(listener: () => void): () => void;
	/** Drops a latched request. */
	clear(): void;
};

/**
 * Without a listener, one request is kept while `latchable.current` is true and
 * handed to the next subscriber; otherwise it is dropped.
 */
function createEmitter(latchable: { readonly current: boolean }): Emitter {
	const listeners = new Set<() => void>();
	let pending = false;
	return {
		emit: () => {
			if (listeners.size > 0) {
				for (const listener of [...listeners]) listener();
			} else pending = latchable.current;
		},
		subscribe: (listener) => {
			listeners.add(listener);
			if (pending) {
				pending = false;
				listener();
			}
			return () => {
				listeners.delete(listener);
			};
		},
		clear: () => {
			pending = false;
		},
	};
}

export function ConnectFlow(props: ConnectFlowProps): React.JSX.Element {
	const { adapter } = props;
	const desktop = "probe" in props;
	// Once: a new port would make TodayScreen start over.
	const [defaultTasks] = useState<TasksBridge | null>(() =>
		"origin" in props && props.tasks === undefined
			? createBrowserTodayPort(props.origin, (url, init) =>
					window.fetch(url, init),
				)
			: null,
	);
	const tasks: TasksBridge | null =
		props.tasks === undefined ? defaultTasks : props.tasks;
	const [defaultTaskDetail] = useState<TaskDetailBridge | null>(() => {
		if ("origin" in props) {
			return createBrowserTaskDetailPort(props.origin, (url, init) =>
				window.fetch(url, init),
			);
		}
		const found = findDesktopTaskDetail(window as { wawDesktop?: unknown });
		return found ? createDesktopTaskDetailAdapter(found) : null;
	});
	const taskDetail: TaskDetailBridge | null =
		props.taskDetail === undefined ? defaultTaskDetail : props.taskDetail;
	const [defaultProjects] = useState<ProjectsBridge | null>(() => {
		if ("origin" in props) {
			return createBrowserProjectsPort(props.origin, (url, init) =>
				window.fetch(url, init),
			);
		}
		const found = findDesktopProjects(window as { wawDesktop?: unknown });
		return found ? createDesktopProjectsAdapter(found) : null;
	});
	const projects: ProjectsBridge | null =
		props.projects === undefined ? defaultProjects : props.projects;
	const [upcoming] = useState<UpcomingBridge | null>(() => {
		if ("origin" in props) {
			return createBrowserUpcomingPort(
				(url, init) => window.fetch(url, init),
				props.origin,
			);
		}
		const found = findDesktopUpcoming(window as { wawDesktop?: unknown });
		return found ? createDesktopUpcomingAdapter(found) : null;
	});
	const [filters] = useState<FiltersBridge | null>(() => {
		if ("origin" in props) {
			return createBrowserFiltersPort(
				(url, init) => window.fetch(url, init),
				props.origin,
			);
		}
		const found = findDesktopFilters(window as { wawDesktop?: unknown });
		return found ? createDesktopFiltersAdapter(found) : null;
	});
	const detail = useMemo(
		() =>
			taskDetail === null ? null : { bridge: taskDetail, today: clientToday },
		[taskDetail],
	);
	const [defaultPairing] = useState<PairingBridge | null>(() =>
		"origin" in props
			? createBrowserPairing(props.origin, (url, init) =>
					window.fetch(url, init),
				)
			: null,
	);
	const pairingPort =
		props.pairing === undefined ? defaultPairing : props.pairing;
	const latchable = useRef(false);
	const [emitter] = useState(() => createEmitter(latchable));
	const { quickAddRequests } = props;
	useEffect(
		() => quickAddRequests?.subscribe(emitter.emit),
		[quickAddRequests, emitter],
	);
	const [screen, setScreen] = useState<Screen>({ name: "loading" });
	// A request may be kept while the flow loads and until the shell's dialog host subscribes.
	const shellQuickAdd =
		screen.name === "shell" &&
		tasks !== null &&
		capabilitiesFromHealth(screen.health).hasCapability("today");
	latchable.current = screen.name === "loading" || shellQuickAdd;
	useEffect(() => {
		if (screen.name !== "loading" && !shellQuickAdd) emitter.clear();
	}, [screen.name, shellQuickAdd, emitter]);
	const [pending, setPending] = useState<Action | null>(null);
	// The newest action. A ref: a second press can come before the next render.
	const latest = useRef<{ action: Action; done: boolean } | null>(null);

	const running = useCallback(
		() => (latest.current?.done === false ? latest.current.action : null),
		[],
	);

	/** Applies the result only while no newer action has started. */
	const run = useCallback(
		async <T,>(
			action: Action,
			call: () => Promise<T>,
			apply: (result: T) => void,
		) => {
			const mine = { action, done: false };
			latest.current = mine;
			setPending(action);
			const result = await call();
			if (latest.current !== mine) return;
			mine.done = true;
			setPending(null);
			apply(result);
		},
		[],
	);

	const load = useCallback(() => {
		setScreen({ name: "loading" });
		void run(
			"load",
			() => adapter.load(),
			(result) => {
				if (!result.ok) setScreen({ name: "retry", error: result.error });
				else if (result.value === null) setScreen({ name: "connect" });
				else setScreen(screenFor(result.value));
			},
		);
	}, [adapter, run]);

	useEffect(load, [load]);

	function submit(input: Parameters<WebConnectAdapter["submit"]>[0]) {
		if (running() === "submit") return;
		void run(
			"submit",
			() => adapter.submit(input),
			(result) => {
				setScreen(
					result.ok
						? screenFor(result.value)
						: { name: "connect", error: result.error },
				);
			},
		);
	}

	function checked(result: ConnectResult<ConnectionView>) {
		if (result.ok) setScreen(screenFor(result.value));
		else if (result.error === "unauthorized") setScreen({ name: "connect" });
		else if (desktop) setScreen({ name: "retry", error: result.error });
	}

	function checkAgain(): Promise<void> {
		if (running() !== null) return Promise.resolve();
		return run("recheck", () => adapter.recheck(), checked);
	}

	function continueLimited(view: ConnectionView) {
		const { health } = view;
		// On the desktop a pending check is never superseded: the screen follows it.
		if (desktop ? running() !== null : running() === "continue") return;
		void run(
			"continue",
			() => adapter.acknowledgeLimited(),
			(result) => {
				if (!desktop) {
					// The saved choice is only a convenience: its failure does not keep the user out.
					setScreen({
						name: "shell",
						limited: true,
						health,
						serverUrl: view.serverUrl,
					});
				} else if (result.ok) setScreen(screenFor(result.value));
				else setScreen({ name: "retry", error: result.error });
			},
		);
	}

	function signOut(
		limited: boolean,
		health: HealthResponse,
		serverUrl: string,
	) {
		if (running() === "signOut") return;
		setScreen({ name: "shell", limited, health, serverUrl });
		if (tasks !== null) void tasks.cancelParse();
		void run(
			"signOut",
			() => adapter.signOut(),
			(result) => {
				setScreen(
					result.ok
						? { name: "connect" }
						: {
								name: "shell",
								limited,
								health,
								serverUrl,
								signOutError: "Sign-out failed. Try again.",
							},
				);
			},
		);
	}

	switch (screen.name) {
		case "loading":
			return (
				<main style={pageStyle}>
					<p>Connecting…</p>
				</main>
			);
		case "retry": {
			// The other load messages are about signing in on a web page.
			const title =
				desktop && screen.error !== "unreachable"
					? failed
					: (loadErrors[screen.error] ?? failed);
			return (
				<main style={desktop ? desktopRetryStyle : pageStyle}>
					<Banner
						tone="warning"
						title={title}
						action={{ label: "Try again", onPress: load }}
					/>
					{desktop ? (
						<Button
							variant="secondary"
							label="Connect to another server"
							onPress={() => setScreen({ name: "connect" })}
						/>
					) : null}
				</main>
			);
		}
		case "connect": {
			const form = {
				pending: pending === "submit",
				...(screen.error ? { error: screen.error } : {}),
				onSubmit: submit,
			};
			return "probe" in props ? (
				<DesktopConnectView {...form} probe={props.probe} />
			) : (
				<ConnectView {...form} serverUrl={props.origin} />
			);
		}
		case "update":
			return (
				<UpdateServer
					health={screen.view.health}
					pending={pending !== null}
					onRetry={() => void checkAgain()}
					onContinue={() => continueLimited(screen.view)}
				/>
			);
		case "shell": {
			const { hasCapability } = capabilitiesFromHealth(screen.health);
			const today = tasks !== null && hasCapability("today");
			const detailOn =
				today && taskDetail !== null && hasCapability("task-detail");
			const quickAdd = today;
			const pair = pairingPort !== null && hasCapability("quick-add");
			if (
				tasks !== null &&
				today &&
				projects !== null &&
				hasCapability("projects")
			) {
				return (
					<AppShell
						tasks={tasks}
						detail={detailOn ? detail : null}
						projects={projects}
						host={new URL(desktop ? screen.serverUrl : props.origin).host}
						today={clientToday}
						hasCapability={hasCapability}
						quickAdd={
							quickAdd
								? {
										requests: emitter,
										open: emitter.emit,
										...(desktop ? { shortcutHint: true } : {}),
									}
								: null
						}
						pairing={pair ? pairingPort : null}
						upcoming={upcoming}
						filters={filters}
						onUnauthorized={checkAgain}
						onSignOut={() =>
							signOut(screen.limited, screen.health, screen.serverUrl)
						}
						signOutPending={pending === "signOut"}
						{...(screen.signOutError
							? { signOutError: screen.signOutError }
							: {})}
						limited={screen.limited}
						onCheckAgain={() => void checkAgain()}
					/>
				);
			}
			return (
				<Shell
					limited={screen.limited}
					{...(pair || quickAdd
						? {
								actions: (
									<>
										{pair ? <PairPhoneAction bridge={pairingPort} /> : null}
										{quickAdd ? (
											<Button
												variant="primary"
												label="Add task"
												onPress={emitter.emit}
											/>
										) : null}
									</>
								),
							}
						: {})}
					onSignOut={() =>
						signOut(screen.limited, screen.health, screen.serverUrl)
					}
					signOutPending={pending === "signOut"}
					{...(screen.signOutError
						? { signOutError: screen.signOutError }
						: {})}
					onCheckAgain={() => void checkAgain()}
				>
					{tasks !== null && today ? (
						<TodayScreen
							tasks={tasks}
							onUnauthorized={checkAgain}
							{...(quickAdd
								? {
										quickAdd: {
											hasCapability,
											requests: emitter,
											...(desktop ? { shortcutHint: true } : {}),
										},
									}
								: {})}
							{...(detailOn && detail !== null ? { detail } : {})}
						/>
					) : null}
				</Shell>
			);
		}
	}
}
