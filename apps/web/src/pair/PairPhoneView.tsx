// Stub for the tests slice of M6 P19; the implementation replaces it.
import type { PairingView } from "@waw/api-contract/connect";
import type { PairingState } from "./usePairing.ts";

export type PairPhoneViewProps = {
	state: Exclude<PairingState, "idle">;
	view?: PairingView;
	until?: string;
	error?: string;
	onCopy(): void;
	onNewCode(): void;
};

export function PairPhoneView(_props: PairPhoneViewProps): React.JSX.Element {
	return <></>;
}
