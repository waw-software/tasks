import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import type { LabelCountView, LabelView } from "@waw/api-contract/today";
import { afterEach, expect, test, vi } from "vitest";
import { TaskEditView } from "./TaskEditView.tsx";
import {
	DETAIL_TODAY,
	detailWith,
	galleryLabels,
	labelsNamed,
	weeklyReportDetail,
} from "./task-detail-fixtures.ts";

afterEach(cleanup);

const SAVE_ERROR = "Couldn't save. Check the connection and try again.";
const NEXT_LINE = "Next one appears after you complete this one: ";

type Detail = typeof weeklyReportDetail;

function renderEdit(
	over: {
		detail?: Detail;
		labels?: LabelCountView[];
		created?: LabelView | null;
	} = {},
) {
	const onDone = vi.fn();
	const onCancel = vi.fn();
	const onCreateLabel = vi.fn(
		async (_name: string): Promise<LabelView | null> => over.created ?? null,
	);
	render(
		<TaskEditView
			detail={over.detail ?? weeklyReportDetail}
			today={DETAIL_TODAY}
			labels={over.labels ?? galleryLabels}
			onDone={onDone}
			onCancel={onCancel}
			onCreateLabel={onCreateLabel}
		/>,
	);
	return { onDone, onCancel, onCreateLabel };
}

const button = (name: string | RegExp) =>
	screen.getByRole<HTMLButtonElement>("button", { name });
const radio = (name: string) => screen.getByRole("radio", { name });
const time = () => screen.getByLabelText<HTMLInputElement>("Time");

test("TaskEditView Done sends only the changed keys", () => {
	const { onDone, onCancel } = renderEdit();

	fireEvent.click(radio("P1"));
	fireEvent.click(button("Tue 24 Nov 2026"));
	fireEvent.click(button("Done"));

	expect(onDone).toHaveBeenCalledTimes(1);
	expect(onDone.mock.calls[0]?.[0]).toStrictEqual({
		dueDate: "2026-11-24",
		priority: 1,
	});
	expect(onCancel).not.toHaveBeenCalled();
});

test("✕ sends nothing", () => {
	const first = renderEdit();
	expect(
		screen.getByRole("heading", { level: 2, name: "Send the weekly report" }),
	).toBeDefined();
	fireEvent.click(radio("P4"));
	fireEvent.click(button("Close panel"));

	expect(first.onCancel).toHaveBeenCalledTimes(1);
	expect(first.onDone).not.toHaveBeenCalled();
	cleanup();

	const second = renderEdit();
	fireEvent.click(radio("P4"));
	fireEvent.keyDown(screen.getByRole("complementary"), { key: "Escape" });

	expect(second.onCancel).toHaveBeenCalledTimes(1);
	expect(second.onDone).not.toHaveBeenCalled();
});

test("Done without a change calls onCancel", () => {
	const { onDone, onCancel } = renderEdit();

	fireEvent.click(button("Done"));

	expect(onCancel).toHaveBeenCalledTimes(1);
	expect(onDone).not.toHaveBeenCalled();
});

test("REQ-002 AC-11 the time is set and cleared on its own", () => {
	const first = renderEdit();
	fireEvent.change(time(), { target: { value: "18:30" } });
	fireEvent.click(button("Done"));
	expect(first.onDone).toHaveBeenCalledTimes(1);
	expect(first.onDone.mock.calls[0]?.[0]).toStrictEqual({ dueTime: "18:30" });
	cleanup();

	const second = renderEdit();
	fireEvent.change(time(), { target: { value: "" } });
	fireEvent.click(button("Done"));
	expect(second.onDone).toHaveBeenCalledTimes(1);
	expect(second.onDone.mock.calls[0]?.[0]).toStrictEqual({ dueTime: null });
});

test("No date sends dueDate null and clears time and repeat", () => {
	const { onDone } = renderEdit();

	fireEvent.click(radio("No date"));
	fireEvent.click(button("Done"));

	expect(onDone).toHaveBeenCalledTimes(1);
	expect(onDone.mock.calls[0]?.[0]).toStrictEqual({
		dueDate: null,
		dueTime: null,
		recurrence: null,
	});
});

test("the Repeat row reads Every week on Monday and its picker sets the rule", () => {
	const { onDone } = renderEdit();

	expect(button(/^Repeat/).textContent).toContain("Every week on Monday");
	fireEvent.click(button(/^Repeat/));
	expect(
		screen.getByRole("heading", { level: 1, name: "Repeat" }),
	).toBeDefined();
	fireEvent.click(radio("Every day"));
	fireEvent.click(button("Done"));
	expect(button(/^Repeat/).textContent).toContain("Every day");
	fireEvent.click(button("Done"));

	expect(onDone).toHaveBeenCalledTimes(1);
	expect(onDone.mock.calls[0]?.[0]).toStrictEqual({
		recurrence: "FREQ=DAILY",
	});
});

