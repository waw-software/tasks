import type { ProjectsBridge } from "@waw/api-contract/connect";
import type {
	LabelPatch,
	NewProjectInput,
	ProjectPatch,
} from "@waw/api-contract/today";
import {
	checkLabelName,
	checkProjectName,
	checkSectionName,
	isCalendarDate,
	isProjectColor,
	LABEL_HUES,
} from "@waw/api-contract/today";
import { PROJECTS_CHANNELS } from "../preload/channels";
import type { IpcEventLike, IpcMainLike } from "./ipc";
import { isTaskId, plainObject, refused } from "./tasks-ipc";

/** The most UTF-16 units a name may have before the name rules run. */
export const MAX_NAME_UNITS = 1024;

const INVALID_INPUT = { ok: false, error: "invalid-input" } as const;

function isName(
	value: unknown,
	check: (name: string) => { ok: boolean },
): value is string {
	return (
		typeof value === "string" &&
		value.length <= MAX_NAME_UNITS &&
		check(value).ok
	);
}

const isProjectName = (value: unknown): value is string =>
	isName(value, checkProjectName);
const isSectionName = (value: unknown): value is string =>
	isName(value, checkSectionName);
const isLabelName = (value: unknown): value is string =>
	isName(value, checkLabelName);

const NEW_PROJECT_KEYS = new Set(["name", "color", "parentId", "pinned"]);
const PROJECT_PATCH_KEYS = new Set([
	"name",
	"color",
	"parentId",
	"pinned",
	"archived",
]);
const LABEL_PATCH_KEYS = new Set(["name", "color"]);
const MOVE_KEYS = ["projectId", "sectionId"];

/** The object's own keys when all are in `allowed`, else null. */
function allowedKeys(
	value: unknown,
	allowed: ReadonlySet<string>,
): { obj: Record<string, unknown>; keys: string[] } | null {
	const obj = plainObject(value);
	if (obj === null) return null;
	const keys = Object.keys(obj);
	if (!keys.every((key) => allowed.has(key))) return null;
	return { obj, keys };
}

/** A fresh NewProjectInput of a well-formed create body, or null. */
export function parseNewProjectInput(value: unknown): NewProjectInput | null {
	const found = allowedKeys(value, NEW_PROJECT_KEYS);
	if (found === null || !found.keys.includes("name")) return null;
	const { obj, keys } = found;
	if (!isProjectName(obj.name)) return null;
	const input: NewProjectInput = { name: obj.name };
	if (keys.includes("color")) {
		if (!isProjectColor(obj.color)) return null;
		input.color = obj.color;
	}
	if (keys.includes("parentId")) {
		if (!isTaskId(obj.parentId)) return null;
		input.parentId = obj.parentId;
	}
	if (keys.includes("pinned")) {
		if (typeof obj.pinned !== "boolean") return null;
		input.pinned = obj.pinned;
	}
	return input;
}

/** A fresh ProjectPatch of a well-formed update body, or null. */
export function parseProjectPatch(value: unknown): ProjectPatch | null {
	const found = allowedKeys(value, PROJECT_PATCH_KEYS);
	if (found === null || found.keys.length < 1) return null;
	const { obj, keys } = found;
	const patch: ProjectPatch = {};
	if (keys.includes("name")) {
		if (!isProjectName(obj.name)) return null;
		patch.name = obj.name;
	}
	if (keys.includes("color")) {
		if (!isProjectColor(obj.color)) return null;
		patch.color = obj.color;
	}
	if (keys.includes("parentId")) {
		const parentId = obj.parentId;
		if (parentId !== null && !isTaskId(parentId)) return null;
		patch.parentId = parentId;
	}
	if (keys.includes("pinned")) {
		if (typeof obj.pinned !== "boolean") return null;
		patch.pinned = obj.pinned;
	}
	if (keys.includes("archived")) {
		if (typeof obj.archived !== "boolean") return null;
		patch.archived = obj.archived;
	}
	return patch;
}

/** A fresh LabelPatch of a well-formed label update body, or null. */
export function parseLabelPatch(value: unknown): LabelPatch | null {
	const found = allowedKeys(value, LABEL_PATCH_KEYS);
	if (found === null || found.keys.length < 1) return null;
	const { obj, keys } = found;
	const patch: LabelPatch = {};
	if (keys.includes("name")) {
		if (!isLabelName(obj.name)) return null;
		patch.name = obj.name;
	}
	if (keys.includes("color")) {
		const color = LABEL_HUES.find((hue) => hue === obj.color);
		if (color === undefined) return null;
		patch.color = color;
	}
	return patch;
}

/** A fresh move target with both keys present, each null or an id, or null. */
export function parseMoveTarget(
	value: unknown,
): { projectId: string | null; sectionId: string | null } | null {
	const found = allowedKeys(value, new Set(MOVE_KEYS));
	if (found === null || found.keys.length !== MOVE_KEYS.length) return null;
	const { projectId, sectionId } = found.obj;
	if (projectId !== null && !isTaskId(projectId)) return null;
	if (sectionId !== null && !isTaskId(sectionId)) return null;
	return { projectId, sectionId };
}

