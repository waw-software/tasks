import { theme } from "@waw/design-tokens";
import { CodeBlock } from "./UpdateServer.tsx";

const stepMarkSize = 28;

const steps = [
	{
		title: "Deploy the server",
		text: "Download the compose file and start it on your machine, or deploy it from Coolify.",
	},
	{
		title: "Open its setup page",
		text: "The server shows its address, a token and a pairing link.",
	},
	{
		title: "Paste them here",
		text: "The phone app pairs by scanning the QR code on the same page.",
	},
];

const columnStyle: React.CSSProperties = {
	display: "flex",
	flexDirection: "column",
	minWidth: 0,
};

/** How to get a server, beside the desktop Connect form. */
export function NoServerPanel(): React.JSX.Element {
	return (
		<aside
			style={{
				...columnStyle,
				gap: theme.space.overlayGap,
				padding: theme.space.detailPadding,
				borderRadius: theme.radius.overlayMax,
				background: theme.color.surface,
			}}
		>
			<h2
				style={{
					margin: 0,
					fontFamily: `"${theme.font.heading}", system-ui, sans-serif`,
					fontSize: theme.type.sectionMin,
					fontWeight: theme.font.semibold,
				}}
			>
				No server yet?
			</h2>
			<ol
				style={{
					...columnStyle,
					gap: theme.space.overlayGap,
					margin: 0,
					padding: 0,
					listStyle: "none",
				}}
			>
				{steps.map((step, index) => (
					<li
						key={step.title}
						style={{ display: "flex", gap: theme.space.optionInline }}
					>
						<span
							aria-hidden="true"
							style={{
								display: "flex",
								flexShrink: 0,
								alignItems: "center",
								justifyContent: "center",
								width: stepMarkSize,
								height: stepMarkSize,
								borderRadius: theme.radius.pill,
								background: theme.color.ink,
								color: theme.color.bg,
								fontSize: theme.type.meta,
								fontWeight: theme.font.semibold,
							}}
						>
							{index + 1}
						</span>
						<div style={{ ...columnStyle, gap: theme.space.segmentIconGap }}>
							<span
								style={{
									fontSize: theme.type.bodyMin,
									fontWeight: theme.font.semibold,
								}}
							>
								{step.title}
							</span>
							<span
								style={{
									fontSize: theme.type.controlSupport,
									lineHeight: 1.5,
									color: theme.color["ink-2"],
								}}
							>
								{step.text}
							</span>
						</div>
					</li>
				))}
			</ol>
			<CodeBlock code="docker compose up -d" />
		</aside>
	);
}
