import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import App from "./App.tsx";
import Gallery from "./Gallery.tsx";

// jsdom has no modal dialog methods.
beforeAll(() => {
	HTMLDialogElement.prototype.showModal = function showModal() {
		this.setAttribute("open", "");
	};
	HTMLDialogElement.prototype.close = function close() {
		this.removeAttribute("open");
		this.dispatchEvent(new Event("close"));
	};
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	window.location.hash = "";
	cleanup();
});

test("gallery names each project hue next to a decorative marker", () => {
	const { container } = render(<Gallery />);

	for (const name of [
		"Home",
		"Work",
		"Personal",
		"Errands",
		"Reading",
		"Archive",
	]) {
		expect(screen.getByText(name)).toBeDefined();
	}
	const markers = Array.from(
		container.querySelectorAll<HTMLElement>("[data-color]"),
	);
	expect(markers.map((marker) => marker.dataset.color)).toEqual([
		"red",
		"blue",
		"green",
		"amber",
		"violet",
		"black",
	]);
	for (const marker of markers) {
		expect(marker.getAttribute("aria-hidden")).toBe("true");
	}
	expect(markers[0]?.style.width).toBe("8px");
	expect(markers[0]?.style.borderRadius).toBe("3px");
});

test("gallery shows the four label chips on bg and on surface", () => {
	render(<Gallery />);

	for (const name of ["@money", "@calls", "@waiting", "@errands"]) {
		expect(screen.getAllByText(name)).toHaveLength(2);
	}
	const [onBg, onSurface] = screen.getAllByText("@waiting");
	expect(onBg?.style.color).toBe("rgb(138, 90, 0)");
	expect(onSurface?.style.color).toBe("rgb(122, 79, 0)");
});

test("group headers show the count when given, 0 included", () => {
	render(<Gallery />);

	expect(
		screen.getByRole("heading", { name: /Overdue/ }).textContent,
	).toContain("1");
	const today = screen
		.getAllByRole("heading", { name: /Today/ })
		.map((heading) => heading.textContent);
	expect(today).toHaveLength(2);
	expect(today[0]).toContain("3");
	expect(today[1]).toContain("0");
	expect(
		screen.getByRole("heading", { name: /Someday/ }).textContent,
	).not.toMatch(/\d/);
});

test("progress bars expose done of total and hide a zero total", () => {
	render(<Gallery />);

	const bars = screen.getAllByRole("progressbar");
	expect(bars.map((bar) => bar.getAttribute("aria-valuenow"))).toEqual([
		"0",
		"2",
		"7",
	]);
	expect(bars.map((bar) => bar.getAttribute("aria-valuemax"))).toEqual([
		"7",
		"7",
		"7",
	]);
	expect(screen.getByText("2 of 7 done")).toBeDefined();
	expect(screen.queryByText("0 of 0 done")).toBeNull();
});

function checkbox(name: string) {
	return screen.getByRole<HTMLInputElement>("checkbox", { name });
}

test("the rows page shows controlled checkbox examples", () => {
	render(<Gallery section="rows" />);

	expect(checkbox("Unchecked example").checked).toBe(false);
	expect(checkbox("Checked example").checked).toBe(true);

	fireEvent.click(checkbox("Unchecked example"));

	expect(checkbox("Unchecked example").checked).toBe(true);
});

test("the rows page shows the task row fixtures", () => {
	render(<Gallery section="rows" />);

	for (const title of [
		"Pay rent",
		"Review the pull request",
		"Buy milk",
		"Pick up the dry cleaning",
		"Call the landlord about the broken heating in the bathroom before the weekend",
	]) {
		expect(screen.getByText(title)).toBeDefined();
	}
	expect(screen.queryByText("P4")).toBeNull();
	expect(screen.getByText(/1 of 3 subtasks/)).toBeDefined();
	expect(screen.getByText("not synced yet")).toBeDefined();
	expect(
		screen
			.getByText("Review the pull request")
			.closest('[data-part="row"]')
			?.getAttribute("aria-current"),
	).toBe("true");
	expect(checkbox("Buy milk").checked).toBe(true);
	expect(checkbox("Pay rent").checked).toBe(false);

	fireEvent.click(checkbox("Pay rent"));

	expect(checkbox("Pay rent").checked).toBe(true);
});

function statusWith(text: string) {
	const status = screen
		.getAllByRole("status")
		.find((element) => element.textContent?.includes(text));
	if (!status) throw new Error(`no status contains "${text}"`);
	return status;
}

function press(name: string) {
	fireEvent.click(screen.getByRole("button", { name }));
}

function descriptionOf(field: HTMLElement) {
	const id = field.getAttribute("aria-describedby") ?? "";
	return document.getElementById(id)?.textContent;
}

test("AC-30 Controls shows the waiting count and Retry", () => {
	render(<Gallery section="controls" />);

	expect(statusWith("Working offline").textContent).toContain(
		"3 changes are saved on this computer and will sync when the server is reachable.",
	);
	expect(screen.getByText("Selected: none")).toBeDefined();

	press("Retry");

	expect(screen.getByText("Selected: Retry")).toBeDefined();
});

test("AC-35 Controls shows the update presentation", () => {
	render(<Gallery section="controls" />);

	expect(statusWith("Your server needs an update").textContent).toContain(
		"It runs API v1, this app supports v2. Newer features stay off until you update.",
	);

	press("How to update");

	expect(screen.getByText("Selected: How to update")).toBeDefined();
});

