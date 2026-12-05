// The navigation model of every app: sidebar rows, move targets, confirm copy and project groups. Pure, no TypeBox, no platform types.
import type { ProjectColorName } from "./project-fields.js";
import type {
	CascadeCountsView,
	ProjectListView,
	ProjectTasksView,
	ProjectView,
	SectionView,
} from "./projects-client.js";
import type { ProjectRefView, TaskView } from "./today-client.js";

export type SidebarProjectRow = {
	id: string;
	name: string;
	color: ProjectColorName;
	count: number;
	depth: 0 | 1;
	pinned: boolean;
};

export type MoveRow =
	| { kind: "inbox" }
	| {
			kind: "project";
			id: string;
			name: string;
			color: ProjectColorName;
			depth: 0 | 1;
	  }
	| { kind: "section"; id: string; projectId: string; name: string };

export type ProjectGroup = {
	section: SectionView | null;
	title: string;
	tasks: TaskView[];
};

function row(project: ProjectView, depth: 0 | 1): SidebarProjectRow {
	return {
		id: project.id,
		name: project.name,
		color: project.color,
		count: project.openTasks,
		depth,
		pinned: project.pinned,
	};
}

// A sub-project under an archived parent counts as archived.
function tree(list: ProjectListView, archived: boolean): SidebarProjectRow[] {
	const byId = new Map<string, ProjectView>();
	for (const project of list.projects) {
		byId.set(project.id, project);
	}
	const onSide = (project: ProjectView): boolean => {
		const parent =
			project.parentId === null ? undefined : byId.get(project.parentId);
		const isArchived =
			project.archivedAt !== null ||
			(parent !== undefined && parent.archivedAt !== null);
		return isArchived === archived;
	};
	const side = list.projects.filter(onSide);
	const tops = side.filter((project) => {
		if (project.parentId === null) {
			return true;
		}
		const parent = byId.get(project.parentId);
		if (parent === undefined) {
			return true;
		}
		return archived && parent.archivedAt === null;
	});
	const ordered = [
		...tops.filter((project) => project.pinned),
		...tops.filter((project) => !project.pinned),
	];
	const rows: SidebarProjectRow[] = [];
	for (const top of ordered) {
		rows.push(row(top, 0));
		if (top.parentId === null) {
			for (const child of side) {
				if (child.parentId === top.id) {
					rows.push(row(child, 1));
				}
			}
		}
	}
	return rows;
}

export function projectRows(list: ProjectListView): SidebarProjectRow[] {
	return tree(list, false);
}

export function archivedRows(list: ProjectListView): SidebarProjectRow[] {
	return tree(list, true);
}

function bySectionOrder(a: SectionView, b: SectionView): number {
	if (a.createdAt !== b.createdAt) {
		return a.createdAt < b.createdAt ? -1 : 1;
	}
	if (a.id === b.id) {
		return 0;
	}
	return a.id < b.id ? -1 : 1;
}

export function moveRows(
	list: ProjectListView,
	sections: readonly SectionView[],
): MoveRow[] {
	const rows: MoveRow[] = [{ kind: "inbox" }];
	const sorted = [...sections].sort(bySectionOrder);
	for (const project of projectRows(list)) {
		rows.push({
			kind: "project",
			id: project.id,
			name: project.name,
			color: project.color,
			depth: project.depth,
		});
		for (const section of sorted) {
			if (section.projectId === project.id) {
				rows.push({
					kind: "section",
					id: section.id,
					projectId: section.projectId,
					name: section.name,
				});
			}
		}
	}
	return rows;
}

export function parentOptions(
	list: ProjectListView,
	projectId: string | null,
): { id: string; name: string }[] {
	if (
		projectId !== null &&
		list.projects.some((project) => project.parentId === projectId)
	) {
		return [];
	}
	const topLevel = new Set<string>();
	for (const project of list.projects) {
		if (project.parentId === null) {
			topLevel.add(project.id);
		}
	}
	return projectRows(list)
		.filter(
			(project) =>
				project.depth === 0 &&
				topLevel.has(project.id) &&
				project.id !== projectId,
		)
		.map((project) => ({ id: project.id, name: project.name }));
}

function countPhrase(n: number, word: string): string {
	return `${n} ${n === 1 ? word : `${word}s`}`;
}

export function deleteProjectConfirm(
	name: string,
	counts: CascadeCountsView | null,
): string {
	const head = `Delete “${name}”?`;
	if (counts === null) {
		return head;
	}
	const parts: string[] = [];
	if (counts.tasks > 0) {
		parts.push(countPhrase(counts.tasks, "task"));
	}
	if (counts.sections > 0) {
		parts.push(countPhrase(counts.sections, "section"));
	}
	if (counts.subProjects > 0) {
		parts.push(countPhrase(counts.subProjects, "sub-project"));
	}
	const last = parts.pop();
	if (last === undefined) {
		return head;
	}
	const joined = parts.length === 0 ? last : `${parts.join(", ")} and ${last}`;
	return `${head} Its ${joined} will be deleted.`;
}

export function deleteSectionConfirm(name: string, tasks: number): string {
	const head = `Delete section “${name}”?`;
	if (tasks === 0) {
		return head;
	}
	return `${head} Its ${countPhrase(tasks, "task")} will be deleted.`;
}

export function deleteLabelConfirm(name: string, tasks: number): string {
	const head = `Delete @${name}?`;
	if (tasks === 0) {
		return head;
	}
	if (tasks === 1) {
		return `${head} It is removed from 1 task; the task stays.`;
	}
	return `${head} It is removed from ${tasks} tasks; the tasks stay.`;
}

export function breadcrumbText(
	project: ProjectRefView | null,
	section: { name: string } | null,
): string {
	if (project === null) {
		return "Inbox";
	}
	if (section === null) {
		return project.name;
	}
	return `${project.name} / ${section.name}`;
}

export function projectGroups(view: ProjectTasksView): ProjectGroup[] {
	const sorted = [...view.sections].sort(bySectionOrder);
	if (sorted.length === 0) {
		return [{ section: null, title: "", tasks: [...view.tasks] }];
	}
	const groups: ProjectGroup[] = sorted.map((section) => ({
		section,
		title: section.name,
		tasks: [],
	}));
	const none: ProjectGroup = { section: null, title: "No section", tasks: [] };
	groups.push(none);
	const bySection = new Map<string, ProjectGroup>();
	for (const group of groups) {
		if (group.section !== null) {
			bySection.set(group.section.id, group);
		}
	}
	for (const task of view.tasks) {
		const sectionId = task.sectionId ?? null;
		const group = sectionId === null ? undefined : bySection.get(sectionId);
		(group ?? none).tasks.push(task);
	}
	return groups;
}

export function inboxHeader(count: number): string {
	return `${count} to sort`;
}
