import { SegmentedChoice } from "../ui/SegmentedChoice";

export type PriorityPickerProps = {
	priority: 1 | 2 | 3 | 4 | undefined;
	onPriorityChange: (priority: 1 | 2 | 3 | 4) => void;
};

const options = ([1, 2, 3, 4] as const).map((priority) => ({
	value: priority,
	label: `P${priority}`,
	priority,
}));

export function PriorityPicker({
	priority,
	onPriorityChange,
}: PriorityPickerProps) {
	return (
		<SegmentedChoice<1 | 2 | 3 | 4>
			label="Priority"
			options={options}
			value={priority ?? null}
			onValueChange={onPriorityChange}
			helperText="P1 tasks rise to the top of Today. P4 is the default."
		/>
	);
}
