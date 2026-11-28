import type { ConnectError, ConnectInput } from "@waw/api-contract/connect";
import { theme } from "@waw/design-tokens";
import { useState } from "react";
import { Banner, type BannerProps } from "../ui/Banner.tsx";
import { Button } from "../ui/Button.tsx";
import { TextInput } from "../ui/TextInput.tsx";
import { Brand } from "./ConnectView.tsx";
import { isPairingText, probeTarget } from "./connect-text.ts";
import type { ProbeReply } from "./desktop.ts";
import { NoServerPanel } from "./NoServerPanel.tsx";
import { type ProbeState, useServerProbe } from "./useServerProbe.ts";
import "./connect.css";

export type DesktopConnectViewProps = {
	pending: boolean;
	error?: ConnectError;
	onSubmit(input: ConnectInput): void;
	probe(origin: string): Promise<ProbeReply>;
	probeDelayMs?: number;
};

/** The longest string the desktop bridge accepts. */
const maxInputLength = 4096;

const failed = "Something went wrong. Try again.";

const connectErrors: Partial<Record<ConnectError, string>> = {
	"invalid-address":
		"Enter a server address like https://tasks.example.com, or paste a pairing link.",
	"https-required":
		"Use an https:// address. http:// is allowed for loopback addresses such as localhost.",
	"invalid-pairing-link":
		"That pairing link is incomplete. Copy it again from the setup page.",
	"pairing-rejected":
		"This pairing link is invalid, has expired, or has already been used. Issue a new one on the setup page.",
	"invalid-token": "That is not an access token. It starts with waw_dev_.",
	unauthorized:
		"This token is not valid on this server. It may have been revoked.",
	unreachable: "The server did not answer. Try again.",
};

/** The errors about the access token; every other one is about the address. */
const tokenErrors: ReadonlySet<ConnectError> = new Set<ConnectError>([
	"invalid-token",
	"unauthorized",
]);

const headingFont = `"${theme.font.heading}", system-ui, sans-serif`;

const columnStyle: React.CSSProperties = {
	display: "flex",
	flexDirection: "column",
	minWidth: 0,
	gap: theme.space.dialogPadding,
};

function probeBanner(
	state: ProbeState,
): Pick<BannerProps, "tone" | "title"> | null {
	switch (state.kind) {
		case "reachable":
			return {
				tone: "success",
				title: `Server reachable · API v${state.apiVersion}`,
			};
		case "unreachable":
			return { tone: "warning", title: "Can't reach the server" };
		case "failed":
			return { tone: "warning", title: failed };
		default:
			return null;
	}
}

export function DesktopConnectView({
	pending,
	error,
	onSubmit,
	probe,
	probeDelayMs,
}: DesktopConnectViewProps): React.JSX.Element {
	// What is typed, the token and the pairing link included, lives in this state only.
	const [address, setAddress] = useState("");
	const [token, setToken] = useState("");
	// The server the address named at the last token edit, if it named one.
	const [tokenOrigin, setTokenOrigin] = useState<string | null>(null);
	const status = probeBanner(useServerProbe(address, probe, probeDelayMs));

	const pairing = isPairingText(address);
	const input: ConnectInput = pairing
		? { kind: "pairing", link: address }
		: { kind: "manual", serverUrl: address, token };
	const entered = pairing ? [address] : [address, token];
	const blocked =
		pending ||
		entered.some(
			(value) => value.trim() === "" || value.length > maxInputLength,
		);

	const errorText = error ? (connectErrors[error] ?? failed) : undefined;
	const underToken = !pairing && error !== undefined && tokenErrors.has(error);

	const submit = () => {
		if (blocked) return;
		if (input.kind === "manual") setTokenOrigin(probeTarget(address));
		onSubmit(input);
	};

	const editToken = (value: string) => {
		setToken(value);
		setTokenOrigin(probeTarget(address));
	};

	// A token typed for one server is never offered to another.
	const editAddress = (value: string) => {
		setAddress(value);
		const target = probeTarget(value);
		const otherServer =
			tokenOrigin !== null && target !== null && target !== tokenOrigin;
		if (isPairingText(value) || otherServer) {
			setToken("");
			setTokenOrigin(null);
		}
	};

	return (
		<main
			className="waw-connect"
			style={{
				boxSizing: "border-box",
				columnGap: theme.space.mainBlock * 2,
				rowGap: theme.space.mainBlock,
				padding: `${theme.space.mainBlock}px ${theme.space.sheetPadding}px`,
				background: theme.color.bg,
				color: theme.color.ink,
				fontFamily: `${theme.font.body}, system-ui, sans-serif`,
			}}
		>
			<div style={columnStyle}>
				<Brand />
				<div style={{ ...columnStyle, gap: theme.space.swatchGap }}>
					<h1
						style={{
							margin: 0,
							fontFamily: headingFont,
							fontSize: theme.type.screen,
							fontWeight: theme.font.semibold,
						}}
					>
						Connect to your server
					</h1>
					<p
						style={{
							margin: 0,
							fontSize: theme.type.bodyMax,
							lineHeight: 1.5,
							color: theme.color.muted,
						}}
					>
						Your tasks live on a machine you control. Enter its address, or
						paste the pairing link from its setup page.
					</p>
				</div>
				{/* The main process judges the address, not the browser's URL check. */}
				<form
					noValidate
					onSubmit={(event) => {
						event.preventDefault();
						submit();
					}}
					style={{ ...columnStyle, gap: theme.space.overlayGap }}
				>
					<TextInput
						label="Server URL or pairing link"
						kind="url"
						value={address}
						onValueChange={editAddress}
						{...(errorText && !underToken ? { errorText } : {})}
					/>
					{pairing ? null : (
						<TextInput
							label="Access token"
							kind="token"
							value={token}
							onValueChange={editToken}
							{...(errorText && underToken ? { errorText } : {})}
						/>
					)}
					{status ? <Banner {...status} /> : null}
					{/* The form submits, on a click and on Enter alike. */}
					<Button
						type="submit"
						variant="primary"
						fullWidth
						label="Connect"
						disabled={blocked}
						onPress={() => {}}
					/>
				</form>
			</div>
			<NoServerPanel />
		</main>
	);
}
