import { act, renderHook, waitFor } from "@testing-library/react";
import type {
	ConnectResult,
	ProjectsBridge,
	TasksBridge,
} from "@waw/api-contract/connect";
import type { ProjectTasksView } from "@waw/api-contract/today";
import { afterEach, expect, test, vi } from "vitest";
import {
	homeTasksFixture,
	plainTasksFixture,
	SECTION_IDS,
} from "../task-detail/task-detail-fixtures.ts";
import { SAVE_ERROR_TEXT } from "../task-detail/useTaskDetail.ts";
import { PROJECT_IDS } from "../today/today-fixtures.ts";
import {
	listScheduleText,
	SECTION_LIMIT_TEXT,
	SECTION_NAME_TAKEN_TEXT,
	sectionDeleteCount,
	sectionErrorText,
	useProjectView,
} from "./useProjectView.ts";

afterEach(() => {
	vi.restoreAllMocks();
});

function ok<T>(value: T): ConnectResult<T> {
	return { ok: true, value };
}

const unscripted = () => Promise.reject(new Error("unscripted"));

function fakeProjects(extra: Partial<ProjectsBridge>): ProjectsBridge {
	return {
		list: unscripted,
		sections: unscripted,
		tasks: unscripted,
		cascade: unscripted,
		inbox: unscripted,
		create: unscripted,
		update: unscripted,
		remove: unscripted,
		createSection: unscripted,
		renameSection: unscripted,
		removeSection: unscripted,
		move: unscripted,
		updateLabel: unscripted,
		removeLabel: unscripted,
		...extra,
	};
}

const never = () => new Promise<never>(() => {});

const fakeTasks: TasksBridge = {
	today: never,
	setCompleted: never,
	parse: never,
	cancelParse: async () => {},
	create: never,
};

function options(
	projects: ProjectsBridge,
	extra: { id?: string; onUnauthorized?: () => Promise<void> } = {},
) {
	return {
		id: extra.id ?? PROJECT_IDS.home,
		projects,
		tasks: fakeTasks,
		today: () => "2026-11-22",
		onChanged: vi.fn(),
		onUnauthorized: extra.onUnauthorized ?? (async () => {}),
	};
}

test("REQ-002 AC-07 loads the project and groups it with projectGroups", async () => {
	const tasks = vi.fn<ProjectsBridge["tasks"]>(async () =>
		ok(homeTasksFixture),
	);
	const { result } = renderHook(() =>
		useProjectView(options(fakeProjects({ tasks }))),
	);

	expect(result.current.state).toEqual({ status: "loading" });
	await waitFor(() => expect(result.current.state.status).toBe("ready"));

	const state = result.current.state;
	if (state.status !== "ready") throw new Error("not ready");
	expect(state.view).toEqual(homeTasksFixture);
	expect(state.groups.map((group) => group.title)).toEqual([
		"Bills",
		"Repairs",
		"No section",
	]);
	expect(tasks).toHaveBeenCalledWith(PROJECT_IDS.home);
});

test("a write reloads the project and calls onChanged, also after a failure", async () => {
	const tasks = vi.fn<ProjectsBridge["tasks"]>(async () =>
		ok(homeTasksFixture),
	);
	const renameSection = vi
		.fn<ProjectsBridge["renameSection"]>()
		.mockResolvedValueOnce(
			ok({
				id: SECTION_IDS.bills,
				projectId: PROJECT_IDS.home,
				name: "Invoices",
				createdAt: "2026-10-10T08:00:00.000Z",
			}),
		)
		.mockResolvedValueOnce({ ok: false, error: "unreachable" });
	const o = options(fakeProjects({ tasks, renameSection }));
	const { result } = renderHook(() => useProjectView(o));
	await waitFor(() => expect(result.current.state.status).toBe("ready"));
	expect(tasks).toHaveBeenCalledTimes(1);

	let first: string | null = "unset";
	await act(async () => {
		first = await result.current.renameSection(SECTION_IDS.bills, "Invoices");
	});

	expect(first).toBeNull();
	expect(renameSection).toHaveBeenCalledWith(SECTION_IDS.bills, "Invoices");
	await waitFor(() => expect(tasks).toHaveBeenCalledTimes(2));
	expect(o.onChanged).toHaveBeenCalledTimes(1);

	let second: string | null = null;
	await act(async () => {
		second = await result.current.renameSection(SECTION_IDS.bills, "Again");
	});

	expect(second).toBe(SAVE_ERROR_TEXT);
	await waitFor(() => expect(tasks).toHaveBeenCalledTimes(3));
	expect(o.onChanged).toHaveBeenCalledTimes(2);
});

