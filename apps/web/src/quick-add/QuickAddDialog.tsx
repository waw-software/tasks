import { theme } from "@waw/design-tokens";
import { useEffect, useRef } from "react";
import { Dialog } from "../ui/Dialog.tsx";
import { Sheet } from "../ui/Sheet.tsx";
import { useViewportBelow } from "../ui/useViewportBelow.ts";
import { QuickAddView } from "./QuickAddView.tsx";
import type { QuickAdd } from "./useQuickAdd.ts";

export type QuickAddDialogProps = { quickAdd: QuickAdd };

export function QuickAddDialog({
	quickAdd,
}: QuickAddDialogProps): React.JSX.Element {
	const Surface = useViewportBelow(theme.size.sidebarFrom) ? Sheet : Dialog;
	const body = useRef<HTMLDivElement>(null);
	const { open, focusRequest } = quickAdd;

	useEffect(() => {
		// Every show() raises focusRequest, also while the dialog is already open.
		if (open && focusRequest > 0) {
			body.current?.querySelector("textarea")?.focus();
		}
	}, [open, focusRequest]);

	return (
		<Surface
			open={open}
			title="New task"
			onDismiss={() => quickAdd.view.onCancel()}
		>
			<div ref={body}>
				<QuickAddView {...quickAdd.view} />
			</div>
		</Surface>
	);
}
