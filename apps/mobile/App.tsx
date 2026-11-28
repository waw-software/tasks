import { theme } from "@waw/design-tokens";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import RuntimeCheck from "./src/connect/RuntimeCheck";
import { fontFamilies, useAppFonts } from "./src/fonts";
import Gallery, { type GallerySection } from "./src/Gallery";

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
	return path.endsWith("/--/gallery/navigation") ? "navigation" : null;
}

export default function App() {
	const [screen, setScreen] = useState<
		| "shell"
		| "runtime-check"
		| "gallery"
		| Exclude<GallerySection, "components">
	>("shell");
	const [linkCount, setLinkCount] = useState(0);
	const [fontsLoaded, fontError] = useAppFonts();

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

	if (screen !== "shell") {
		const section = screen === "gallery" ? "components" : screen;
		return (
			<>
				<Gallery
					key={`${section}-${linkCount}`}
					section={section}
					onBack={() => setScreen(screen === "gallery" ? "shell" : "gallery")}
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
		<View style={styles.container}>
			<Text accessibilityRole="header" style={fontsLoaded && styles.heading}>
				WAW Tasks
			</Text>
			{__DEV__ && (
				<Pressable
					accessibilityRole="button"
					onPress={() => setScreen("gallery")}
					style={styles.galleryButton}
				>
					<Text>Component gallery</Text>
				</Pressable>
			)}
			<StatusBar style="auto" />
		</View>
	);
}

const styles = StyleSheet.create({
	container: {
		flex: 1,
		alignItems: "center",
		justifyContent: "center",
	},
	heading: {
		fontFamily: fontFamilies.headingSemibold,
	},
	galleryButton: {
		justifyContent: "center",
		minHeight: theme.size.touchTarget,
	},
});