test("AC-28 Controls shows the Connect fields and the reachable result", () => {
	render(<Gallery section="controls" />);

	const address = screen.getByLabelText<HTMLInputElement>("Server address");
	expect(address.type).toBe("url");
	expect(address.value).toBe("https://tasks.example.com");
	expect(descriptionOf(address)).toBe("Enter its address to continue.");
	fireEvent.change(address, {
		target: { value: "https://other.example.com" },
	});
	expect(address.value).toBe("https://other.example.com");

	const token = screen.getByLabelText<HTMLInputElement>("Access token");
	expect(token.type).toBe("password");
	expect(token.value).toBe("example-only");
	expect(token.getAttribute("aria-invalid")).toBe("true");
	expect(descriptionOf(token)).toBe("Enter a valid access token.");

	fireEvent.change(token, { target: { value: "example-only-2" } });

	expect(token.value).toBe("example-only-2");
	expect(token.getAttribute("aria-invalid")).toBeNull();
	expect(screen.queryByText("Enter a valid access token.")).toBeNull();

	fireEvent.change(token, { target: { value: "example-only" } });

	expect(token.getAttribute("aria-invalid")).toBeNull();

	const banner = statusWith("Server reachable · API v1").closest("[data-tone]");
	expect(banner?.getAttribute("data-tone")).toBe("success");
	expect(banner?.querySelector("button")).toBeNull();
});

test("Controls buttons report their selection and the disabled one does not", () => {
	render(<Gallery section="controls" />);

	press("Connect");
	expect(screen.getByText("Selected: Connect")).toBeDefined();

	const again = screen.getByRole<HTMLButtonElement>("button", {
		name: "Check again",
	});
	expect(again.disabled).toBe(true);
	fireEvent.click(again);
	expect(screen.getByText("Selected: Connect")).toBeDefined();

	press("Continue with limited features");
	expect(
		screen.getByText("Selected: Continue with limited features"),
	).toBeDefined();

	press("How to deploy with Docker");
	expect(screen.getByText("Selected: How to deploy with Docker")).toBeDefined();
});

function checkedNames(role: "radio" | "checkbox") {
	return screen
		.getAllByRole<HTMLInputElement>(role)
		.filter((input) => input.checked)
		.map(
			(input) =>
				input.getAttribute("aria-label") ?? input.closest("label")?.textContent,
		);
}

function group(name: string) {
	return screen.getByRole("group", { name });
}

test("Pickers starts with P1, @money, Red, Green, monthly and two reminders", () => {
	render(<Gallery section="pickers" />);

	expect(checkedNames("radio")).toEqual([
		"P1",
		"Red",
		"Green",
		"Every month on the 1st",
	]);
	expect(checkedNames("checkbox")).toEqual([
		"@money6 tasks",
		"At the time of the task",
		"1 day before",
	]);
	expect(group("Color").querySelector("legend")?.textContent).toBe(
		"Color · Red",
	);
	expect(group("Label color").querySelector("legend")?.textContent).toBe(
		"Label color · Green",
	);
});

test("Pickers updates the previews", () => {
	render(<Gallery section="pickers" />);
	const preview = () =>
		screen
			.getByRole("region", { name: "Project colour" })
			.querySelector<HTMLElement>("[data-color]")?.dataset.color;
	expect(preview()).toBe("red");

	fireEvent.click(screen.getByRole("radio", { name: "P2" }));
	fireEvent.click(within(group("Color")).getByRole("radio", { name: "Blue" }));
	fireEvent.click(checkbox("@calls 3 tasks"));

	expect(
		screen.getByRole<HTMLInputElement>("radio", { name: "P2" }).checked,
	).toBe(true);
	expect(preview()).toBe("blue");
	expect(checkbox("@money 6 tasks").checked).toBe(true);
	expect(checkbox("@calls 3 tasks").checked).toBe(true);

	expect(screen.queryByText("Selected: New label")).toBeNull();
	press("New label");
	expect(screen.getByText("Selected: New label")).toBeDefined();
});

test("REQ-003 AC-14: a specific-time reminder is added once and kept with the others", () => {
	render(<Gallery section="pickers" />);
	expect(screen.queryByRole("checkbox", { name: "At 10:00" })).toBeNull();

	press("At a specific time");
	press("At a specific time");

	expect(screen.getAllByRole("checkbox", { name: "At 10:00" })).toHaveLength(1);
	expect(checkbox("At 10:00").checked).toBe(true);
	expect(checkbox("At the time of the task").checked).toBe(true);
	expect(checkbox("1 day before").checked).toBe(true);
});

// Answers the "(width < Npx)" queries as a viewport of the given width would.
function stubViewport(width: number) {
	vi.stubGlobal("matchMedia", (query: string) => ({
		matches: width < Number(/\d+/.exec(query)?.[0]),
		addEventListener: () => {},
		removeEventListener: () => {},
	}));
}

function heading(level: 1 | 2, name: string) {
	return screen.getByRole("heading", { level, name });
}

