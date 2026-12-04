import type { SetupClaimResponse } from "@waw/api-contract";
import type {
	DesktopBridge,
	PairingBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import type { ManualFields, TodayData } from "@waw/api-contract/today";
import { theme } from "@waw/design-tokens";
import { useEffect, useState } from "react";
import { defaultBrowserConnectAdapter } from "./connect/browser.ts";
import { ConnectFlow } from "./connect/ConnectFlow.tsx";
import { ConnectView } from "./connect/ConnectView.tsx";
import {
	createDesktopConnectAdapter,
	createDesktopPairingAdapter,
	createDesktopTasksAdapter,
	findDesktopBridge,
	findDesktopPairing,
	findDesktopQuickAddRequests,
	findDesktopTasks,
} from "./connect/desktop.ts";
import { Shell } from "./connect/Shell.tsx";
import { UpdateServer } from "./connect/UpdateServer.tsx";
import Gallery from "./Gallery.tsx";
import { PairPhoneDialog } from "./pair/PairPhoneDialog.tsx";
import {
	galleryPairing,
	samplePairingLink,
	sampleQrDataUrl,
} from "./pair/pair-fixtures.ts";
import {
	DESKTOP_SHORTCUT_BADGE,
	DESKTOP_SHORTCUT_HINT,
	QUICK_ADD_HINT,
	QuickAddView,
} from "./quick-add/QuickAddView.tsx";
import {
	m6Fixture,
	plainFixture,
	type QuickAddFixture,
	sampleToday,
} from "./quick-add/quick-add-fixtures.ts";
import { Setup } from "./Setup.tsx";
import { DeleteTaskDialog } from "./task-detail/DeleteTaskDialog.tsx";
import { TaskDetailView } from "./task-detail/TaskDetailView.tsx";
import {
	DETAIL_TODAY,
	payRentDetail,
} from "./task-detail/task-detail-fixtures.ts";
import { TodayView } from "./today/TodayView.tsx";
import {
	allDoneData,
	emptyData,
	mixedData,
	readySnapshot,
} from "./today/today-fixtures.ts";
import { Button } from "./ui/Button.tsx";
import { Dialog } from "./ui/Dialog.tsx";
import { Sheet } from "./ui/Sheet.tsx";
import { useViewportBelow } from "./ui/useViewportBelow.ts";

const setupSample: SetupClaimResponse = {
	serverUrl: "https://tasks.example.com",
	accessToken: `waw_dev_${"A".repeat(43)}`,
	pairingLink: samplePairingLink,
	qrDataUrl: sampleQrDataUrl,
};

// DESIGN §6: the detail sits beside the list from about 1100 px.
const DETAIL_BESIDE_FROM = 1100;

function useHash() {
	const [hash, setHash] = useState(() => window.location.hash);
	useEffect(() => {
		const update = () => setHash(window.location.hash);
		window.addEventListener("hashchange", update);
		return () => window.removeEventListener("hashchange", update);
	}, []);
	return hash;
}

function WebApp() {
	const [adapter] = useState(defaultBrowserConnectAdapter);
	return <ConnectFlow origin={window.location.origin} adapter={adapter} />;
}

function DesktopApp({ bridge }: { bridge: DesktopBridge["connect"] }) {
	const [adapter] = useState(() => createDesktopConnectAdapter(bridge));
	// Created once: the Today store is rebuilt whenever the port changes.
	const [tasks] = useState<TasksBridge | null>(() => {
		const found = findDesktopTasks(window as { wawDesktop?: unknown });
		return found === null ? null : createDesktopTasksAdapter(found);
	});
	const [quickAddRequests] = useState(() =>
		findDesktopQuickAddRequests(window as { wawDesktop?: unknown }),
	);
	const [pairing] = useState<PairingBridge | null>(() => {
		const found = findDesktopPairing(window as { wawDesktop?: unknown });
		return found === null ? null : createDesktopPairingAdapter(found);
	});
	return (
		<ConnectFlow
			adapter={adapter}
			probe={(origin) => adapter.probe(origin)}
			tasks={tasks}
			pairing={pairing}
			{...(quickAddRequests === null ? {} : { quickAddRequests })}
		/>
	);
}

function TodayGallery({ data }: { data: TodayData }) {
	const [snapshot] = useState(() => readySnapshot(data));
	const [showCompleted, setShowCompleted] = useState(false);
	return (
		<Shell limited={false}>
			<TodayView
				snapshot={snapshot}
				showCompleted={showCompleted}
				onShowCompleted={setShowCompleted}
				onToggle={() => {}}
				onRetry={() => {}}
			/>
		</Shell>
	);
}

function QuickAddGallery({ fixture }: { fixture: QuickAddFixture }) {
	const [text, setText] = useState(fixture.text);
	const [manual, setManual] = useState<ManualFields>({});
	const phone = useViewportBelow(theme.size.sidebarFrom);
	const desktop =
		findDesktopBridge(window as { wawDesktop?: unknown }) !== null;
	const unchanged = text === fixture.text;
	const Surface = phone ? Sheet : Dialog;
	return (
		<>
			<TodayGallery data={mixedData} />
			<Surface open={true} title="New task" onDismiss={() => {}}>
				<QuickAddView
					text={text}
					onTextChange={setText}
					segments={unchanged ? fixture.segments : [{ text, kind: null }]}
					chips={unchanged ? fixture.chips : []}
					manual={manual}
					onManualChange={setManual}
					showTime={fixture.showTime}
					today={sampleToday}
					hintText={desktop ? DESKTOP_SHORTCUT_HINT : QUICK_ADD_HINT}
					{...(desktop ? { shortcutBadge: DESKTOP_SHORTCUT_BADGE } : {})}
					pending={false}
					onSubmit={() => {}}
					onCancel={() => {}}
				/>
			</Surface>
		</>
	);
}

function PairPhoneGallery() {
	return (
		<>
			<TodayGallery data={mixedData} />
			<PairPhoneDialog pairing={galleryPairing} />
		</>
	);
}

function TaskDetailGallery({ confirm }: { confirm: boolean }) {
	const full = useViewportBelow(theme.size.sidebarFrom);
	const overlay = useViewportBelow(DETAIL_BESIDE_FROM);
	const view = (layout: "panel" | "full") => (
		<TaskDetailView
			detail={payRentDetail}
			today={DETAIL_TODAY}
			layout={layout}
			next={null}
			onClose={() => {}}
			onTitleSave={() => {}}
			onDescriptionSave={() => {}}
			onToggleCompleted={() => {}}
			onOpenDue={() => {}}
			onOpenPriority={() => {}}
			onOpenLabels={() => {}}
			onAddSubtask={() => {}}
			onSubtaskToggle={() => {}}
			onSubtaskRename={() => {}}
			onSubtaskDelete={() => {}}
			onDelete={() => {}}
		/>
	);
	const dialog = confirm ? (
		<DeleteTaskDialog
			open={true}
			title="Pay rent"
			subtasks={payRentDetail.subtaskItems.length}
			onCancel={() => {}}
			onConfirm={() => {}}
		/>
	) : null;
	if (full) {
		return (
			<>
				{view("full")}
				{dialog}
			</>
		);
	}
	if (overlay) {
		return (
			<>
				<TodayGallery data={mixedData} />
				<div
					data-part="detail-scrim"
					style={{
						position: "fixed",
						inset: 0,
						background: theme.overlay.scrim,
					}}
				/>
				<div
					style={{
						position: "fixed",
						top: 0,
						right: 0,
						bottom: 0,
						overflowY: "auto",
					}}
				>
					{view("panel")}
				</div>
				{dialog}
			</>
		);
	}
	return (
		<>
			<div style={{ display: "flex", height: "100vh" }}>
				<div style={{ flex: 1, minWidth: 0, overflowY: "auto" }}>
					<TodayGallery data={mixedData} />
				</div>
				{view("panel")}
			</div>
			{dialog}
		</>
	);
}

export default function App() {
	const hash = useHash();
	const galleryEnabled =
		import.meta.env.DEV || import.meta.env.VITE_WAW_GALLERY === "1";

	if (window.location.pathname === "/setup") {
		return <Setup />;
	}
	if (galleryEnabled && hash === "#/gallery/setup") {
		return <Setup initialResult={setupSample} />;
	}
	if (galleryEnabled && hash === "#/gallery") {
		return <Gallery />;
	}
	if (galleryEnabled && hash === "#/gallery/rows") {
		return <Gallery section="rows" />;
	}
	if (galleryEnabled && hash === "#/gallery/controls") {
		return <Gallery section="controls" />;
	}
	if (galleryEnabled && hash === "#/gallery/pickers") {
		return <Gallery section="pickers" />;
	}
	if (galleryEnabled && hash === "#/gallery/navigation") {
		return <Gallery section="navigation" />;
	}
	if (galleryEnabled && hash === "#/gallery/overlays") {
		return <Gallery section="overlays" />;
	}
	if (galleryEnabled && hash === "#/gallery/overlays/quick-add") {
		return <Gallery section="overlays-quick-add" />;
	}
	if (galleryEnabled && hash === "#/gallery/connect") {
		return (
			<ConnectView
				serverUrl="https://tasks.example.com"
				pending={false}
				onSubmit={() => {}}
			/>
		);
	}
	if (galleryEnabled && hash === "#/gallery/update-server") {
		return (
			<UpdateServer
				health={{ apiVersion: 1, capabilities: [] }}
				pending={false}
				onRetry={() => {}}
				onContinue={() => {}}
			/>
		);
	}
	if (galleryEnabled && hash === "#/gallery/shell") {
		return (
			<Shell
				limited={false}
				onSignOut={() => {}}
				actions={
					<>
						<Button
							variant="secondary"
							label="Pair a phone"
							onPress={() => {}}
						/>
						<Button variant="primary" label="Add task" onPress={() => {}} />
					</>
				}
			/>
		);
	}
	// The keys keep each page's state apart when the hash changes between them.
	if (galleryEnabled && hash === "#/gallery/today") {
		return <TodayGallery key={hash} data={mixedData} />;
	}
	if (galleryEnabled && hash === "#/gallery/today-done") {
		return <TodayGallery key={hash} data={allDoneData} />;
	}
	if (galleryEnabled && hash === "#/gallery/today-empty") {
		return <TodayGallery key={hash} data={emptyData} />;
	}
	if (galleryEnabled && hash === "#/gallery/quick-add") {
		return <QuickAddGallery key={hash} fixture={m6Fixture} />;
	}
	if (galleryEnabled && hash === "#/gallery/quick-add-plain") {
		return <QuickAddGallery key={hash} fixture={plainFixture} />;
	}
	if (galleryEnabled && hash === "#/gallery/pair-phone") {
		return <PairPhoneGallery key={hash} />;
	}
	if (galleryEnabled && hash === "#/gallery/task-detail") {
		return <TaskDetailGallery key={hash} confirm={false} />;
	}
	if (galleryEnabled && hash === "#/gallery/delete-task") {
		return <TaskDetailGallery key={hash} confirm={true} />;
	}
	// The desktop app's preload exposes the bridge; its main process keeps the session.
	const bridge = findDesktopBridge(window as { wawDesktop?: unknown });
	if (bridge !== null) {
		return <DesktopApp bridge={bridge} />;
	}
	// A file build without the bridge has no server session.
	if (window.location.protocol === "file:") {
		return <Shell limited={false} />;
	}
	return <WebApp />;
}