test("REQ-003 the repeat line uses the saved next date only for the saved rule and date", () => {
	renderEdit({
		detail: detailWith({ ...weeklyReportDetail, nextDueDate: "2026-12-14" }),
	});

	fireEvent.click(button(/^Repeat/));
	expect(screen.getByText(`${NEXT_LINE}Mon 14 Dec, 10:00.`)).toBeDefined();
	fireEvent.click(button("Back"));

	fireEvent.click(button("Next month"));
	fireEvent.click(button("Tue 1 Dec 2026"));
	fireEvent.click(button(/^Repeat/));
	expect(screen.getByText(`${NEXT_LINE}Mon 7 Dec, 10:00.`)).toBeDefined();
});

test("label chips toggle and send names", () => {
	const { onDone } = renderEdit();

	expect(button("@waiting").getAttribute("aria-pressed")).toBe("true");
	expect(button("@money").getAttribute("aria-pressed")).toBe("false");
	fireEvent.click(button("@money"));
	expect(button("@money").getAttribute("aria-pressed")).toBe("true");
	fireEvent.click(button("Done"));

	expect(onDone).toHaveBeenCalledTimes(1);
	expect(onDone.mock.calls[0]?.[0]).toStrictEqual({
		labels: ["waiting", "money"],
	});
});

test("a new label is created, selected and sent", async () => {
	const { onDone, onCreateLabel } = renderEdit({
		created: {
			id: "00000000-0000-4000-8000-0000000000a5",
			name: "errands2",
			color: "green",
		},
	});

	fireEvent.click(button("New label"));
	fireEvent.change(
		screen.getByRole("searchbox", { name: "Find or create a label" }),
		{
			target: { value: "errands2" },
		},
	);
	await act(async () => {
		fireEvent.click(button("New label"));
	});
	fireEvent.click(button("Done"));

	expect(onCreateLabel).toHaveBeenCalledTimes(1);
	expect(onCreateLabel).toHaveBeenCalledWith("errands2");
	expect(
		(await screen.findByRole("button", { name: "@errands2" })).getAttribute(
			"aria-pressed",
		),
	).toBe("true");
	fireEvent.click(button("Done"));
	expect(onDone).toHaveBeenCalledTimes(1);
	expect(onDone.mock.calls[0]?.[0]).toStrictEqual({
		labels: ["waiting", "errands2"],
	});
});

test("the panel cannot be saved while a label is being created", async () => {
	let resolveCreate: (label: LabelView | null) => void = () => {};
	const onDone = vi.fn();
	const onCreateLabel = vi.fn(
		(_name: string) =>
			new Promise<LabelView | null>((resolve) => {
				resolveCreate = resolve;
			}),
	);
	render(
		<TaskEditView
			detail={weeklyReportDetail}
			today={DETAIL_TODAY}
			labels={galleryLabels}
			onDone={onDone}
			onCancel={vi.fn()}
			onCreateLabel={onCreateLabel}
		/>,
	);

	fireEvent.click(button("New label"));
	fireEvent.change(
		screen.getByRole("searchbox", { name: "Find or create a label" }),
		{ target: { value: "errands2" } },
	);
	await act(async () => {
		fireEvent.click(button("New label"));
	});
	expect(button("Done").disabled).toBe(true);

	await act(async () => {
		resolveCreate({
			id: "00000000-0000-4000-8000-0000000000a5",
			name: "errands2",
			color: "green",
		});
	});
	expect(button("Done").disabled).toBe(false);
	fireEvent.click(button("Done"));
	fireEvent.click(button("Done"));

	expect(onDone).toHaveBeenCalledTimes(1);
	expect(onDone.mock.calls[0]?.[0]).toStrictEqual({
		labels: ["waiting", "errands2"],
	});
});

test("New label keeps the due date and priority visible", () => {
	renderEdit();

	fireEvent.click(button("New label"));

	expect(radio("P2")).toBeDefined();
	expect(button("Mon 23 Nov 2026")).toBeDefined();
	expect(
		screen.getByRole("searchbox", { name: "Find or create a label" }),
	).toBeDefined();
	expect(screen.getAllByRole("button", { name: "Done" })).toHaveLength(1);
});

test("a failed create shows the save error", async () => {
	const { onCreateLabel } = renderEdit({ created: null });

	fireEvent.click(button("New label"));
	fireEvent.change(
		screen.getByRole("searchbox", { name: "Find or create a label" }),
		{
			target: { value: "errands2" },
		},
	);
	await act(async () => {
		fireEvent.click(button("New label"));
	});

	expect(onCreateLabel).toHaveBeenCalledWith("errands2");
	expect((await screen.findByRole("alert")).textContent).toContain(SAVE_ERROR);
});

test("with 20 labels the other chips are disabled", () => {
	const selected: LabelView[] = labelsNamed(20).map(({ id, name, color }) => ({
		id,
		name,
		color,
	}));
	renderEdit({
		detail: detailWith({ ...weeklyReportDetail, labels: selected }),
		labels: labelsNamed(21),
	});

	expect(button("@label21").disabled).toBe(true);
	expect(button("@label1").disabled).toBe(false);
});

test("no REMIND ME", () => {
	renderEdit();

	expect(screen.queryByText("REMIND ME")).toBeNull();
	expect(screen.queryByText(/Reminder/)).toBeNull();
	expect(screen.queryByLabelText(/Reminder/)).toBeNull();
});