test("REQ-004: narrow navigation shows the tab bar and Add only on Today", () => {
	stubViewport(390);
	render(<Gallery section="navigation" />);

	expect(heading(1, "Navigation")).toBeDefined();
	expect(screen.getByRole("link", { name: "Back" }).getAttribute("href")).toBe(
		"#/gallery",
	);
	expect(screen.queryByRole("complementary")).toBeNull();
	expect(screen.getByRole("navigation", { name: "Main" })).toBeDefined();
	expect(heading(2, "Today")).toBeDefined();
	for (const line of [
		"Sun 22 Nov · 5 tasks left",
		"2 of 7 done",
		"Send the invoice to the client",
		"Pay rent",
		"Review the pull request",
	]) {
		expect(screen.getByText(line)).toBeDefined();
	}
	expect(screen.queryByText("Selected: Add task")).toBeNull();
	press("Add task");
	expect(screen.getByText("Selected: Add task")).toBeDefined();

	press("Browse");

	expect(heading(2, "Browse")).toBeDefined();
	expect(screen.getByText("Inbox")).toBeDefined();
	expect(screen.getByText("home-server · synced")).toBeDefined();
	expect(screen.queryByText("Pay rent")).toBeNull();
	expect(screen.queryByRole("button", { name: "Add task" })).toBeNull();

	for (const name of ["Upcoming", "Search"]) {
		press(name);
		expect(heading(2, name)).toBeDefined();
		expect(screen.queryByRole("button", { name: "Add task" })).toBeNull();
	}

	press("Today");

	expect(heading(2, "Today")).toBeDefined();
	expect(screen.getByRole("button", { name: "Add task" })).toBeDefined();
});

test("REQ-004 AC-20 presentation: wide navigation shows the sidebar", () => {
	stubViewport(1440);
	render(<Gallery section="navigation" />);

	expect(heading(1, "Navigation")).toBeDefined();
	expect(screen.getByRole("link", { name: "Back" }).getAttribute("href")).toBe(
		"#/gallery",
	);
	expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
	const sidebar = within(
		screen.getByRole("navigation", { name: "Sidebar" })
			.parentElement as HTMLElement,
	);
	for (const name of [
		"Inbox, 3 tasks",
		"Today, 5 tasks",
		"Upcoming",
		"Home, 5 tasks",
		"Work, 9 tasks",
		"Personal, 4 tasks",
		"@money",
		"@calls",
		"@waiting",
		"@errands",
		"Priority 1, 3 tasks",
		"This week at work, 5 tasks",
	]) {
		expect(sidebar.getByRole("link", { name }).getAttribute("href")).toBe(
			"#/gallery/navigation",
		);
	}
	expect(sidebar.getByText("home-server · synced")).toBeDefined();
	expect(
		sidebar
			.getByRole("link", { name: "Today, 5 tasks" })
			.getAttribute("aria-current"),
	).toBe("page");
	expect(heading(2, "Today")).toBeDefined();

	fireEvent.click(sidebar.getByRole("link", { name: "Home, 5 tasks" }));

	expect(heading(2, "Home")).toBeDefined();
	expect(
		sidebar
			.getByRole("link", { name: "Home, 5 tasks" })
			.getAttribute("aria-current"),
	).toBe("page");

	press("Add task");
	expect(screen.getByText("Selected: Add task")).toBeDefined();
});

const realLocation = window.location;

// jsdom serves the tests over http, where App signs in to its server. This is the
// same location as the Electron file build reads it; all but the protocol is real.
function openAsFileBuild() {
	vi.stubGlobal(
		"location",
		new Proxy({} as Location, {
			get: (_, key) =>
				key === "protocol" ? "file:" : Reflect.get(realLocation, key),
			set: (_, key, value) => Reflect.set(realLocation, key, value),
		}),
	);
}

function openGalleryRoute(hash: string, width: number, gallery = true) {
	const fetchStub = vi.fn(() => new Promise<Response>(() => {}));
	vi.stubGlobal("fetch", fetchStub);
	openAsFileBuild();
	stubViewport(width);
	vi.stubEnv("DEV", false);
	vi.stubEnv("VITE_WAW_GALLERY", gallery ? "1" : undefined);
	window.location.hash = hash;
	render(<App />);
	return fetchStub;
}

const TODAY_LINE = "Sun 22 Nov · 5 tasks left";

test("REQ-002 AC-08 gallery task-detail at 1440: Today with the panel beside it", () => {
	openGalleryRoute("#/gallery/task-detail", 1440);

	expect(heading(1, "WAW Tasks")).toBeDefined();
	expect(screen.getByText(TODAY_LINE)).toBeDefined();
	expect(heading(2, "Pay rent")).toBeDefined();
	expect(screen.getByText("SUBTASKS · 1 OF 3")).toBeDefined();
	expect(screen.getByText("Repeats monthly · next on Tue 1 Dec")).toBeDefined();
	expect(screen.getByRole("button", { name: "Close panel" })).toBeDefined();
	expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
	expect(document.querySelector('[data-part="detail-scrim"]')).toBeNull();
	expect(document.querySelector("dialog[open]")).toBeNull();
});

test("REQ-002 gallery task-detail at 900 shows the panel in a modal overlay over Today", () => {
	openGalleryRoute("#/gallery/task-detail", 900);

	const dialog = within(screen.getByRole("dialog"));
	expect(
		dialog.getByRole("heading", { level: 2, name: "Pay rent" }),
	).toBeDefined();
	expect(screen.getByText(TODAY_LINE)).toBeDefined();
	expect(document.querySelector('[data-part="detail-scrim"]')).toBeNull();
});

test("gallery task-detail at 390 is the full screen", () => {
	openGalleryRoute("#/gallery/task-detail", 390);

	expect(heading(1, "Pay rent")).toBeDefined();
	expect(screen.getByRole("button", { name: "Back" })).toBeDefined();
	expect(screen.queryByRole("heading", { name: "WAW Tasks" })).toBeNull();
	expect(screen.queryByRole("button", { name: "Close panel" })).toBeNull();
});

