import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState } from "react";
import { Linking } from "react-native";
import { ConnectFlow, type FlowControl } from "./src/connect/ConnectFlow";
import { expoCamera } from "./src/connect/expo-camera-port";
import RuntimeCheck from "./src/connect/RuntimeCheck";
import { createStartup } from "./src/connect/startup";
import type { DevScreenName } from "./src/dev/dev-routes";
import { useAppFonts } from "./src/fonts";
import Gallery, { type GallerySection } from "./src/Gallery";

// A require, not an import: a release build drops it, and the dev module with it.
const dev: typeof import("./src/dev/dev-routes") | null = __DEV__
	? require("./src/dev/dev-routes")
	: null;

function linkPath(url: string | null): string | null {
	if (url === null) {
		return null;
	}
	try {
		return new URL(url).pathname;
	} catch {
		return null;
	}
}

export function runtimeCheckRoute(url: string | null): boolean {
	return linkPath(url)?.endsWith("/--/dev/runtime-check") ?? false;
}

export function galleryRoute(url: string | null): GallerySection | null {
	const path = linkPath(url);
	if (path === null) {
		return null;
	}
	if (path.endsWith("/--/gallery")) {
		return "components";
	}
	if (path.endsWith("/--/gallery/rows")) {
		return "rows";
	}
	if (path.endsWith("/--/gallery/controls")) {
		return "controls";
	}
	if (path.endsWith("/--/gallery/pickers")) {
		return "pickers";
	}
	if (path.endsWith("/--/gallery/overlays")) {
		return "overlays";
	}
	if (path.endsWith("/--/gallery/overlays/quick-add")) {
		return "overlays-quick-add";
	}
	if (path.endsWith("/--/gallery/filter-edit")) {
		return "filter-edit";
	}
	if (path.endsWith("/--/gallery/filter-view")) {
		return "filter-view";
	}
	if (path.endsWith("/--/gallery/today")) {
		return "today";
	}
	if (path.endsWith("/--/gallery/today-tabs")) {
		return "today-tabs";
	}
	if (path.endsWith("/--/gallery/upcoming")) {
		return "upcoming";
	}
	if (path.endsWith("/--/gallery/browse")) {
		return "browse";
	}
	if (path.endsWith("/--/gallery/search")) {
		return "search";
	}
	if (path.endsWith("/--/gallery/search-picker")) {
		return "search-picker";
	}
	if (path.endsWith("/--/gallery/inbox")) {
		return "inbox";
	}
	if (path.endsWith("/--/gallery/project")) {
		return "project";
	}
	if (path.endsWith("/--/gallery/archived")) {
		return "archived";
	}
	if (path.endsWith("/--/gallery/move-picker")) {
		return "move-picker";
	}
	if (path.endsWith("/--/gallery/edit-project")) {
		return "edit-project";
	}
	if (path.endsWith("/--/gallery/delete-project")) {
		return "delete-project";
	}
	if (path.endsWith("/--/gallery/edit-label")) {
		return "edit-label";
	}
	if (path.endsWith("/--/gallery/quick-add-day")) {
		return "quick-add-day";
	}
	if (path.endsWith("/--/gallery/quick-add-project")) {
		return "quick-add-project";
	}
	if (path.endsWith("/--/gallery/today-done")) {
		return "today-done";
	}
	if (path.endsWith("/--/gallery/today-empty")) {
		return "today-empty";
	}
	if (path.endsWith("/--/gallery/quick-add")) {
		return "quick-add";
	}
	if (path.endsWith("/--/gallery/quick-add-plain")) {
		return "quick-add-plain";
	}
	if (path.endsWith("/--/gallery/task-detail")) {
		return "task-detail";
	}
	if (path.endsWith("/--/gallery/delete-task")) {
		return "delete-task";
	}
	if (path.endsWith("/--/gallery/due-picker")) {
		return "due-picker";
	}
	if (path.endsWith("/--/gallery/repeat-picker")) {
		return "repeat-picker";
	}
	if (path.endsWith("/--/gallery/priority-labels")) {
		return "priority-labels";
	}
	return path.endsWith("/--/gallery/navigation") ? "navigation" : null;
}

export default function App() {
	const [screen, setScreen] = useState<
		| "home"
		| "runtime-check"
		| "gallery"
		| Exclude<GallerySection, "components">
		| { fixture: DevScreenName }
	>("home");
	const [linkCount, setLinkCount] = useState(0);
	const [fontsLoaded, fontError] = useAppFonts();
	// The newest handlers of the flow, for the dev actions; null while it is away.
	const control = useRef<FlowControl | null>(null);

	useEffect(() => {
		if (screen !== "home") {
			control.current = null;
		}
	}, [screen]);

	useEffect(() => {
		if (fontError) {
			console.warn("Fonts failed to load", fontError);
		}
	}, [fontError]);

	useEffect(() => {
		if (!__DEV__) {
			return;
		}
		const open = (url: string | null) => {
			const route = dev?.devRoute(url);
			if (route?.kind === "screen") {
				setScreen({ fixture: route.screen });
				return;
			}
			if (route?.kind === "action") {
				dev?.runDevAction(route.action, control.current);
				return;
			}
			if (runtimeCheckRoute(url)) {
				setScreen("runtime-check");
				return;
			}
			const section = galleryRoute(url);
			if (section) {
				setScreen(section === "components" ? "gallery" : section);
				// A repeated quick-add link remounts the screen to reopen its sheet.
				if (section === "overlays-quick-add") {
					setLinkCount((count) => count + 1);
				}
			}
		};
		Linking.getInitialURL().then((url) => open(url ?? null));
		const subscription = Linking.addEventListener("url", ({ url }) =>
			open(url),
		);
		return () => subscription.remove();
	}, []);

	if (!fontsLoaded && !fontError) {
		return null;
	}

	if (screen === "runtime-check") {
		return (
			<>
				<RuntimeCheck />
				<StatusBar style="auto" />
			</>
		);
	}

	if (typeof screen === "object") {
		// Only a dev link sets a fixture, so the dev module is there.
		return dev ? (
			<>
				<dev.DevScreen
					key={screen.fixture}
					screen={screen.fixture}
					onBack={() => setScreen("home")}
				/>
				<StatusBar style="auto" />
			</>
		) : null;
	}

	if (screen !== "home") {
		const section = screen === "gallery" ? "components" : screen;
		return (
			<>
				<Gallery
					key={`${section}-${linkCount}`}
					section={section}
					onBack={() => setScreen(screen === "gallery" ? "home" : "gallery")}
					onOpenRows={() => setScreen("rows")}
					onOpenControls={() => setScreen("controls")}
					onOpenPickers={() => setScreen("pickers")}
					onOpenNavigation={() => setScreen("navigation")}
					onOpenOverlays={() => setScreen("overlays")}
				/>
				<StatusBar style="auto" />
			</>
		);
	}

	return (
		<>
			<ConnectFlow
				start={createStartup}
				camera={expoCamera}
				{...(dev
					? {
							onControl: (newest: FlowControl) => {
								control.current = newest;
							},
						}
					: {})}
				{...(__DEV__ ? { onOpenGallery: () => setScreen("gallery") } : {})}
			/>
			<StatusBar style="auto" />
		</>
	);
}