/**
 * One handler per projects call. An untrusted sender is refused before any
 * argument is read; a trusted sender's malformed call gets invalid-input and
 * never reaches the core.
 */
export function registerProjectsHandlers(
	ipc: IpcMainLike,
	projects: ProjectsBridge,
	isTrusted: (event: IpcEventLike) => boolean,
): void {
	ipc.handle(PROJECTS_CHANNELS.list, async (event, ...args) => {
		if (!isTrusted(event)) throw refused();
		if (args.length !== 1) return INVALID_INPUT;
		const [date] = args;
		if (!isCalendarDate(date)) return INVALID_INPUT;
		return projects.list(date);
	});
	ipc.handle(PROJECTS_CHANNELS.sections, async (event, ...args) => {
		if (!isTrusted(event)) throw refused();
		if (args.length !== 1) return INVALID_INPUT;
		const [after] = args;
		if (after !== null && !isTaskId(after)) return INVALID_INPUT;
		return projects.sections(after);
	});
	ipc.handle(PROJECTS_CHANNELS.tasks, async (event, ...args) => {
		if (!isTrusted(event)) throw refused();
		if (args.length !== 1) return INVALID_INPUT;
		const [id] = args;
		if (!isTaskId(id)) return INVALID_INPUT;
		return projects.tasks(id);
	});
	ipc.handle(PROJECTS_CHANNELS.cascade, async (event, ...args) => {
		if (!isTrusted(event)) throw refused();
		if (args.length !== 1) return INVALID_INPUT;
		const [id] = args;
		if (!isTaskId(id)) return INVALID_INPUT;
		return projects.cascade(id);
	});
	ipc.handle(PROJECTS_CHANNELS.inbox, async (event, ...args) => {
		if (!isTrusted(event)) throw refused();
		if (args.length !== 0) return INVALID_INPUT;
		return projects.inbox();
	});
	ipc.handle(PROJECTS_CHANNELS.create, async (event, ...args) => {
		if (!isTrusted(event)) throw refused();
		if (args.length !== 1) return INVALID_INPUT;
		const input = parseNewProjectInput(args[0]);
		if (input === null) return INVALID_INPUT;
		return projects.create(input);
	});
	ipc.handle(PROJECTS_CHANNELS.update, async (event, ...args) => {
		if (!isTrusted(event)) throw refused();
		if (args.length !== 2) return INVALID_INPUT;
		const [id, rawPatch] = args;
		if (!isTaskId(id)) return INVALID_INPUT;
		const patch = parseProjectPatch(rawPatch);
		if (patch === null) return INVALID_INPUT;
		return projects.update(id, patch);
	});
	ipc.handle(PROJECTS_CHANNELS.remove, async (event, ...args) => {
		if (!isTrusted(event)) throw refused();
		if (args.length !== 1) return INVALID_INPUT;
		const [id] = args;
		if (!isTaskId(id)) return INVALID_INPUT;
		return projects.remove(id);
	});
	ipc.handle(PROJECTS_CHANNELS.createSection, async (event, ...args) => {
		if (!isTrusted(event)) throw refused();
		if (args.length !== 2) return INVALID_INPUT;
		const [projectId, name] = args;
		if (!isTaskId(projectId) || !isSectionName(name)) return INVALID_INPUT;
		return projects.createSection(projectId, name);
	});
	ipc.handle(PROJECTS_CHANNELS.renameSection, async (event, ...args) => {
		if (!isTrusted(event)) throw refused();
		if (args.length !== 2) return INVALID_INPUT;
		const [id, name] = args;
		if (!isTaskId(id) || !isSectionName(name)) return INVALID_INPUT;
		return projects.renameSection(id, name);
	});
	ipc.handle(PROJECTS_CHANNELS.removeSection, async (event, ...args) => {
		if (!isTrusted(event)) throw refused();
		if (args.length !== 1) return INVALID_INPUT;
		const [id] = args;
		if (!isTaskId(id)) return INVALID_INPUT;
		return projects.removeSection(id);
	});
	ipc.handle(PROJECTS_CHANNELS.move, async (event, ...args) => {
		if (!isTrusted(event)) throw refused();
		if (args.length !== 3) return INVALID_INPUT;
		const [taskId, rawTo, date] = args;
		if (!isTaskId(taskId) || !isCalendarDate(date)) return INVALID_INPUT;
		const to = parseMoveTarget(rawTo);
		if (to === null) return INVALID_INPUT;
		return projects.move(taskId, to, date);
	});
	ipc.handle(PROJECTS_CHANNELS.updateLabel, async (event, ...args) => {
		if (!isTrusted(event)) throw refused();
		if (args.length !== 2) return INVALID_INPUT;
		const [id, rawPatch] = args;
		if (!isTaskId(id)) return INVALID_INPUT;
		const patch = parseLabelPatch(rawPatch);
		if (patch === null) return INVALID_INPUT;
		return projects.updateLabel(id, patch);
	});
	ipc.handle(PROJECTS_CHANNELS.removeLabel, async (event, ...args) => {
		if (!isTrusted(event)) throw refused();
		if (args.length !== 1) return INVALID_INPUT;
		const [id] = args;
		if (!isTaskId(id)) return INVALID_INPUT;
		return projects.removeLabel(id);
	});
}