test("REQ-002 gallery delete-task shows the confirm naming the subtasks", () => {
	openGalleryRoute("#/gallery/delete-task", 1440);

	const dialog = within(
		screen.getByRole("dialog", { name: "Delete “Pay rent”?" }),
	);
	expect(dialog.getByText("Its 3 subtasks are deleted with it.")).toBeDefined();
	expect(dialog.getByRole("button", { name: "Cancel" })).toBeDefined();
	expect(dialog.getByRole("button", { name: "Delete" })).toBeDefined();
});

test("the task-detail and delete-task routes open only in a gallery build", () => {
	for (const hash of ["#/gallery/task-detail", "#/gallery/delete-task"]) {
		const fetchOff = openGalleryRoute(hash, 1440, false);
		expect(screen.queryByRole("heading", { name: "Pay rent" })).toBeNull();
		expect(
			screen.queryByRole("dialog", { name: "Delete “Pay rent”?" }),
		).toBeNull();
		expect(fetchOff).not.toHaveBeenCalled();
		cleanup();

		openGalleryRoute(hash, 1440);
		if (hash === "#/gallery/task-detail") {
			expect(screen.getByRole("heading", { name: "Pay rent" })).toBeDefined();
		} else {
			expect(
				screen.getByRole("dialog", { name: "Delete “Pay rent”?" }),
			).toBeDefined();
		}
		cleanup();
	}
});

test("REQ-005 AC-22 gallery quick-add-labels at 1440: @money green in the field and the chip, Set labels, the @label hint, calendar and Repeat", () => {
	openGalleryRoute("#/gallery/quick-add-labels", 1440);

	const dialog = screen.getByRole("dialog", { name: "New task" });
	const span = dialog.querySelector<HTMLElement>(
		'[data-part="mirror"] [data-kind="label"]',
	);
	expect(span?.textContent).toBe("@money");
	expect(span?.getAttribute("data-color")).toBe("green");
	expect(span?.style.backgroundColor).toBe("rgb(238, 246, 241)");
	const chip = dialog.querySelector<HTMLElement>('li[data-kind="label"]');
	expect(chip?.textContent).toBe("@money");
	expect(chip?.getAttribute("data-color")).toBe("green");
	expect(chip?.style.color).toBe("rgb(27, 105, 67)");
	const inside = within(dialog);
	expect(inside.getByRole("button", { name: "Set labels" })).toBeDefined();
	expect(
		inside.getByText("Type it the way you say it: dates, p1 to p4, @label."),
	).toBeDefined();
	fireEvent.click(inside.getByRole("button", { name: "Set date" }));
	expect(inside.getByRole("button", { name: "Next month" })).toBeDefined();
	expect(inside.getByRole("button", { name: /^Repeat/ })).toBeDefined();
});

test("gallery quick-add-labels at 390 is the sheet with heading New task", () => {
	openGalleryRoute("#/gallery/quick-add-labels", 390);

	expect(screen.getByRole("heading", { name: "New task" })).toBeDefined();
	expect(screen.getByRole("button", { name: "Set labels" })).toBeDefined();
});

test("REQ-005 AC-23 gallery quick-add-day at 1440: the chip Thu 26 Nov in Understood as", () => {
	openGalleryRoute("#/gallery/quick-add-day", 1440);

	const dialog = screen.getByRole("dialog", { name: "New task" });
	const chip = dialog.querySelector<HTMLElement>('li[data-kind="date"]');
	expect(chip?.textContent).toBe("Thu 26 Nov");
});

test("the quick-add-labels route opens only in a gallery build", () => {
	const fetchOff = openGalleryRoute("#/gallery/quick-add-labels", 1440, false);
	expect(screen.queryByRole("dialog", { name: "New task" })).toBeNull();
	expect(fetchOff).not.toHaveBeenCalled();
	cleanup();

	openGalleryRoute("#/gallery/quick-add-labels", 1440);
	expect(screen.getByRole("dialog", { name: "New task" })).toBeDefined();
});

test("REQ-005 AC-22 AC-23 gallery quick-add-project at 1440: #Home with the red marker in the field, the chip Home with the marker, @money green, the #project hint", () => {
	openGalleryRoute("#/gallery/quick-add-project", 1440);

	const dialog = screen.getByRole("dialog", { name: "New task" });
	const project = dialog.querySelector<HTMLElement>(
		'[data-part="mirror"] span[data-kind="project"]',
	);
	expect(project?.textContent).toBe("#Home");
	expect(project?.getAttribute("data-color")).toBe("red");
	expect(
		project?.querySelector('span[aria-hidden="true"][data-color="red"]'),
	).not.toBeNull();
	const chip = dialog.querySelector<HTMLElement>('li[data-kind="project"]');
	expect(chip?.textContent).toBe("Home");
	expect(chip?.getAttribute("data-color")).toBe("red");
	expect(
		chip?.querySelector('span[aria-hidden="true"][data-color="red"]'),
	).not.toBeNull();
	const label = dialog.querySelector<HTMLElement>(
		'[data-part="mirror"] [data-kind="label"]',
	);
	expect(label?.textContent).toBe("@money");
	expect(label?.getAttribute("data-color")).toBe("green");
	expect(
		within(dialog).getByText(
			"Type it the way you say it: dates, p1 to p4, #project, @label.",
		),
	).toBeDefined();
});

test("gallery quick-add-project at 390 is the sheet with heading New task", () => {
	openGalleryRoute("#/gallery/quick-add-project", 390);

	expect(screen.getByRole("heading", { name: "New task" })).toBeDefined();
	expect(
		document.querySelector('li[data-kind="project"][data-color="red"]')
			?.textContent,
	).toBe("Home");
});

