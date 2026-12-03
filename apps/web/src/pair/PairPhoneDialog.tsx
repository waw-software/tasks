import { theme } from "@waw/design-tokens";
import { Dialog } from "../ui/Dialog.tsx";
import { Sheet } from "../ui/Sheet.tsx";
import { useViewportBelow } from "../ui/useViewportBelow.ts";
import { PairPhoneView } from "./PairPhoneView.tsx";
import type { Pairing } from "./usePairing.ts";

export type PairPhoneDialogProps = { pairing: Pairing };

export function PairPhoneDialog({
	pairing,
}: PairPhoneDialogProps): React.JSX.Element {
	const Surface = useViewportBelow(theme.size.sidebarFrom) ? Sheet : Dialog;

	const copy = () => {
		if (pairing.view) {
			// A refused write changes nothing; the link stays visible to select.
			void navigator.clipboard
				?.writeText(pairing.view.pairingLink)
				.catch(() => {});
		}
	};

	return (
		<Surface
			open={pairing.state !== "idle"}
			title="Pair a phone"
			onDismiss={() => pairing.clear()}
		>
			{pairing.state !== "idle" && (
				<PairPhoneView
					state={pairing.state}
					{...(pairing.view === undefined ? {} : { view: pairing.view })}
					{...(pairing.until === undefined ? {} : { until: pairing.until })}
					{...(pairing.error === undefined ? {} : { error: pairing.error })}
					onCopy={copy}
					onNewCode={() => void pairing.issue()}
				/>
			)}
		</Surface>
	);
}
