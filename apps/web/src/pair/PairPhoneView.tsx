import type { PairingView } from "@waw/api-contract/connect";
import { theme } from "@waw/design-tokens";
import { Button } from "../ui/Button.tsx";
import { GroupHeader } from "../ui/GroupHeader.tsx";
import {
	EXPIRED_TEXT,
	PAIRING_INTRO,
	type PairingState,
} from "./usePairing.ts";

export type PairPhoneViewProps = {
	state: Exclude<PairingState, "idle">;
	view?: PairingView;
	until?: string;
	error?: string;
	onCopy(): void;
	onNewCode(): void;
};

const qrSize = 120;

const columnStyle: React.CSSProperties = {
	display: "flex",
	flexDirection: "column",
	gap: theme.space.overlayGap,
};

const rowStyle: React.CSSProperties = {
	display: "flex",
	flexWrap: "wrap",
	alignItems: "center",
	gap: theme.space.overlayGap,
};

const textStyle: React.CSSProperties = {
	margin: 0,
	fontSize: theme.type.bodyMin,
	color: theme.color.ink,
};

const metaStyle: React.CSSProperties = {
	margin: 0,
	fontSize: theme.type.meta,
	color: theme.color.muted,
};

const linkStyle: React.CSSProperties = {
	flex: 1,
	minWidth: 0,
	padding: theme.space.optionInline,
	borderRadius: theme.radius.input,
	background: theme.color.surface,
	color: theme.color.ink,
	fontFamily: `ui-monospace, Menlo, ${theme.font.mono}`,
	fontSize: theme.type.meta,
	overflowWrap: "anywhere",
};

export function PairPhoneView({
	state,
	view,
	until,
	error,
	onCopy,
	onNewCode,
}: PairPhoneViewProps): React.JSX.Element {
	if (state === "shown" && view) {
		return (
			<div style={columnStyle}>
				<div style={rowStyle}>
					<img
						alt="QR code for the pairing link"
						src={view.qrDataUrl}
						width={qrSize}
						height={qrSize}
						style={{ imageRendering: "pixelated", flexShrink: 0 }}
					/>
					<div
						style={{
							...columnStyle,
							flex: "1 1 240px",
							minWidth: 0,
							gap: theme.space.fieldGap,
						}}
					>
						<GroupHeader label="PAIR A PHONE" />
						<p style={textStyle}>{PAIRING_INTRO}</p>
						<p style={metaStyle}>{`For ${view.linkHost}`}</p>
					</div>
				</div>
				<div style={rowStyle}>
					<div style={linkStyle}>{view.pairingLink}</div>
					<Button variant="secondary" label="Copy" onPress={onCopy} />
				</div>
				<div style={rowStyle}>
					<p style={metaStyle}>{`Works once, until ${until ?? ""}`}</p>
					<Button variant="secondary" label="New code" onPress={onNewCode} />
				</div>
			</div>
		);
	}

	return (
		<div style={columnStyle}>
			<GroupHeader label="PAIR A PHONE" />
			{state === "loading" && (
				<>
					<p style={textStyle}>{PAIRING_INTRO}</p>
					<div
						aria-busy="true"
						style={{
							width: qrSize,
							height: qrSize,
							background: theme.color.surface,
							borderRadius: theme.radius.input,
						}}
					/>
				</>
			)}
			{state === "expired" && (
				<p role="status" style={textStyle}>
					{EXPIRED_TEXT}
				</p>
			)}
			{state === "error" && (
				<p role="alert" style={textStyle}>
					{error}
				</p>
			)}
			<div style={rowStyle}>
				<Button
					variant="secondary"
					label="New code"
					disabled={state === "loading"}
					onPress={onNewCode}
				/>
			</div>
		</div>
	);
}