test("an unauthorized load calls onUnauthorized; a load error calls onChanged", async () => {
	const unauthorized = vi.fn(async () => {});
	const first = options(
		fakeProjects({ tasks: async () => ({ ok: false, error: "unauthorized" }) }),
		{ onUnauthorized: unauthorized },
	);
	const a = renderHook(() => useProjectView(first));

	await waitFor(() => expect(unauthorized).toHaveBeenCalledTimes(1));
	await waitFor(() => expect(a.result.current.state.status).toBe("error"));

	const second = options(
		fakeProjects({ tasks: async () => ({ ok: false, error: "unreachable" }) }),
	);
	const b = renderHook(() => useProjectView(second));

	await waitFor(() => expect(b.result.current.state.status).toBe("error"));
	expect(second.onChanged).toHaveBeenCalledTimes(1);
});

test("a reply for a previous id is ignored", async () => {
	const replies = new Map<
		string,
		(r: ConnectResult<ProjectTasksView>) => void
	>();
	const tasks = vi.fn<ProjectsBridge["tasks"]>(
		(id) =>
			new Promise((resolve) => {
				replies.set(id, resolve);
			}),
	);
	const projects = fakeProjects({ tasks });
	const { result, rerender } = renderHook(
		(props: { id: string }) =>
			useProjectView({ ...options(projects), id: props.id }),
		{ initialProps: { id: PROJECT_IDS.home } },
	);

	rerender({ id: PROJECT_IDS.work });
	await waitFor(() => expect(replies.has(PROJECT_IDS.work)).toBe(true));
	await act(async () => {
		replies.get(PROJECT_IDS.work)?.(ok(plainTasksFixture));
	});
	await waitFor(() => expect(result.current.state.status).toBe("ready"));
	await act(async () => {
		replies.get(PROJECT_IDS.home)?.(ok(homeTasksFixture));
	});

	const state = result.current.state;
	if (state.status !== "ready") throw new Error("not ready");
	expect(state.view.project.name).toBe("Work");
});

test("sectionDeleteCount is the server's count of the section", () => {
	expect(sectionDeleteCount(homeTasksFixture, SECTION_IDS.bills)).toBe(4);
	expect(sectionDeleteCount(homeTasksFixture, SECTION_IDS.repairs)).toBe(2);
	expect(
		sectionDeleteCount(
			homeTasksFixture,
			"00000000-0000-4000-8000-0000000000ff",
		),
	).toBe(0);
});

test("sectionErrorText and listScheduleText", () => {
	expect(sectionErrorText("name-taken")).toBe(SECTION_NAME_TAKEN_TEXT);
	expect(SECTION_NAME_TAKEN_TEXT).toBe("A section with this name exists");
	expect(sectionErrorText("limit-reached")).toBe(SECTION_LIMIT_TEXT);
	expect(SECTION_LIMIT_TEXT).toBe("A project can have at most 200 sections.");
	expect(sectionErrorText("conflict")).toBe(SAVE_ERROR_TEXT);

	const [payRent, electricity, tap] = homeTasksFixture.tasks;
	if (!payRent || !electricity || !tap) throw new Error("fixture changed");
	expect(listScheduleText(tap, "2026-11-22")).toBe("No date");
	expect(listScheduleText(payRent, "2026-11-22")).toBe("Today 09:00");
	expect(listScheduleText(electricity, "2026-11-20")).toBe("Mon 23 Nov");
});