test("the quick-add-project route opens only in a gallery build", () => {
	const fetchOff = openGalleryRoute("#/gallery/quick-add-project", 1440, false);
	expect(screen.queryByRole("dialog", { name: "New task" })).toBeNull();
	expect(fetchOff).not.toHaveBeenCalled();
	cleanup();

	openGalleryRoute("#/gallery/quick-add-project", 1440);
	expect(screen.getByRole("dialog", { name: "New task" })).toBeDefined();
});

test("REQ-002 AC-08 gallery task-detail at 1440: the Today row Pay rent shows @money, 1 of 3 subtasks and is selected", () => {
	openGalleryRoute("#/gallery/task-detail", 1440);

	const rows = Array.from(
		document.querySelectorAll<HTMLElement>('[data-part="row"]'),
	).filter(
		(row) => within(row).queryByRole("checkbox", { name: "Pay rent" }) !== null,
	);
	expect(rows).toHaveLength(1);
	const row = rows[0] as HTMLElement;
	expect(row.getAttribute("aria-current")).toBe("true");
	expect(row.textContent).toContain("@money");
	expect(row.textContent).toContain("1 of 3 subtasks");
});

function pressed(name: string) {
	return screen.getByRole("button", { name }).getAttribute("aria-pressed");
}

test("REQ-002 gallery task-edit at 1440: Today with the edit panel", () => {
	openGalleryRoute("#/gallery/task-edit", 1440);

	expect(heading(1, "WAW Tasks")).toBeDefined();
	expect(heading(2, "Send the weekly report")).toBeDefined();
	expect(pressed("Mon 23 Nov 2026")).toBe("true");
	expect(
		screen.getByRole<HTMLInputElement>("radio", { name: "P2" }).checked,
	).toBe(true);
	expect(pressed("@waiting")).toBe("true");
	expect(screen.getByRole("button", { name: "Done" })).toBeDefined();
	expect(screen.queryByText("REMIND ME")).toBeNull();
});

test("gallery due-picker at 390 is the date sheet", () => {
	openGalleryRoute("#/gallery/due-picker", 390);

	expect(screen.getByRole("dialog", { name: "Due date" })).toBeDefined();
	expect(heading(1, "Due date")).toBeDefined();
	expect(screen.getByText("November 2026")).toBeDefined();
	expect(pressed("Mon 23 Nov 2026")).toBe("true");
	expect(screen.getByLabelText<HTMLInputElement>("Time").value).toBe("10:00");
	expect(screen.getByRole("button", { name: /^Repeat/ }).textContent).toContain(
		"Never",
	);

	press("Next month");

	expect(screen.getByText("December 2026")).toBeDefined();
});

test("REQ-003 gallery repeat-picker at 390", () => {
	openGalleryRoute("#/gallery/repeat-picker", 390);

	expect(heading(1, "Repeat")).toBeDefined();
	expect(
		screen.getByRole<HTMLInputElement>("radio", {
			name: "Every month on the 1st",
		}).checked,
	).toBe(true);
	expect(screen.getByRole("button", { name: "Back" })).toBeDefined();
	expect(
		screen.getByText(
			"Next one appears after you complete this one: Tue 1 Dec, 09:00.",
		),
	).toBeDefined();
});

test("gallery priority-labels at 390", () => {
	openGalleryRoute("#/gallery/priority-labels", 390);

	expect(heading(1, "Priority and labels")).toBeDefined();
	expect(
		screen.getByRole<HTMLInputElement>("radio", { name: "P1" }).checked,
	).toBe(true);
	const checked = screen
		.getAllByRole<HTMLInputElement>("checkbox")
		.filter((c) => c.checked);
	expect(checked).toHaveLength(1);
	expect(checked[0]).toBe(
		screen.getByRole("checkbox", { name: /@money.*6 tasks/ }),
	);
	expect(
		screen.getByRole("searchbox", { name: "Find or create a label" }),
	).toBeDefined();
	expect(screen.getByRole("button", { name: "New label" })).toBeDefined();
	expect(screen.getByRole("button", { name: "Done" })).toBeDefined();
	expect(screen.getByRole("button", { name: "Back" })).toBeDefined();
});

test("REQ-004 AC-20 #/gallery/main at 1440: sidebar, Today with project markers, h1 WAW Tasks", async () => {
	const fetchStub = openGalleryRoute("#/gallery/main", 1440);

	expect(heading(1, "WAW Tasks")).toBeDefined();
	const sidebar = within(
		await screen.findByRole("navigation", { name: "Sidebar" }),
	);
	expect(
		await sidebar.findByRole("link", { name: "Inbox, 3 tasks" }),
	).toBeDefined();
	expect(sidebar.getByRole("button", { name: "New project" })).toBeDefined();
	expect(heading(2, "Today")).toBeDefined();
	const project = (await screen.findByRole("checkbox", { name: "Pay rent" }))
		.closest('[data-part="row"]')
		?.querySelector('[data-part="project"]');
	expect(project?.textContent).toBe("Home");
	expect(
		project?.querySelector("[data-color]")?.getAttribute("data-color"),
	).toBe("red");
	expect(fetchStub).not.toHaveBeenCalled();
});

test("REQ-004 AC-20 #/gallery/today-tabs at 390: tab bar Today, Upcoming, Search and Browse with Add task", () => {
	const fetchStub = openGalleryRoute("#/gallery/today-tabs", 390);

	const main = screen.getByRole("navigation", { name: "Main" });
	expect(
		Array.from(main.querySelectorAll("button")).map((tab) => tab.textContent),
	).toEqual(["Today", "Upcoming", "Search", "Browse"]);
	expect(screen.getByRole("button", { name: "Add task" })).toBeDefined();
	expect(heading(1, "WAW Tasks")).toBeDefined();
	expect(heading(2, "Today")).toBeDefined();
	expect(fetchStub).not.toHaveBeenCalled();
});

