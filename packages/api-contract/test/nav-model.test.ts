import { describe, expect, it } from "vitest";
import {
	archivedRows,
	breadcrumbText,
	deleteLabelConfirm,
	deleteProjectConfirm,
	deleteSectionConfirm,
	inboxHeader,
	moveRows,
	parentOptions,
	projectGroups,
	projectRows,
} from "../src/nav-model.js";
import type {
	ProjectListView,
	ProjectSectionView,
	ProjectTasksView,
	ProjectView,
	SectionView,
} from "../src/projects-client.js";
import type { TaskView } from "../src/today-client.js";

type ProjectExtra = Partial<
	Pick<ProjectView, "parentId" | "pinned" | "archivedAt" | "openTasks">
>;

function p(
	id: string,
	name: string,
	color: ProjectView["color"],
	extra: ProjectExtra,
	createdAt: string,
): ProjectView {
	return {
		id,
		name,
		color,
		parentId: null,
		pinned: false,
		archivedAt: null,
		openTasks: 0,
		createdAt,
		...extra,
	};
}

const ARCHIVED = "2026-11-20T09:00:00.000Z";

const LIST: ProjectListView = {
	projects: [
		p("home", "Home", "red", { openTasks: 7 }, "2026-11-01T09:00:00.000Z"),
		p(
			"utilities",
			"Utilities",
			"blue",
			{ parentId: "home", openTasks: 2 },
			"2026-11-02T09:00:00.000Z",
		),
		p(
			"work",
			"Work",
			"green",
			{ pinned: true, openTasks: 3 },
			"2026-11-03T09:00:00.000Z",
		),
		p(
			"clients",
			"Clients",
			"amber",
			{ parentId: "work", openTasks: 1 },
			"2026-11-04T09:00:00.000Z",
		),
		p(
			"old",
			"Old",
			"violet",
			{ archivedAt: ARCHIVED },
			"2026-11-05T09:00:00.000Z",
		),
		p(
			"oldsub",
			"Old sub",
			"black",
			{ parentId: "old", archivedAt: ARCHIVED },
			"2026-11-06T09:00:00.000Z",
		),
		p("garden", "Garden", "red", {}, "2026-11-07T09:00:00.000Z"),
		p(
			"taxes",
			"Taxes",
			"blue",
			{ parentId: "home", archivedAt: ARCHIVED },
			"2026-11-08T09:00:00.000Z",
		),
		p(
			"car",
			"Car",
			"green",
			{ parentId: "home", pinned: true },
			"2026-11-09T09:00:00.000Z",
		),
	],
	counts: { inbox: 3, today: 2 },
};

const EMPTY: ProjectListView = { projects: [], counts: { inbox: 0, today: 0 } };

describe("projectRows", () => {
	it("REQ-004 AC-20 projectRows: pinned first, then creation order, sub-projects indented under their parent, archived excluded", () => {
		expect(projectRows(LIST)).toStrictEqual([
			{
				id: "work",
				name: "Work",
				color: "green",
				count: 3,
				depth: 0,
				pinned: true,
			},
			{
				id: "clients",
				name: "Clients",
				color: "amber",
				count: 1,
				depth: 1,
				pinned: false,
			},
			{
				id: "home",
				name: "Home",
				color: "red",
				count: 7,
				depth: 0,
				pinned: false,
			},
			{
				id: "utilities",
				name: "Utilities",
				color: "blue",
				count: 2,
				depth: 1,
				pinned: false,
			},
			{
				id: "car",
				name: "Car",
				color: "green",
				count: 0,
				depth: 1,
				pinned: true,
			},
			{
				id: "garden",
				name: "Garden",
				color: "red",
				count: 0,
				depth: 0,
				pinned: false,
			},
		]);
	});

	it("projectRows of an empty list is empty", () => {
		expect(projectRows(EMPTY)).toStrictEqual([]);
	});
});

