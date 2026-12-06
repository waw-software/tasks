import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { type FsChecks, needsGalleryBuild, parseArgs } from "./args.ts";
import { screens as realScreens, type Screen } from "./screens.ts";

const root = "/repo";
const manifest: readonly Screen[] = [
	{
		id: "a.web",
		surface: "web",
		route: "/",
		viewport: { width: 1, height: 2 },
		readyHeading: "H",
		mockup: "docs/design/screens/a.png",
	},
	{ id: "b.ios", surface: "ios", mockup: null },
	{ id: "c.electron", surface: "electron", readyHeading: "H", mockup: null },
];

function fakeFs(over: Partial<{ existing: string[]; ignored: boolean }> = {}) {
	const asked: string[] = [];
	const fs: FsChecks = {
		exists: (p) => (over.existing ?? ["docs/design/screens/a.png"]).includes(p),
		isIgnored: (p) => {
			asked.push(p);
			return over.ignored ?? true;
		},
	};
	return { fs, asked };
}

const run = (argv: string[], fs: FsChecks = fakeFs().fs) =>
	parseArgs(argv, manifest, fs, root);

describe("parseArgs", () => {
	it("C4 requires --out", () => {
		expect(() => run([])).toThrow("--out <dir> is required");
	});

	it("C4 resolves a relative --out from the repository root", () => {
		expect(run(["--out", "out/visual/x"]).outDir).toBe("/repo/out/visual/x");
	});

	it("C4 rejects an --out outside the repository", () => {
		expect(() => run(["--out", "../elsewhere"])).toThrow(
			"--out must be inside the repository",
		);
		expect(() => run(["--out", "/tmp/x"])).toThrow(
			"--out must be inside the repository",
		);
	});

	it("C4 rejects an --out that git does not ignore", () => {
		const { fs, asked } = fakeFs({ ignored: false });
		expect(() => run(["--out", "docs/x"], fs)).toThrow(
			"--out docs/x is not ignored by git; use a directory under out/ or .ship/",
		);
		expect(asked).toEqual(["docs/x/"]);
	});

	it("C4 rejects an unknown screen and lists the known ones", () => {
		expect(() => run(["--out", "out/x", "--screen", "nope"])).toThrow(
			"unknown screen: nope; known: a.web, b.ios, c.electron",
		);
	});

	it("C4 rejects a screen given twice", () => {
		expect(() =>
			run(["--out", "out/x", "--screen", "b.ios", "--screen", "b.ios"]),
		).toThrow("screen given twice: b.ios");
	});

	it("C4 rejects an unknown option and an option without a value", () => {
		expect(() => run(["--out", "out/x", "--bogus"])).toThrow(
			"unknown option: --bogus",
		);
		expect(() => run(["--out"])).toThrow("--out needs a value");
		expect(() => run(["--out", "out/x", "--screen"])).toThrow(
			"--screen needs a value",
		);
	});

	it("C4 selects every screen when none is given, in manifest order", () => {
		expect(run(["--out", "out/x"]).screens.map((s) => s.id)).toEqual([
			"a.web",
			"b.ios",
			"c.electron",
		]);
	});

	it("C4 keeps the given order", () => {
		const req = run([
			"--out",
			"out/x",
			"--screen",
			"c.electron",
			"--screen",
			"a.web",
		]);
		expect(req.screens.map((s) => s.id)).toEqual(["c.electron", "a.web"]);
	});

	it("C4 rejects a selected screen whose mockup is missing", () => {
		const { fs } = fakeFs({ existing: [] });
		expect(() => run(["--out", "out/x", "--screen", "a.web"], fs)).toThrow(
			"mockup missing for a.web: docs/design/screens/a.png",
		);
		expect(
			run(["--out", "out/x", "--screen", "b.ios"], fs).screens,
		).toHaveLength(1);
	});

	it("C4 reads --ios-device", () => {
		expect(run(["--out", "out/x", "--ios-device", "UDID-1"]).iosDevice).toBe(
			"UDID-1",
		);
		expect(run(["--out", "out/x"]).iosDevice).toBeUndefined();
	});

	it("C4 flags a selection of more than one iOS screen", () => {
		const twoIos: readonly Screen[] = [
			{ id: "a.ios", surface: "ios", mockup: null },
			{ id: "b.ios", surface: "ios", mockup: null },
			{
				id: "c.electron",
				surface: "electron",
				readyHeading: "H",
				mockup: null,
			},
			{
				id: "d.web",
				surface: "web",
				route: "/",
				viewport: { width: 1, height: 2 },
				readyHeading: "H",
				mockup: null,
			},
		];
		const conflict = (ids: string[]) =>
			parseArgs(
				["--out", "out/x", ...ids.flatMap((id) => ["--screen", id])],
				twoIos,
				fakeFs().fs,
				root,
			).iosConflict;
		expect(conflict(["a.ios", "b.ios"])).toBe(true);
		expect(conflict(["a.ios", "d.web"])).toBe(false);
		expect(conflict([])).toBe(true);
	});

	it("C4 builds the web app with the gallery only when a gallery screen is selected", () => {
		const existing = realScreens.flatMap((s) => s.mockup ?? []);
		const needs = (...ids: string[]) =>
			needsGalleryBuild(
				parseArgs(
					["--out", "out/x", ...ids.flatMap((id) => ["--screen", id])],
					realScreens,
					fakeFs({ existing }).fs,
					root,
				).screens,
			);
		expect(needs("shell.web-390")).toBe(true);
		expect(needs("shell.electron")).toBe(true);
		expect(needs("gallery.web-390")).toBe(true);
		expect(needs("gallery.electron")).toBe(true);
		expect(needs("shell.electron", "gallery.ios")).toBe(true);
		expect(needs("gallery-rows.web-390")).toBe(true);
		expect(needs("gallery-rows.electron")).toBe(true);
		expect(needs("gallery-rows.ios")).toBe(false);
		expect(needs("gallery-controls.web-390")).toBe(true);
		expect(needs("gallery-controls.electron")).toBe(true);
		expect(needs("gallery-controls.ios")).toBe(false);
		expect(needs("gallery-pickers.web-390")).toBe(true);
		expect(needs("gallery-pickers.electron")).toBe(true);
		expect(needs("gallery-pickers.ios")).toBe(false);
		expect(needs("gallery-navigation.web-390")).toBe(true);
		expect(needs("gallery-navigation.electron")).toBe(true);
		expect(needs("gallery-navigation.ios")).toBe(false);
		expect(needs("gallery-overlays.web-390")).toBe(true);
		expect(needs("gallery-overlays.electron")).toBe(true);
		expect(needs("gallery-overlays.ios")).toBe(false);
		expect(needs("gallery-overlays-quick-add.web-390")).toBe(true);
		expect(needs("gallery-overlays-quick-add.electron")).toBe(true);
		expect(needs("gallery-overlays-quick-add.ios")).toBe(false);
		expect(needs("setup.web-390")).toBe(false);
		expect(needs("setup.web-1440")).toBe(false);
		expect(needs("setup-revealed.web-390")).toBe(true);
		expect(needs("setup-revealed.web-1440")).toBe(true);
		expect(needs("today.web-390")).toBe(true);
		expect(needs("today.web-1440")).toBe(true);
		expect(needs("today.electron")).toBe(true);
		expect(needs("today-done.web-390")).toBe(true);
		expect(needs("today-done.web-1440")).toBe(true);
		expect(needs("today-done.electron")).toBe(true);
		expect(needs("today-empty.web-390")).toBe(true);
		expect(needs("today-empty.web-1440")).toBe(true);
		expect(needs("today-empty.electron")).toBe(true);
		expect(needs("today.ios")).toBe(false);
		expect(needs("today-done.ios")).toBe(false);
		expect(needs("today-empty.ios")).toBe(false);
		expect(needs("quick-add.web-390")).toBe(true);
		expect(needs("quick-add.electron")).toBe(true);
		expect(needs("quick-add.ios")).toBe(false);
		expect(needs("quick-add-plain.web-1440")).toBe(true);
		expect(needs("quick-add-plain.electron")).toBe(true);
		expect(needs("quick-add-plain.ios")).toBe(false);
		expect(needs("pair-phone.web-390")).toBe(true);
		expect(needs("pair-phone.electron")).toBe(true);
		for (const id of [
			"task-detail.web-390",
			"task-detail.web-1440",
			"task-detail.electron",
			"task-detail-overlay.web-900",
			"task-edit.web-1440",
			"task-edit.electron",
			"due-picker.web-390",
			"repeat-picker.web-390",
			"priority-labels.web-390",
			"delete-task.web-1440",
			"quick-add-labels.web-390",
			"quick-add-labels.web-1440",
			"quick-add-labels.electron",
		]) {
			expect(needs(id), id).toBe(true);
		}
		for (const id of [
			"task-detail.ios",
			"due-picker.ios",
			"repeat-picker.ios",
			"priority-labels.ios",
			"delete-task.ios",
			"quick-add-labels.ios",
		]) {
			expect(needs(id), id).toBe(false);
		}
		expect(
			needsGalleryBuild([
				{
					id: "other.web",
					surface: "web",
					route: "/#/gallery/other",
					viewport: { width: 1, height: 2 },
					readyHeading: "H",
					mockup: null,
				},
			]),
		).toBe(false);
	});

	it("the connect, update and shell captures request a gallery build", () => {
		const needs = (id: string) =>
			needsGalleryBuild(realScreens.filter((s) => s.id === id));
		for (const id of [
			"shell.web-390",
			"shell.web-1440",
			"connect.web-390",
			"connect.web-1440",
			"update-server.web-390",
			"update-server.web-1440",
			"shell.electron",
			"update-server.electron",
			"today.web-390",
			"today.web-1440",
			"today.electron",
			"today-done.web-390",
			"today-done.web-1440",
			"today-done.electron",
			"today-empty.web-390",
			"today-empty.web-1440",
			"today-empty.electron",
		]) {
			expect(needs(id), id).toBe(true);
		}
		expect(needs("setup.web-390")).toBe(false);
		// The real Connect screen, not a gallery one.
		expect(needs("connect.electron")).toBe(false);
	});
});