test("REQ-004 AC-20 #/gallery/browse at 390: Browse with home-server · connected", async () => {
	const fetchStub = openGalleryRoute("#/gallery/browse", 390);

	expect(heading(2, "Browse")).toBeDefined();
	expect(
		await screen.findByRole("button", { name: "home-server · connected" }),
	).toBeDefined();
	expect(
		await screen.findByRole("link", { name: "Priority 1, 3 tasks" }),
	).toBeDefined();
	expect(
		screen.getByRole("link", { name: "This week at work, 5 tasks" }),
	).toBeDefined();
	expect(screen.queryByRole("button", { name: "Add task" })).toBeNull();
	expect(fetchStub).not.toHaveBeenCalled();
});

test("REQ-004 AC-19 #/gallery/search at 390: Search, rent, Project: Home, 2 open tasks, Done on 1 Oct · Home, Save as filter", () => {
	const fetchStub = openGalleryRoute("#/gallery/search", 390);

	expect(heading(1, "WAW Tasks")).toBeDefined();
	expect(heading(2, "Search")).toBeDefined();
	expect(
		screen.getByRole<HTMLInputElement>("searchbox", { name: "Search tasks" })
			.value,
	).toBe("rent");
	expect(screen.getByRole("button", { name: "Project: Home" })).toBeDefined();
	expect(heading(2, "2 open tasks")).toBeDefined();
	expect(screen.getByText(/Done on 1 Oct · Home/)).toBeDefined();
	expect(screen.getByRole("button", { name: "Save as filter" })).toBeDefined();
	expect(fetchStub).not.toHaveBeenCalled();
});

test("REQ-004 #/gallery/search-idle at 390: the idle line", () => {
	const fetchStub = openGalleryRoute("#/gallery/search-idle", 390);

	expect(heading(1, "WAW Tasks")).toBeDefined();
	expect(heading(2, "Search")).toBeDefined();
	expect(
		screen.getByText("Type to search your tasks, or pick a condition."),
	).toBeDefined();
	expect(screen.queryByRole("checkbox")).toBeNull();
	expect(fetchStub).not.toHaveBeenCalled();
});

test("REQ-004 AC-19 #/gallery/search-picker at 390: the Project sheet with Any, Inbox, Home ticked", async () => {
	const fetchStub = openGalleryRoute("#/gallery/search-picker", 390);

	const sheet = within(await screen.findByRole("dialog", { name: "Project" }));
	expect(
		sheet.getByRole("heading", { level: 1, name: "Project" }),
	).toBeDefined();
	expect(sheet.getByRole("radio", { name: "Any" })).toBeDefined();
	expect(sheet.getByRole("radio", { name: "Inbox" })).toBeDefined();
	expect(
		sheet.getByRole<HTMLInputElement>("radio", { name: "Home" }).checked,
	).toBe(true);
	expect(fetchStub).not.toHaveBeenCalled();
});

test("REQ-004 AC-19 #/gallery/search-picker at 1440: the Project picker is a non-modal dialog", async () => {
	const fetchStub = openGalleryRoute("#/gallery/search-picker", 1440);

	expect(heading(1, "Project")).toBeDefined();
	const picker = within(await screen.findByRole("dialog", { name: "Project" }));
	expect(picker.getByRole("radio", { name: "Any" })).toBeDefined();
	expect(
		picker.getByRole<HTMLInputElement>("radio", { name: "Home" }).checked,
	).toBe(true);
	const dialog = screen.getByRole("dialog", { name: "Project" });
	expect(dialog.getAttribute("aria-modal")).not.toBe("true");
	// The page behind it stays in the accessibility tree.
	expect(heading(2, "Search")).toBeDefined();
	expect(
		screen
			.getByRole("link", { name: "Search" })
			.closest('[aria-hidden="true"]'),
	).toBeNull();
	expect(fetchStub).not.toHaveBeenCalled();
});

function selectedText(name: string) {
	const select = screen.getByRole<HTMLSelectElement>("combobox", { name });
	return select.selectedOptions[0]?.textContent;
}

test("REQ-006 AC-26 #/gallery/search-save at 1440: Save as filter panel with Name rent, Text has rent, Project is Home, Matches 2 open tasks now. and the bot note", async () => {
	const fetchStub = openGalleryRoute("#/gallery/search-save", 1440);

	expect(heading(1, "Save as filter")).toBeDefined();
	expect(
		screen.getByRole<HTMLInputElement>("textbox", { name: "Name" }).value,
	).toBe("rent");
	expect(
		screen.getByRole<HTMLInputElement>("textbox", { name: "Text has" }).value,
	).toBe("rent");
	expect(selectedText("Project is")).toBe("Home");
	expect(
		await screen.findByText("Matches 2 open tasks now.", { exact: false }),
	).toBeDefined();
	expect(
		screen.getByText(
			"Bots see saved filters too, so WAW Bot can fetch this list by name.",
			{
				exact: false,
			},
		),
	).toBeDefined();
	expect(fetchStub).not.toHaveBeenCalled();
});