describe("archivedRows", () => {
	it("archivedRows lists archived projects with their sub-projects", () => {
		expect(archivedRows(LIST)).toStrictEqual([
			{
				id: "old",
				name: "Old",
				color: "violet",
				count: 0,
				depth: 0,
				pinned: false,
			},
			{
				id: "oldsub",
				name: "Old sub",
				color: "black",
				count: 0,
				depth: 1,
				pinned: false,
			},
			{
				id: "taxes",
				name: "Taxes",
				color: "blue",
				count: 0,
				depth: 0,
				pinned: false,
			},
		]);
	});

	it("archivedRows shows a live sub-project of an archived project under it, and projectRows does not", () => {
		const stray = p(
			"stray",
			"Stray",
			"amber",
			{ parentId: "old", openTasks: 4 },
			"2026-11-12T09:00:00.000Z",
		);
		const list: ProjectListView = {
			projects: [...LIST.projects, stray],
			counts: LIST.counts,
		};
		expect(archivedRows(list)).toStrictEqual([
			{
				id: "old",
				name: "Old",
				color: "violet",
				count: 0,
				depth: 0,
				pinned: false,
			},
			{
				id: "oldsub",
				name: "Old sub",
				color: "black",
				count: 0,
				depth: 1,
				pinned: false,
			},
			{
				id: "stray",
				name: "Stray",
				color: "amber",
				count: 4,
				depth: 1,
				pinned: false,
			},
			{
				id: "taxes",
				name: "Taxes",
				color: "blue",
				count: 0,
				depth: 0,
				pinned: false,
			},
		]);
		expect(projectRows(list).map((row) => row.id)).toStrictEqual([
			"work",
			"clients",
			"home",
			"utilities",
			"car",
			"garden",
		]);
	});

	it("archivedRows is empty without archived projects", () => {
		expect(archivedRows(EMPTY)).toStrictEqual([]);
		expect(
			archivedRows({
				projects: [p("a", "A", "red", {}, "2026-11-01T09:00:00.000Z")],
				counts: { inbox: 0, today: 0 },
			}),
		).toStrictEqual([]);
	});
});

const SECTIONS: SectionView[] = [
	{
		id: "s-a",
		projectId: "home",
		name: "Errands",
		createdAt: "2026-11-11T09:00:00.000Z",
	},
	{
		id: "s-b",
		projectId: "home",
		name: "Bills",
		createdAt: "2026-11-10T09:00:00.000Z",
	},
	{
		id: "s-c",
		projectId: "work",
		name: "Q1",
		createdAt: "2026-11-12T09:00:00.000Z",
	},
	{
		id: "s-d",
		projectId: "old",
		name: "Archive",
		createdAt: "2026-11-13T09:00:00.000Z",
	},
];

describe("moveRows", () => {
	it("REQ-002 AC-12 moveRows: Inbox, projects with sub-projects indented, loaded sections below their project, no archived, missing sections simply absent", () => {
		expect(moveRows(LIST, SECTIONS)).toStrictEqual([
			{ kind: "inbox" },
			{ kind: "project", id: "work", name: "Work", color: "green", depth: 0 },
			{ kind: "section", id: "s-c", projectId: "work", name: "Q1" },
			{
				kind: "project",
				id: "clients",
				name: "Clients",
				color: "amber",
				depth: 1,
			},
			{ kind: "project", id: "home", name: "Home", color: "red", depth: 0 },
			{ kind: "section", id: "s-b", projectId: "home", name: "Bills" },
			{ kind: "section", id: "s-a", projectId: "home", name: "Errands" },
			{
				kind: "project",
				id: "utilities",
				name: "Utilities",
				color: "blue",
				depth: 1,
			},
			{ kind: "project", id: "car", name: "Car", color: "green", depth: 1 },
			{
				kind: "project",
				id: "garden",
				name: "Garden",
				color: "red",
				depth: 0,
			},
		]);
	});

	it("moveRows without sections has no section rows", () => {
		expect(moveRows(LIST, [])).toStrictEqual([
			{ kind: "inbox" },
			{ kind: "project", id: "work", name: "Work", color: "green", depth: 0 },
			{
				kind: "project",
				id: "clients",
				name: "Clients",
				color: "amber",
				depth: 1,
			},
			{ kind: "project", id: "home", name: "Home", color: "red", depth: 0 },
			{
				kind: "project",
				id: "utilities",
				name: "Utilities",
				color: "blue",
				depth: 1,
			},
			{ kind: "project", id: "car", name: "Car", color: "green", depth: 1 },
			{
				kind: "project",
				id: "garden",
				name: "Garden",
				color: "red",
				depth: 0,
			},
		]);
	});

	it("moveRows of an empty list is only Inbox", () => {
		expect(moveRows(EMPTY, [])).toStrictEqual([{ kind: "inbox" }]);
	});
});

