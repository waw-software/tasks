import type { PairingBridge } from "@waw/api-contract/connect";
import { theme } from "@waw/design-tokens";
import { useEffect, useRef } from "react";
import { PairPhoneDialog } from "../pair/PairPhoneDialog.tsx";
import { pairingClock, usePairing } from "../pair/usePairing.ts";
import { Button } from "../ui/Button.tsx";

export type ServerStatusMenuProps = {
	open: boolean;
	onClose(): void;
	pairing: PairingBridge | null;
	onSignOut(): void;
	signOutPending: boolean;
};

type PanelProps = Omit<ServerStatusMenuProps, "pairing"> & {
	onPair: (() => void) | null;
};

function Panel({
	open,
	onClose,
	onPair,
	onSignOut,
	signOutPending,
}: PanelProps): React.JSX.Element | null {
	const ref = useRef<HTMLDivElement>(null);
	const close = useRef(onClose);
	close.current = onClose;

	useEffect(() => {
		if (!open) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") close.current();
		};
		// A click, not a press: React runs the trigger's toggle at the root before
		// the event reaches the document, so the trigger can close its own menu.
		const onClick = (event: MouseEvent) => {
			if (ref.current && !ref.current.contains(event.target as Node)) {
				close.current();
			}
		};
		// React runs this effect before the click that opened the menu reaches the
		// document, so the listener waits until that event is over.
		const timer = window.setTimeout(() => {
			document.addEventListener("click", onClick);
		}, 0);
		document.addEventListener("keydown", onKey);
		return () => {
			window.clearTimeout(timer);
			document.removeEventListener("keydown", onKey);
			document.removeEventListener("click", onClick);
		};
	}, [open]);

	if (!open) return null;
	return (
		<div
			ref={ref}
			style={{
				boxSizing: "border-box",
				display: "flex",
				flexDirection: "column",
				gap: theme.space.sidebarRowGap,
				minWidth: theme.size.sidebar - theme.space.sidebarInline * 2,
				padding: theme.space.sidebarChipGap,
				background: theme.color.surface,
				color: theme.color.ink,
				borderRadius: theme.radius.card,
				boxShadow: theme.overlay.dialogShadow,
			}}
		>
			{onPair ? (
				<Button
					variant="secondary"
					size="compact"
					label="Pair a phone"
					onPress={onPair}
				/>
			) : null}
			<Button
				variant="secondary"
				size="compact"
				label="Sign out"
				disabled={signOutPending}
				onPress={onSignOut}
			/>
		</div>
	);
}

function WithPairing({
	bridge,
	...rest
}: Omit<ServerStatusMenuProps, "pairing"> & {
	bridge: PairingBridge;
}): React.JSX.Element {
	const pairing = usePairing(bridge, pairingClock);
	return (
		<>
			<Panel
				{...rest}
				onPair={() => {
					void pairing.issue();
					rest.onClose();
				}}
			/>
			<PairPhoneDialog pairing={pairing} />
		</>
	);
}

export function ServerStatusMenu({
	pairing,
	...rest
}: ServerStatusMenuProps): React.JSX.Element | null {
	if (pairing === null) return <Panel {...rest} onPair={null} />;
	return <WithPairing {...rest} bridge={pairing} />;
}