test("#/gallery/filter-edit at 390: New filter, Project is Work, Due is This week, Matches now · 5 tasks, three rows, and 2 more", async () => {
	const fetchStub = openGalleryRoute("#/gallery/filter-edit", 390);

	expect(heading(1, "New filter")).toBeDefined();
	expect(selectedText("Project is")).toBe("Work");
	expect(selectedText("Due is")).toBe("This week");
	expect(
		await screen.findByRole("heading", { name: "Matches now · 5 tasks" }),
	).toBeDefined();
	for (const title of [
		"Send the weekly report",
		"Prepare the release notes",
		"Review the pull request",
	]) {
		expect(screen.getByText(title)).toBeDefined();
	}
	expect(screen.getByText("and 2 more")).toBeDefined();
	expect(fetchStub).not.toHaveBeenCalled();
});

test.each([1440, 390])(
	"REQ-004 #/gallery/filter-view at %i: This week at work, 5 tasks, 1 completed · Show",
	async (width) => {
		const fetchStub = openGalleryRoute("#/gallery/filter-view", width);

		expect(heading(1, "WAW Tasks")).toBeDefined();
		expect(
			await screen.findByRole("heading", {
				level: 2,
				name: "This week at work",
			}),
		).toBeDefined();
		expect(await screen.findByText("5 tasks")).toBeDefined();
		expect(
			await screen.findByRole("button", { name: "1 completed · Show" }),
		).toBeDefined();
		expect(fetchStub).not.toHaveBeenCalled();
	},
);

test("the search gallery routes open only in a gallery build", async () => {
	const routes: [string, number, string][] = [
		["#/gallery/search", 390, "2 open tasks"],
		[
			"#/gallery/search-idle",
			390,
			"Type to search your tasks, or pick a condition.",
		],
		["#/gallery/search-picker", 1440, "Project"],
		["#/gallery/search-save", 1440, "Save as filter"],
		["#/gallery/filter-edit", 390, "New filter"],
		["#/gallery/filter-view", 1440, "This week at work"],
	];
	for (const [hash, width, text] of routes) {
		const fetchOff = openGalleryRoute(hash, width, false);
		expect(screen.queryAllByText(text)).toHaveLength(0);
		expect(screen.queryByRole("heading", { name: text })).toBeNull();
		expect(
			screen.queryByRole("searchbox", { name: "Search tasks" }),
		).toBeNull();
		expect(fetchOff).not.toHaveBeenCalled();
		cleanup();

		openGalleryRoute(hash, width);
		await waitFor(() =>
			expect(
				screen.queryAllByText(text)[0] ??
					screen.queryByRole("heading", { name: text }),
			).not.toBeNull(),
		);
		cleanup();
	}
});

test("REQ-004 AC-20 #/gallery/status-menu at 1440: the status popover is open with Pair a phone and Sign out", async () => {
	const fetchStub = openGalleryRoute("#/gallery/status-menu", 1440);

	const status = await screen.findByRole("button", {
		name: "home-server · connected",
	});
	expect(status.getAttribute("aria-expanded")).toBe("true");
	expect(screen.getByRole("button", { name: "Pair a phone" })).toBeDefined();
	expect(screen.getByRole("button", { name: "Sign out" })).toBeDefined();
	expect(fetchStub).not.toHaveBeenCalled();
});

test("REQ-002 AC-06 #/gallery/inbox at 390: Inbox, 3 to sort, the note, No date and Move", async () => {
	const fetchStub = openGalleryRoute("#/gallery/inbox", 390);

	expect(heading(2, "Inbox")).toBeDefined();
	expect(await screen.findByText("3 to sort")).toBeDefined();
	expect(
		screen.getByText(
			"Everything you capture without a project lands here. Sort it when you have a minute.",
		),
	).toBeDefined();
	expect(screen.getByText("Idea: a weekly review routine")).toBeDefined();
	expect(screen.getAllByText("No date").length).toBeGreaterThan(0);
	expect(screen.getAllByRole("button", { name: "Move" })).toHaveLength(3);
	expect(fetchStub).not.toHaveBeenCalled();
});

test("REQ-002 AC-07 #/gallery/project at 390: Home, 5 tasks, Bills 2, Repairs 2, No section 1, Add section", async () => {
	const fetchStub = openGalleryRoute("#/gallery/project", 390);

	expect(await screen.findByRole("heading", { name: "Home" })).toBeDefined();
	expect(screen.getByText("5 tasks")).toBeDefined();
	for (const [name, count] of [
		["Bills", "2"],
		["Repairs", "2"],
		["No section", "1"],
	]) {
		const header = screen.getByText(name as string).parentElement;
		expect(header?.textContent).toContain(count as string);
	}
	expect(screen.getByRole("button", { name: "Add section" })).toBeDefined();
	expect(fetchStub).not.toHaveBeenCalled();
});

test("REQ-002 AC-07 #/gallery/archived at 1440: the banner and Unarchive, no checkboxes", async () => {
	const fetchStub = openGalleryRoute("#/gallery/archived", 1440);

	expect(await screen.findByText("This project is archived.")).toBeDefined();
	expect(screen.getByRole("button", { name: "Unarchive" })).toBeDefined();
	expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
	expect(screen.queryByRole("button", { name: "Add section" })).toBeNull();
	expect(fetchStub).not.toHaveBeenCalled();
});

test.each([1440, 390])(
	"REQ-002 AC-12 #/gallery/move-picker at %i: Move to with Inbox, Home and Bills",
	async (width) => {
		const fetchStub = openGalleryRoute("#/gallery/move-picker", width);

		const picker = within(
			await screen.findByRole("dialog", { name: "Move to" }),
		);
		expect(picker.getByRole("heading", { name: "Move to" })).toBeDefined();
		expect(picker.getByText("Inbox")).toBeDefined();
		expect(picker.getByText("Home")).toBeDefined();
		expect(await picker.findByText("Bills")).toBeDefined();
		expect(fetchStub).not.toHaveBeenCalled();
	},
);