describe("parentOptions", () => {
	it("parentOptions: live top-level except itself; empty for a project with sub-projects", () => {
		expect(parentOptions(LIST, null)).toStrictEqual([
			{ id: "work", name: "Work" },
			{ id: "home", name: "Home" },
			{ id: "garden", name: "Garden" },
		]);
		expect(parentOptions(LIST, "garden")).toStrictEqual([
			{ id: "work", name: "Work" },
			{ id: "home", name: "Home" },
		]);
		expect(parentOptions(LIST, "clients")).toStrictEqual([
			{ id: "work", name: "Work" },
			{ id: "home", name: "Home" },
			{ id: "garden", name: "Garden" },
		]);
		expect(parentOptions(LIST, "home")).toStrictEqual([]);
		expect(parentOptions(LIST, "work")).toStrictEqual([]);
	});

	it("parentOptions of a top-level project whose only sub-project is archived is empty", () => {
		const list: ProjectListView = {
			projects: [
				p("solo", "Solo", "red", {}, "2026-11-01T09:00:00.000Z"),
				p(
					"gone",
					"Gone",
					"blue",
					{ parentId: "solo", archivedAt: ARCHIVED },
					"2026-11-02T09:00:00.000Z",
				),
				p("other", "Other", "green", {}, "2026-11-03T09:00:00.000Z"),
			],
			counts: { inbox: 0, today: 0 },
		};
		expect(parentOptions(list, "solo")).toStrictEqual([]);
	});
});

describe("deleteProjectConfirm", () => {
	it.each([
		[
			{ tasks: 7, sections: 3, subProjects: 1 },
			"Delete “Home”? Its 7 tasks, 3 sections and 1 sub-project will be deleted.",
		],
		[
			{ tasks: 5, sections: 2, subProjects: 1 },
			"Delete “Home”? Its 5 tasks, 2 sections and 1 sub-project will be deleted.",
		],
		[
			{ tasks: 1, sections: 1, subProjects: 2 },
			"Delete “Home”? Its 1 task, 1 section and 2 sub-projects will be deleted.",
		],
		[
			{ tasks: 7, sections: 0, subProjects: 0 },
			"Delete “Home”? Its 7 tasks will be deleted.",
		],
		[
			{ tasks: 0, sections: 3, subProjects: 0 },
			"Delete “Home”? Its 3 sections will be deleted.",
		],
		[
			{ tasks: 0, sections: 0, subProjects: 1 },
			"Delete “Home”? Its 1 sub-project will be deleted.",
		],
		[
			{ tasks: 2, sections: 0, subProjects: 3 },
			"Delete “Home”? Its 2 tasks and 3 sub-projects will be deleted.",
		],
		[{ tasks: 0, sections: 0, subProjects: 0 }, "Delete “Home”?"],
		[null, "Delete “Home”?"],
	])("REQ-002 deleteProjectConfirm(name, counts) %j", (counts, expected) => {
		expect(deleteProjectConfirm("Home", counts)).toBe(expected);
	});
});

describe("deleteSectionConfirm", () => {
	it.each([
		[2, "Delete section “Bills”? Its 2 tasks will be deleted."],
		[1, "Delete section “Bills”? Its 1 task will be deleted."],
		[0, "Delete section “Bills”?"],
	])("deleteSectionConfirm('Bills', %d)", (tasks, expected) => {
		expect(deleteSectionConfirm("Bills", tasks)).toBe(expected);
	});
});

describe("deleteLabelConfirm", () => {
	it.each([
		[6, "Delete @money? It is removed from 6 tasks; the tasks stay."],
		[1, "Delete @money? It is removed from 1 task; the task stays."],
		[0, "Delete @money?"],
	])(
		"REQ-002 deleteLabelConfirm uses the given tasks count (Q13 copy) %d",
		(tasks, expected) => {
			expect(deleteLabelConfirm("money", tasks)).toBe(expected);
		},
	);
});

describe("breadcrumbText", () => {
	it("breadcrumbText: Inbox, Home, Home / Bills", () => {
		const home = { id: "home", name: "Home", color: "red" } as const;
		expect(breadcrumbText(null, null)).toBe("Inbox");
		expect(breadcrumbText(home, null)).toBe("Home");
		expect(breadcrumbText(home, { name: "Bills" })).toBe("Home / Bills");
	});
});

function task(id: string, sectionId?: string | null): TaskView {
	const base: TaskView = {
		id,
		title: `Task ${id}`,
		priority: 4,
		dueDate: null,
		dueTime: null,
		recurrence: null,
		completedAt: null,
		createdAt: "2026-11-15T09:00:00.000Z",
	};
	return sectionId === undefined ? base : { ...base, sectionId };
}