describe("manifest", () => {
	it("every web and electron entry with a mockup names an existing PNG", () => {
		const repoRoot = resolve(import.meta.dirname, "../../..");
		const paired = realScreens.filter(
			(s) => s.surface !== "ios" && s.mockup !== null,
		);
		expect(
			paired.filter((s) => s.surface === "electron").map((s) => s.id),
		).toEqual([
			"connect.electron",
			"today.electron",
			"today-done.electron",
			"quick-add.electron",
			"quick-add-plain.electron",
			"pair-phone.electron",
			"task-detail.electron",
			"task-edit.electron",
			"quick-add-labels.electron",
			"main.electron",
			"project-edit.electron",
			"quick-add-project.electron",
			"upcoming.electron",
			"search.electron",
		]);
		const mockups = paired.map((s) => s.mockup as string);
		expect(mockups.length).toBeGreaterThan(0);
		for (const mockup of mockups) {
			expect(mockup).toMatch(/\.png$/);
			expect(existsSync(resolve(repoRoot, mockup)), mockup).toBe(true);
		}
	});

	it("REQ-004 every M8 id is in the manifest with its mockup path or null, and every M8 gallery hash needs a gallery build", () => {
		const shots = "docs/design/screens/";
		const w390 = { width: 390, height: 844 };
		const w1440 = { width: 1440, height: 900 };
		const web = (
			id: string,
			viewport: { width: number; height: number },
			readyHeading: string,
			mockup: string | null,
		): Screen => ({
			id,
			surface: "web",
			route: `/#/gallery/${id.split(".")[0]}`,
			viewport,
			readyHeading,
			mockup: mockup === null ? null : shots + mockup,
		});
		const electron = (id: string, mockup: string | null): Screen => ({
			id,
			surface: "electron",
			hash: `#/gallery/${id.split(".")[0]}`,
			readyHeading: id.startsWith("quick-add") ? "New task" : "WAW Tasks",
			mockup: mockup === null ? null : shots + mockup,
		});
		const ios = (id: string, mockup: string | null): Screen => ({
			id,
			surface: "ios",
			mockup: mockup === null ? null : shots + mockup,
		});
		const expected: readonly Screen[] = [
			web("main.web-1440", w1440, "WAW Tasks", "desktop/Main.png"),
			electron("main.electron", "desktop/Main.png"),
			web("today-tabs.web-390", w390, "WAW Tasks", "mobile/Main.png"),
			ios("today-tabs.ios", "mobile/Main.png"),
			web("browse.web-390", w390, "WAW Tasks", "mobile/Browse.png"),
			ios("browse.ios", "mobile/Browse.png"),
			web("status-menu.web-1440", w1440, "WAW Tasks", null),
			web("inbox.web-390", w390, "WAW Tasks", "mobile/Inbox.png"),
			web("inbox.web-1440", w1440, "WAW Tasks", null),
			ios("inbox.ios", "mobile/Inbox.png"),
			web("project.web-390", w390, "WAW Tasks", "mobile/Project.png"),
			ios("project.ios", "mobile/Project.png"),
			web("archived.web-1440", w1440, "WAW Tasks", null),
			ios("archived.ios", null),
			web("move-picker.web-390", w390, "Move to", null),
			web("move-picker.web-1440", w1440, "Move to", null),
			ios("move-picker.ios", null),
			web("project-edit.web-1440", w1440, "WAW Tasks", "desktop/Project.png"),
			electron("project-edit.electron", "desktop/Project.png"),
			web(
				"edit-project.web-390",
				w390,
				"Edit project",
				"mobile/EditProject.png",
			),
			ios("edit-project.ios", "mobile/EditProject.png"),
			web("delete-project.web-1440", w1440, "Delete “Home”?", null),
			ios("delete-project.ios", null),
			web("edit-label.web-390", w390, "Edit label", null),
			web("edit-label.web-1440", w1440, "Edit label", null),
			ios("edit-label.ios", null),
			web("quick-add-project.web-390", w390, "New task", "mobile/QuickAdd.png"),
			web(
				"quick-add-project.web-1440",
				w1440,
				"New task",
				"desktop/QuickAdd.png",
			),
			electron("quick-add-project.electron", "desktop/QuickAdd.png"),
			ios("quick-add-project.ios", "mobile/QuickAdd.png"),
		];
		expect(expected).toHaveLength(30);
		for (const entry of expected) {
			expect(
				realScreens.find((s) => s.id === entry.id),
				entry.id,
			).toStrictEqual(entry);
			expect(needsGalleryBuild([entry]), entry.id).toBe(
				entry.surface !== "ios",
			);
		}
		for (const hash of [
			"#/gallery/main",
			"#/gallery/browse",
			"#/gallery/today-tabs",
			"#/gallery/status-menu",
			"#/gallery/inbox",
			"#/gallery/project",
			"#/gallery/archived",
			"#/gallery/move-picker",
			"#/gallery/project-edit",
			"#/gallery/edit-project",
			"#/gallery/delete-project",
			"#/gallery/edit-label",
			"#/gallery/quick-add-project",
		]) {
			expect(
				needsGalleryBuild([
					{
						id: "x.web-390",
						surface: "web",
						route: `/${hash}`,
						viewport: { width: 390, height: 844 },
						readyHeading: "H",
						mockup: null,
					},
				]),
				hash,
			).toBe(true);
		}
	});

	it("REQ-004 every M9 id is in the manifest with its mockup path or null, and every M9 gallery hash needs a gallery build", () => {
		const shots = "docs/design/screens/";
		const w390 = { width: 390, height: 844 };
		const w1440 = { width: 1440, height: 900 };
		const web = (
			id: string,
			viewport: { width: number; height: number },
			readyHeading: string,
			mockup: string | null,
		): Screen => ({
			id,
			surface: "web",
			route: `/#/gallery/${id.split(".")[0]}`,
			viewport,
			readyHeading,
			mockup: mockup === null ? null : shots + mockup,
		});
		const expected: readonly Screen[] = [
			web("upcoming.web-1440", w1440, "WAW Tasks", "desktop/Upcoming.png"),
			{
				id: "upcoming.electron",
				surface: "electron",
				hash: "#/gallery/upcoming",
				readyHeading: "WAW Tasks",
				mockup: `${shots}desktop/Upcoming.png`,
			},
			web("upcoming.web-390", w390, "WAW Tasks", "mobile/Upcoming.png"),
			web("upcoming-later.web-1440", w1440, "WAW Tasks", null),
			web("quick-add-day.web-1440", w1440, "New task", null),
			{
				id: "upcoming.ios",
				surface: "ios",
				mockup: `${shots}mobile/Upcoming.png`,
			},
			{ id: "quick-add-day.ios", surface: "ios", mockup: null },
		];
		for (const entry of expected) {
			expect(
				realScreens.find((s) => s.id === entry.id),
				entry.id,
			).toStrictEqual(entry);
			expect(needsGalleryBuild([entry]), entry.id).toBe(
				entry.surface !== "ios",
			);
		}
		for (const hash of [
			"#/gallery/upcoming",
			"#/gallery/upcoming-later",
			"#/gallery/quick-add-day",
		]) {
			expect(
				needsGalleryBuild([
					{
						id: "x.web-390",
						surface: "web",
						route: `/${hash}`,
						viewport: { width: 390, height: 844 },
						readyHeading: "H",
						mockup: null,
					},
				]),
				hash,
			).toBe(true);
		}
	});

	it("REQ-004 every M10 id is in the manifest with its mockup path or null, and every M10 gallery hash needs a gallery build", () => {
		const shots = "docs/design/screens/";
		const w390 = { width: 390, height: 844 };
		const w1440 = { width: 1440, height: 900 };
		const web = (
			id: string,
			route: string,
			viewport: { width: number; height: number },
			readyHeading: string,
			mockup: string | null,
		): Screen => ({
			id,
			surface: "web",
			route: `/#/gallery/${route}`,
			viewport,
			readyHeading,
			mockup: mockup === null ? null : shots + mockup,
		});
		const ios = (id: string, mockup: string | null): Screen => ({
			id,
			surface: "ios",
			mockup: mockup === null ? null : shots + mockup,
		});
		const expected: readonly Screen[] = [
			web("search.web-390", "search", w390, "WAW Tasks", "mobile/Search.png"),
			web("search-idle.web-390", "search-idle", w390, "WAW Tasks", null),
			web("search-picker.web-390", "search-picker", w390, "Project", null),
			web("search-picker.web-1440", "search-picker", w1440, "Project", null),
			web(
				"search.web-1440",
				"search-save",
				w1440,
				"WAW Tasks",
				"desktop/Search.png",
			),
			{
				id: "search.electron",
				surface: "electron",
				hash: "#/gallery/search-save",
				readyHeading: "WAW Tasks",
				mockup: `${shots}desktop/Search.png`,
			},
			web(
				"filter-edit.web-390",
				"filter-edit",
				w390,
				"New filter",
				"mobile/FilterEdit.png",
			),
			web("filter-view.web-1440", "filter-view", w1440, "WAW Tasks", null),
			web("filter-view.web-390", "filter-view", w390, "WAW Tasks", null),
			web(
				"delete-filter.web-1440",
				"delete-filter",
				w1440,
				"Delete filter “Priority 1”?",
				null,
			),
			ios("search.ios", "mobile/Search.png"),
			ios("search-picker.ios", null),
			ios("filter-edit.ios", "mobile/FilterEdit.png"),
			ios("filter-view.ios", null),
			ios("delete-filter.ios", null),
		];
		expect(expected).toHaveLength(15);
		for (const entry of expected) {
			expect(
				realScreens.find((s) => s.id === entry.id),
				entry.id,
			).toStrictEqual(entry);
			expect(needsGalleryBuild([entry]), entry.id).toBe(
				entry.surface !== "ios",
			);
		}
		for (const hash of [
			"#/gallery/search",
			"#/gallery/search-idle",
			"#/gallery/search-picker",
			"#/gallery/search-save",
			"#/gallery/filter-edit",
			"#/gallery/filter-view",
			"#/gallery/delete-filter",
		]) {
			expect(
				needsGalleryBuild([
					{
						id: "x.web-390",
						surface: "web",
						route: `/${hash}`,
						viewport: { width: 390, height: 844 },
						readyHeading: "H",
						mockup: null,
					},
				]),
				hash,
			).toBe(true);
		}
	});

	it("C3 REQ-007 AC-28 REQ-010 AC-35 REQ-002 AC-08 REQ-003 AC-13 manifest has the shell and gallery screens with unique ids and the agreed viewports", () => {
		expect(realScreens.map((s) => s.id)).toEqual([
			"shell.web-390",
			"shell.web-1440",
			"shell.electron",
			"shell.ios",
			"gallery.web-390",
			"gallery.web-1440",
			"gallery.electron",
			"gallery.ios",
			"runtime-check.ios",
			"gallery-rows.web-390",
			"gallery-rows.web-1440",
			"gallery-rows.electron",
			"gallery-rows.ios",
			"gallery-controls.web-390",
			"gallery-controls.web-1440",
			"gallery-controls.electron",
			"gallery-controls.ios",
			"gallery-pickers.web-390",
			"gallery-pickers.web-1440",
			"gallery-pickers.electron",
			"gallery-pickers.ios",
			"gallery-navigation.web-390",
			"gallery-navigation.web-1440",
			"gallery-navigation.electron",
			"gallery-navigation.ios",
			"gallery-overlays.web-390",
			"gallery-overlays.web-1440",
			"gallery-overlays.electron",
			"gallery-overlays.ios",
			"gallery-overlays-quick-add.web-390",
			"gallery-overlays-quick-add.web-1440",
			"gallery-overlays-quick-add.electron",
			"gallery-overlays-quick-add.ios",
			"setup.web-390",
			"setup.web-1440",
			"setup-revealed.web-390",
			"setup-revealed.web-1440",
			"connect.web-390",
			"connect.web-1440",
			"update-server.web-390",
			"update-server.web-1440",
			"connect.electron",
			"update-server.electron",
			"connect.ios",
			"scan-qr.ios",
			"scan-qr-denied.ios",
			"update-server.ios",
			"today.web-390",
			"today.web-1440",
			"today.electron",
			"today-done.web-390",
			"today-done.web-1440",
			"today-done.electron",
			"today-empty.web-390",
			"today-empty.web-1440",
			"today-empty.electron",
			"today.ios",
			"today-done.ios",
			"today-empty.ios",
			"quick-add.web-390",
			"quick-add.web-1440",
			"quick-add.electron",
			"quick-add.ios",
			"quick-add-plain.web-390",
			"quick-add-plain.web-1440",
			"quick-add-plain.electron",
			"quick-add-plain.ios",
			"pair-phone.web-390",
			"pair-phone.web-1440",
			"pair-phone.electron",
			"task-detail.web-390",
			"task-detail.web-1440",
			"task-detail.electron",
			"task-detail.ios",
			"task-detail-overlay.web-900",
			"task-edit.web-1440",
			"task-edit.electron",
			"due-picker.web-390",
			"due-picker.ios",
			"repeat-picker.web-390",
			"repeat-picker.ios",
			"priority-labels.web-390",
			"priority-labels.ios",
			"delete-task.web-1440",
			"delete-task.ios",
			"quick-add-labels.web-390",
			"quick-add-labels.web-1440",
			"quick-add-labels.electron",
			"quick-add-labels.ios",
			"main.web-1440",
			"main.electron",
			"today-tabs.web-390",
			"today-tabs.ios",
			"browse.web-390",
			"browse.ios",
			"status-menu.web-1440",
			"inbox.web-390",
			"inbox.web-1440",
			"inbox.ios",
			"project.web-390",
			"project.ios",
			"archived.web-1440",
			"archived.ios",
			"move-picker.web-390",
			"move-picker.web-1440",
			"move-picker.ios",
			"project-edit.web-1440",
			"project-edit.electron",
			"edit-project.web-390",
			"edit-project.ios",
			"delete-project.web-1440",
			"delete-project.ios",
			"edit-label.web-390",
			"edit-label.web-1440",
			"edit-label.ios",
			"quick-add-project.web-390",
			"quick-add-project.web-1440",
			"quick-add-project.electron",
			"quick-add-project.ios",
			"upcoming.web-1440",
			"upcoming.electron",
			"upcoming.web-390",
			"upcoming-later.web-1440",
			"quick-add-day.web-1440",
			"upcoming.ios",
			"quick-add-day.ios",
			"search.web-390",
			"search-idle.web-390",
			"search-picker.web-390",
			"search-picker.web-1440",
			"search.web-1440",
			"search.electron",
			"filter-edit.web-390",
			"filter-view.web-1440",
			"filter-view.web-390",
			"delete-filter.web-1440",
			"search.ios",
			"search-picker.ios",
			"filter-edit.ios",
			"filter-view.ios",
			"delete-filter.ios",
		]);
		expect(new Set(realScreens.map((s) => s.id)).size).toBe(141);
		const viewports = realScreens.flatMap((s) =>
			s.surface === "web" ? [s.viewport] : [],
		);
		expect(viewports).toEqual([
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 900, height: 800 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 390, height: 844 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 390, height: 844 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
			{ width: 390, height: 844 },
			{ width: 1440, height: 900 },
		]);
		const pages = realScreens.flatMap((s) => {
			if (s.surface === "web") return [[s.id, s.route, s.readyHeading]];
			if (s.surface === "electron") return [[s.id, s.hash, s.readyHeading]];
			return [];
		});
		expect(pages).toEqual([
			["shell.web-390", "/#/gallery/shell", "WAW Tasks"],
			["shell.web-1440", "/#/gallery/shell", "WAW Tasks"],
			["shell.electron", "#/gallery/shell", "WAW Tasks"],
			["gallery.web-390", "/#/gallery", "Component gallery"],
			["gallery.web-1440", "/#/gallery", "Component gallery"],
			["gallery.electron", "#/gallery", "Component gallery"],
			["gallery-rows.web-390", "/#/gallery/rows", "Task row gallery"],
			["gallery-rows.web-1440", "/#/gallery/rows", "Task row gallery"],
			["gallery-rows.electron", "#/gallery/rows", "Task row gallery"],
			["gallery-controls.web-390", "/#/gallery/controls", "Controls"],
			["gallery-controls.web-1440", "/#/gallery/controls", "Controls"],
			["gallery-controls.electron", "#/gallery/controls", "Controls"],
			["gallery-pickers.web-390", "/#/gallery/pickers", "Pickers"],
			["gallery-pickers.web-1440", "/#/gallery/pickers", "Pickers"],
			["gallery-pickers.electron", "#/gallery/pickers", "Pickers"],
			["gallery-navigation.web-390", "/#/gallery/navigation", "Navigation"],
			["gallery-navigation.web-1440", "/#/gallery/navigation", "Navigation"],
			["gallery-navigation.electron", "#/gallery/navigation", "Navigation"],
			["gallery-overlays.web-390", "/#/gallery/overlays", "Overlays"],
			["gallery-overlays.web-1440", "/#/gallery/overlays", "Overlays"],
			["gallery-overlays.electron", "#/gallery/overlays", "Overlays"],
			[
				"gallery-overlays-quick-add.web-390",
				"/#/gallery/overlays/quick-add",
				"New task",
			],
			[
				"gallery-overlays-quick-add.web-1440",
				"/#/gallery/overlays/quick-add",
				"New task",
			],
			[
				"gallery-overlays-quick-add.electron",
				"#/gallery/overlays/quick-add",
				"New task",
			],
			["setup.web-390", "/setup", "Set up WAW Tasks"],
			["setup.web-1440", "/setup", "Set up WAW Tasks"],
			["setup-revealed.web-390", "/#/gallery/setup", "Connect your devices"],
			["setup-revealed.web-1440", "/#/gallery/setup", "Connect your devices"],
			["connect.web-390", "/#/gallery/connect", "Connect to your server"],
			["connect.web-1440", "/#/gallery/connect", "Connect to your server"],
			[
				"update-server.web-390",
				"/#/gallery/update-server",
				"Your server needs an update",
			],
			[
				"update-server.web-1440",
				"/#/gallery/update-server",
				"Your server needs an update",
			],
			["connect.electron", undefined, "Connect to your server"],
			[
				"update-server.electron",
				"#/gallery/update-server",
				"Your server needs an update",
			],
			["today.web-390", "/#/gallery/today", "WAW Tasks"],
			["today.web-1440", "/#/gallery/today", "WAW Tasks"],
			["today.electron", "#/gallery/today", "WAW Tasks"],
			["today-done.web-390", "/#/gallery/today-done", "WAW Tasks"],
			["today-done.web-1440", "/#/gallery/today-done", "WAW Tasks"],
			["today-done.electron", "#/gallery/today-done", "WAW Tasks"],
			["today-empty.web-390", "/#/gallery/today-empty", "WAW Tasks"],
			["today-empty.web-1440", "/#/gallery/today-empty", "WAW Tasks"],
			["today-empty.electron", "#/gallery/today-empty", "WAW Tasks"],
			["quick-add.web-390", "/#/gallery/quick-add", "New task"],
			["quick-add.web-1440", "/#/gallery/quick-add", "New task"],
			["quick-add.electron", "#/gallery/quick-add", "New task"],
			["quick-add-plain.web-390", "/#/gallery/quick-add-plain", "New task"],
			["quick-add-plain.web-1440", "/#/gallery/quick-add-plain", "New task"],
			["quick-add-plain.electron", "#/gallery/quick-add-plain", "New task"],
			["pair-phone.web-390", "/#/gallery/pair-phone", "Pair a phone"],
			["pair-phone.web-1440", "/#/gallery/pair-phone", "Pair a phone"],
			["pair-phone.electron", "#/gallery/pair-phone", "Pair a phone"],
			["task-detail.web-390", "/#/gallery/task-detail", "Pay rent"],
			["task-detail.web-1440", "/#/gallery/task-detail", "WAW Tasks"],
			["task-detail.electron", "#/gallery/task-detail", "WAW Tasks"],
			["task-detail-overlay.web-900", "/#/gallery/task-detail", "WAW Tasks"],
			["task-edit.web-1440", "/#/gallery/task-edit", "WAW Tasks"],
			["task-edit.electron", "#/gallery/task-edit", "WAW Tasks"],
			["due-picker.web-390", "/#/gallery/due-picker", "Due date"],
			["repeat-picker.web-390", "/#/gallery/repeat-picker", "Repeat"],
			[
				"priority-labels.web-390",
				"/#/gallery/priority-labels",
				"Priority and labels",
			],
			["delete-task.web-1440", "/#/gallery/delete-task", "Delete “Pay rent”?"],
			["quick-add-labels.web-390", "/#/gallery/quick-add-labels", "New task"],
			["quick-add-labels.web-1440", "/#/gallery/quick-add-labels", "New task"],
			["quick-add-labels.electron", "#/gallery/quick-add-labels", "New task"],
			["main.web-1440", "/#/gallery/main", "WAW Tasks"],
			["main.electron", "#/gallery/main", "WAW Tasks"],
			["today-tabs.web-390", "/#/gallery/today-tabs", "WAW Tasks"],
			["browse.web-390", "/#/gallery/browse", "WAW Tasks"],
			["status-menu.web-1440", "/#/gallery/status-menu", "WAW Tasks"],
			["inbox.web-390", "/#/gallery/inbox", "WAW Tasks"],
			["inbox.web-1440", "/#/gallery/inbox", "WAW Tasks"],
			["project.web-390", "/#/gallery/project", "WAW Tasks"],
			["archived.web-1440", "/#/gallery/archived", "WAW Tasks"],
			["move-picker.web-390", "/#/gallery/move-picker", "Move to"],
			["move-picker.web-1440", "/#/gallery/move-picker", "Move to"],
			["project-edit.web-1440", "/#/gallery/project-edit", "WAW Tasks"],
			["project-edit.electron", "#/gallery/project-edit", "WAW Tasks"],
			["edit-project.web-390", "/#/gallery/edit-project", "Edit project"],
			[
				"delete-project.web-1440",
				"/#/gallery/delete-project",
				"Delete “Home”?",
			],
			["edit-label.web-390", "/#/gallery/edit-label", "Edit label"],
			["edit-label.web-1440", "/#/gallery/edit-label", "Edit label"],
			["quick-add-project.web-390", "/#/gallery/quick-add-project", "New task"],
			[
				"quick-add-project.web-1440",
				"/#/gallery/quick-add-project",
				"New task",
			],
			["quick-add-project.electron", "#/gallery/quick-add-project", "New task"],
			["upcoming.web-1440", "/#/gallery/upcoming", "WAW Tasks"],
			["upcoming.electron", "#/gallery/upcoming", "WAW Tasks"],
			["upcoming.web-390", "/#/gallery/upcoming", "WAW Tasks"],
			["upcoming-later.web-1440", "/#/gallery/upcoming-later", "WAW Tasks"],
			["quick-add-day.web-1440", "/#/gallery/quick-add-day", "New task"],
			["search.web-390", "/#/gallery/search", "WAW Tasks"],
			["search-idle.web-390", "/#/gallery/search-idle", "WAW Tasks"],
			["search-picker.web-390", "/#/gallery/search-picker", "Project"],
			["search-picker.web-1440", "/#/gallery/search-picker", "Project"],
			["search.web-1440", "/#/gallery/search-save", "WAW Tasks"],
			["search.electron", "#/gallery/search-save", "WAW Tasks"],
			["filter-edit.web-390", "/#/gallery/filter-edit", "New filter"],
			["filter-view.web-1440", "/#/gallery/filter-view", "WAW Tasks"],
			["filter-view.web-390", "/#/gallery/filter-view", "WAW Tasks"],
			[
				"delete-filter.web-1440",
				"/#/gallery/delete-filter",
				"Delete filter “Priority 1”?",
			],
		]);
		expect(
			realScreens.flatMap((s) => (s.mockup === null ? [] : [[s.id, s.mockup]])),
		).toEqual([
			["connect.web-390", "docs/design/screens/mobile/Connect.png"],
			["connect.web-1440", "docs/design/screens/desktop/Connect.png"],
			["update-server.web-390", "docs/design/screens/mobile/UpdateServer.png"],
			["connect.electron", "docs/design/screens/desktop/Connect.png"],
			["connect.ios", "docs/design/screens/mobile/Connect.png"],
			["scan-qr.ios", "docs/design/screens/mobile/ScanQR.png"],
			["update-server.ios", "docs/design/screens/mobile/UpdateServer.png"],
			["today.web-390", "docs/design/screens/mobile/Main.png"],
			["today.web-1440", "docs/design/screens/desktop/Main.png"],
			["today.electron", "docs/design/screens/desktop/Main.png"],
			["today-done.web-390", "docs/design/screens/mobile/EmptyToday.png"],
			["today-done.web-1440", "docs/design/screens/desktop/States.png"],
			["today-done.electron", "docs/design/screens/desktop/States.png"],
			["today.ios", "docs/design/screens/mobile/Main.png"],
			["today-done.ios", "docs/design/screens/mobile/EmptyToday.png"],
			["quick-add.web-390", "docs/design/screens/mobile/QuickAdd.png"],
			["quick-add.web-1440", "docs/design/screens/desktop/QuickAdd.png"],
			["quick-add.electron", "docs/design/screens/desktop/QuickAdd.png"],
			["quick-add.ios", "docs/design/screens/mobile/QuickAdd.png"],
			["quick-add-plain.web-390", "docs/design/screens/mobile/QuickAdd.png"],
			["quick-add-plain.web-1440", "docs/design/screens/desktop/QuickAdd.png"],
			["quick-add-plain.electron", "docs/design/screens/desktop/QuickAdd.png"],
			["quick-add-plain.ios", "docs/design/screens/mobile/QuickAdd.png"],
			["pair-phone.web-1440", "docs/design/screens/desktop/Settings.png"],
			["pair-phone.electron", "docs/design/screens/desktop/Settings.png"],
			["task-detail.web-390", "docs/design/screens/mobile/Task.png"],
			["task-detail.web-1440", "docs/design/screens/desktop/Main.png"],
			["task-detail.electron", "docs/design/screens/desktop/Main.png"],
			["task-detail.ios", "docs/design/screens/mobile/Task.png"],
			["task-edit.web-1440", "docs/design/screens/desktop/TaskEdit.png"],
			["task-edit.electron", "docs/design/screens/desktop/TaskEdit.png"],
			["due-picker.web-390", "docs/design/screens/mobile/DatePicker.png"],
			["due-picker.ios", "docs/design/screens/mobile/DatePicker.png"],
			[
				"repeat-picker.web-390",
				"docs/design/screens/mobile/RepeatReminder.png",
			],
			["repeat-picker.ios", "docs/design/screens/mobile/RepeatReminder.png"],
			[
				"priority-labels.web-390",
				"docs/design/screens/mobile/PriorityLabels.png",
			],
			["priority-labels.ios", "docs/design/screens/mobile/PriorityLabels.png"],
			["quick-add-labels.web-390", "docs/design/screens/mobile/QuickAdd.png"],
			["quick-add-labels.web-1440", "docs/design/screens/desktop/QuickAdd.png"],
			["quick-add-labels.electron", "docs/design/screens/desktop/QuickAdd.png"],
			["quick-add-labels.ios", "docs/design/screens/mobile/QuickAdd.png"],
			["main.web-1440", "docs/design/screens/desktop/Main.png"],
			["main.electron", "docs/design/screens/desktop/Main.png"],
			["today-tabs.web-390", "docs/design/screens/mobile/Main.png"],
			["today-tabs.ios", "docs/design/screens/mobile/Main.png"],
			["browse.web-390", "docs/design/screens/mobile/Browse.png"],
			["browse.ios", "docs/design/screens/mobile/Browse.png"],
			["inbox.web-390", "docs/design/screens/mobile/Inbox.png"],
			["inbox.ios", "docs/design/screens/mobile/Inbox.png"],
			["project.web-390", "docs/design/screens/mobile/Project.png"],
			["project.ios", "docs/design/screens/mobile/Project.png"],
			["project-edit.web-1440", "docs/design/screens/desktop/Project.png"],
			["project-edit.electron", "docs/design/screens/desktop/Project.png"],
			["edit-project.web-390", "docs/design/screens/mobile/EditProject.png"],
			["edit-project.ios", "docs/design/screens/mobile/EditProject.png"],
			["quick-add-project.web-390", "docs/design/screens/mobile/QuickAdd.png"],
			[
				"quick-add-project.web-1440",
				"docs/design/screens/desktop/QuickAdd.png",
			],
			[
				"quick-add-project.electron",
				"docs/design/screens/desktop/QuickAdd.png",
			],
			["quick-add-project.ios", "docs/design/screens/mobile/QuickAdd.png"],
			["upcoming.web-1440", "docs/design/screens/desktop/Upcoming.png"],
			["upcoming.electron", "docs/design/screens/desktop/Upcoming.png"],
			["upcoming.web-390", "docs/design/screens/mobile/Upcoming.png"],
			["upcoming.ios", "docs/design/screens/mobile/Upcoming.png"],
			["search.web-390", "docs/design/screens/mobile/Search.png"],
			["search.web-1440", "docs/design/screens/desktop/Search.png"],
			["search.electron", "docs/design/screens/desktop/Search.png"],
			["filter-edit.web-390", "docs/design/screens/mobile/FilterEdit.png"],
			["search.ios", "docs/design/screens/mobile/Search.png"],
			["filter-edit.ios", "docs/design/screens/mobile/FilterEdit.png"],
		]);
	});
});
