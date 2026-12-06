// First, so the probe wraps react-native before anything below loads it.
import "../test-support/react-native-reads";
import { fireEvent, render, screen } from "@testing-library/react-native";
import type { SearchDraft } from "@waw/api-contract/today";
import { navLabels, navList } from "../today/today-fixtures";
import { ChipSheet } from "./ChipSheet";
import { HOME_ID } from "./search-fixtures";

const emptyDraft: SearchDraft = { text: "", conditions: {} };
const homeDraft: SearchDraft = { text: "", conditions: { project: HOME_ID } };

test("REQ-004 AC-19 Any clears and a value sets the chip", async () => {
	const onChoose = jest.fn();
	const onClose = jest.fn();
	const view = await render(
		<ChipSheet
			kind="project"
			draft={homeDraft}
			list={navList}
			labels={navLabels}
			onChoose={onChoose}
			onClose={onClose}
		/>,
	);

	await fireEvent.press(screen.getByRole("radio", { name: "Any" }));
	expect(onChoose).toHaveBeenLastCalledWith("project", null);
	expect(onClose).toHaveBeenCalledTimes(1);

	await fireEvent.press(screen.getByRole("radio", { name: "Home" }));
	expect(onChoose).toHaveBeenLastCalledWith("project", HOME_ID);
	expect(onClose).toHaveBeenCalledTimes(2);

	await view.rerender(
		<ChipSheet
			kind="priority"
			draft={emptyDraft}
			list={navList}
			labels={navLabels}
			onChoose={onChoose}
			onClose={onClose}
		/>,
	);
	await fireEvent.press(screen.getByRole("radio", { name: "Priority 1 or 2" }));
	expect(onChoose).toHaveBeenLastCalledWith("priority", "p1-p2");
});

test("REQ-004 the chosen value is ticked (accessibilityState selected) on reopening", async () => {
	const props = {
		kind: "project",
		list: navList,
		labels: navLabels,
		onChoose: jest.fn(),
		onClose: jest.fn(),
	} as const;
	const view = await render(<ChipSheet {...props} draft={homeDraft} />);

	const radios = screen.getAllByRole("radio");
	expect(radios[0]).toHaveAccessibleName("Any");
	expect(radios[1]).toHaveAccessibleName("Inbox");
	expect(
		screen.getByRole("radio", { name: "Home" }).props.accessibilityState,
	).toMatchObject({ selected: true });
	expect(
		screen.getByRole("radio", { name: "Any" }).props.accessibilityState,
	).toMatchObject({ selected: false });
	expect(
		screen.getByRole("radio", { name: "Inbox" }).props.accessibilityState,
	).toMatchObject({ selected: false });
	// A sub-project shows its parent as the detail.
	expect(screen.getByRole("radio", { name: "Bills, Home" })).toBeOnTheScreen();

	await view.rerender(<ChipSheet {...props} draft={emptyDraft} />);

	expect(
		screen.getByRole("radio", { name: "Any" }).props.accessibilityState,
	).toMatchObject({ selected: true });
	expect(
		screen.getByRole("radio", { name: "Home" }).props.accessibilityState,
	).toMatchObject({ selected: false });
});