const ERRANDS: ProjectSectionView = {
	...(SECTIONS[0] as SectionView),
	tasks: 0,
};
const BILLS: ProjectSectionView = {
	...(SECTIONS[1] as SectionView),
	tasks: 0,
};
const EMPTY_SECTION: ProjectSectionView = {
	id: "s-e",
	projectId: "home",
	name: "Empty",
	createdAt: "2026-11-12T09:00:00.000Z",
	tasks: 0,
};

function view(
	sections: ProjectSectionView[],
	tasks: TaskView[],
	completed: TaskView[] = [],
): ProjectTasksView {
	return {
		project: LIST.projects[0] as ProjectView,
		sections,
		tasks,
		count: tasks.length,
		completed: { tasks: completed, count: completed.length },
	};
}

describe("projectGroups", () => {
	it("REQ-002 AC-07 projectGroups: sections in order, No section last only with sections, server order inside", () => {
		const t1 = task("t1", "s-b");
		const t2 = task("t2", null);
		const t3 = task("t3", "s-a");
		const t4 = task("t4", "s-b");
		const t5 = task("t5", "s-gone");
		const t6 = task("t6");
		const done = task("done", "s-a");
		const groups = projectGroups(
			view([ERRANDS, BILLS, EMPTY_SECTION], [t1, t2, t3, t4, t5, t6], [done]),
		);
		expect(groups).toStrictEqual([
			{ section: BILLS, title: "Bills", tasks: [t1, t4] },
			{ section: ERRANDS, title: "Errands", tasks: [t3] },
			{ section: EMPTY_SECTION, title: "Empty", tasks: [] },
			{ section: null, title: "No section", tasks: [t2, t5, t6] },
		]);
	});

	it("projectGroups with sections but no unsectioned task ends with an empty No section group", () => {
		const t1 = task("t1", "s-a");
		expect(projectGroups(view([ERRANDS], [t1]))).toStrictEqual([
			{ section: ERRANDS, title: "Errands", tasks: [t1] },
			{ section: null, title: "No section", tasks: [] },
		]);
	});

	it("projectGroups without sections is one untitled group in server order", () => {
		const t1 = task("t1", null);
		const t2 = task("t2");
		expect(projectGroups(view([], [t1, t2]))).toStrictEqual([
			{ section: null, title: "", tasks: [t1, t2] },
		]);
	});
});

describe("section order tie-breaker", () => {
	const ZED: ProjectSectionView = {
		id: "s-z",
		projectId: "home",
		name: "Zed",
		createdAt: "2026-11-10T09:00:00.000Z",
		tasks: 0,
	};
	const YARD: ProjectSectionView = {
		id: "s-y",
		projectId: "home",
		name: "Yard",
		createdAt: "2026-11-10T09:00:00.000Z",
		tasks: 0,
	};

	it("moveRows and projectGroups order sections with the same createdAt by id", () => {
		expect(moveRows(LIST, [ZED, YARD])).toStrictEqual([
			{ kind: "inbox" },
			{ kind: "project", id: "work", name: "Work", color: "green", depth: 0 },
			{
				kind: "project",
				id: "clients",
				name: "Clients",
				color: "amber",
				depth: 1,
			},
			{ kind: "project", id: "home", name: "Home", color: "red", depth: 0 },
			{ kind: "section", id: "s-y", projectId: "home", name: "Yard" },
			{ kind: "section", id: "s-z", projectId: "home", name: "Zed" },
			{
				kind: "project",
				id: "utilities",
				name: "Utilities",
				color: "blue",
				depth: 1,
			},
			{ kind: "project", id: "car", name: "Car", color: "green", depth: 1 },
			{
				kind: "project",
				id: "garden",
				name: "Garden",
				color: "red",
				depth: 0,
			},
		]);
		const inZed = task("t1", "s-z");
		const inYard = task("t2", "s-y");
		expect(projectGroups(view([ZED, YARD], [inZed, inYard]))).toStrictEqual([
			{ section: YARD, title: "Yard", tasks: [inYard] },
			{ section: ZED, title: "Zed", tasks: [inZed] },
			{ section: null, title: "No section", tasks: [] },
		]);
	});
});

describe("inboxHeader", () => {
	it.each([
		[3, "3 to sort"],
		[1, "1 to sort"],
		[0, "0 to sort"],
	])("inboxHeader %d to sort", (count, expected) => {
		expect(inboxHeader(count)).toBe(expected);
	});
});