test("REQ-002 AC-12 gallery task-detail at 1440 shows the breadcrumb Home / Bills", () => {
	openGalleryRoute("#/gallery/task-detail", 1440);

	expect(screen.getByRole("button", { name: "Home / Bills" })).toBeDefined();
});

test("the P11 gallery routes open only in a gallery build", async () => {
	const routes: [string, number, string][] = [
		["#/gallery/inbox", 390, "3 to sort"],
		["#/gallery/project", 390, "Add section"],
		["#/gallery/archived", 1440, "This project is archived."],
		["#/gallery/move-picker", 1440, "Move to"],
	];
	for (const [hash, width, text] of routes) {
		const fetchOff = openGalleryRoute(hash, width, false);
		expect(screen.queryByText(text)).toBeNull();
		expect(screen.queryByRole("button", { name: text })).toBeNull();
		expect(fetchOff).not.toHaveBeenCalled();
		cleanup();

		openGalleryRoute(hash, width);
		await waitFor(() =>
			expect(
				screen.queryByText(text) ??
					screen.queryByRole("button", { name: text }),
			).not.toBeNull(),
		);
		cleanup();
	}
});

test("REQ-002 #/gallery/project-edit at 1440: the Edit project panel beside the Home project", async () => {
	const fetchStub = openGalleryRoute("#/gallery/project-edit", 1440);

	expect(heading(1, "Edit project")).toBeDefined();
	expect(screen.getByRole("button", { name: "Save changes" })).toBeDefined();
	expect(screen.getByRole("button", { name: "Archive" })).toBeDefined();
	expect(screen.getByRole("button", { name: "Delete project" })).toBeDefined();
	expect(
		await screen.findByRole("heading", { level: 2, name: "Home" }),
	).toBeDefined();
	expect(document.querySelector("dialog[open]")).toBeNull();
	expect(fetchStub).not.toHaveBeenCalled();
});

test("REQ-002 #/gallery/edit-project at 390: the full-screen Edit project with Save and Pin to the top of Browse", () => {
	const fetchStub = openGalleryRoute("#/gallery/edit-project", 390);

	expect(heading(1, "Edit project")).toBeDefined();
	expect(screen.getByRole("button", { name: "Save" })).toBeDefined();
	expect(screen.getByLabelText("Pin to the top of Browse")).toBeDefined();
	expect(fetchStub).not.toHaveBeenCalled();
});

test("REQ-002 #/gallery/delete-project at 1440: the confirm 'Delete “Home”?' with the counts in its body", async () => {
	const fetchStub = openGalleryRoute("#/gallery/delete-project", 1440);

	expect(heading(1, "Delete “Home”?")).toBeDefined();
	const dialog = within(
		await screen.findByRole("dialog", { name: "Delete “Home”?" }),
	);
	expect(
		await dialog.findByText(
			"Its 5 tasks, 2 sections and 1 sub-project will be deleted.",
		),
	).toBeDefined();
	expect(dialog.getByRole("button", { name: "Delete" })).toBeDefined();
	expect(fetchStub).not.toHaveBeenCalled();
});

test.each([390, 1440])(
	"REQ-004 #/gallery/edit-label at %i: the Edit label panel",
	(width) => {
		const fetchStub = openGalleryRoute("#/gallery/edit-label", width);

		expect(heading(1, "Edit label")).toBeDefined();
		expect(screen.getByRole("button", { name: "Save" })).toBeDefined();
		expect(screen.getByRole("button", { name: "Delete label" })).toBeDefined();
		expect(fetchStub).not.toHaveBeenCalled();
	},
);

test("the P12 gallery routes open only in a gallery build", async () => {
	const routes: [string, number, string][] = [
		["#/gallery/project-edit", 1440, "Edit project"],
		["#/gallery/edit-project", 390, "Edit project"],
		["#/gallery/delete-project", 1440, "Delete “Home”?"],
		["#/gallery/edit-label", 390, "Edit label"],
		["#/gallery/edit-label", 1440, "Edit label"],
	];
	for (const [hash, width, name] of routes) {
		const fetchOff = openGalleryRoute(hash, width, false);
		expect(screen.queryByRole("heading", { name })).toBeNull();
		expect(fetchOff).not.toHaveBeenCalled();
		cleanup();

		openGalleryRoute(hash, width);
		await waitFor(() =>
			expect(screen.queryByRole("heading", { level: 1, name })).not.toBeNull(),
		);
		cleanup();
	}
});

test("the M7 picker routes open only in a gallery build", () => {
	const routes: [string, number, string][] = [
		["#/gallery/task-edit", 1440, "Send the weekly report"],
		["#/gallery/due-picker", 390, "Due date"],
		["#/gallery/repeat-picker", 390, "Repeat"],
		["#/gallery/priority-labels", 390, "Priority and labels"],
	];
	for (const [hash, width, name] of routes) {
		const fetchOff = openGalleryRoute(hash, width, false);
		expect(screen.queryByRole("heading", { name })).toBeNull();
		expect(fetchOff).not.toHaveBeenCalled();
		cleanup();

		openGalleryRoute(hash, width);
		expect(screen.getByRole("heading", { name })).toBeDefined();
		cleanup();
	}
});

test("REQ-004 AC-20 the navigation gallery shows the Upcoming link in the sidebar", () => {
	openGalleryRoute("#/gallery/main", 1440);

	const sidebar = within(screen.getByRole("navigation", { name: "Sidebar" }));
	expect(sidebar.getByRole("link", { name: "Upcoming" })).toBeDefined();
});
