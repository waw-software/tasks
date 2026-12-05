import type { ManualFields } from "@waw/api-contract/today";
import { useState } from "react";
import { DuePicker, dayText } from "../quick-add/DuePicker";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";

export type DateSheetProps = {
	open: boolean;
	today: string;
	dueDate: string | null;
	dueTime: string | null;
	ruleText: string;
	onRepeat(date: string | null, time: string | null): void;
	onSet(date: string | null, time: string | null): void;
	onClose(): void;
};

function initialManual(
	dueDate: string | null,
	dueTime: string | null,
): ManualFields {
	const manual: ManualFields = {};
	if (dueDate !== null) manual.dueDate = dueDate;
	if (dueTime !== null) manual.dueTime = dueTime;
	return manual;
}

export function DateSheet({
	open,
	today,
	dueDate,
	dueTime,
	ruleText,
	onRepeat,
	onSet,
	onClose,
}: DateSheetProps) {
	const [manual, setManual] = useState<ManualFields>(() =>
		initialManual(dueDate, dueTime),
	);
	const [month, setMonth] = useState(() => (dueDate ?? today).slice(0, 7));
	const [timeInvalid, setTimeInvalid] = useState(false);
	const [wasOpen, setWasOpen] = useState(open);
	// Each opening starts from the given date, not from an edit that was cancelled.
	if (open !== wasOpen) {
		setWasOpen(open);
		if (open) {
			setManual(initialManual(dueDate, dueTime));
			setMonth((dueDate ?? today).slice(0, 7));
			setTimeInvalid(false);
		}
	}

	const draftDate =
		manual.dueDate === undefined || manual.dueDate === "none"
			? null
			: manual.dueDate;
	const draftTime =
		manual.dueTime === undefined || manual.dueTime === "none"
			? null
			: manual.dueTime;

	const change = (next: ManualFields) => {
		if (next.dueDate === "none") {
			onSet(null, null);
			return;
		}
		setManual(next);
	};

	return (
		<Sheet
			open={open}
			title="Due date"
			onDismiss={() => onClose()}
			footer={
				draftDate === null ? (
					<Button
						variant="primary"
						fullWidth
						disabled
						label="Pick a date"
						onPress={() => {}}
					/>
				) : (
					<Button
						variant="primary"
						fullWidth
						disabled={timeInvalid}
						label={`Set for ${dayText(draftDate, today)}`}
						onPress={() => onSet(draftDate, draftTime)}
					/>
				)
			}
		>
			<DuePicker
				today={today}
				manual={manual}
				parsedDate={false}
				parsedTime={null}
				showTime
				showHeading={false}
				calendar={{ month, onMonthChange: setMonth }}
				repeat={{
					text: ruleText,
					onOpen: () => onRepeat(draftDate, draftTime),
				}}
				onManualChange={change}
				onTimeInvalidChange={setTimeInvalid}
			/>
		</Sheet>
	);
}
