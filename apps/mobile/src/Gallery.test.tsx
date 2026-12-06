import {
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react-native";
import { theme } from "@waw/design-tokens";
import { StyleSheet } from "react-native";
import { galleryRoute } from "../App";
import Gallery from "./Gallery";

describe("Gallery", () => {
	it("gallery names each project hue next to a decorative marker", async () => {
		await render(<Gallery onBack={jest.fn()} />);

		for (const name of [
			"Home",
			"Work",
			"Personal",
			"Errands",
			"Reading",
			"Archive",
		]) {
			expect(screen.getByText(name)).toBeOnTheScreen();
		}
		for (const color of ["red", "blue", "green", "amber", "violet", "black"]) {
			const id = `marker-${color}`;
			expect(
				screen.getByTestId(id, { includeHiddenElements: true }),
			).toBeOnTheScreen();
			expect(screen.queryByTestId(id)).toBeNull();
		}
		const red = screen.getByTestId("marker-red", {
			includeHiddenElements: true,
		});
		expect(StyleSheet.flatten(red.props.style)).toMatchObject({
			width: 8,
			height: 8,
			borderRadius: 3,
			backgroundColor: theme.project.red,
		});
	});

	it("gallery shows the four label chips on bg and on surface", async () => {
		await render(<Gallery onBack={jest.fn()} />);

		for (const name of ["@money", "@calls", "@waiting", "@errands"]) {
			expect(screen.getAllByText(name)).toHaveLength(2);
		}
		const [onBg, onSurface] = screen.getAllByText("@waiting");
		expect(onBg).toHaveStyle({ color: theme.label.amber.ink });
		expect(onSurface).toHaveStyle({ color: theme.label.amber.surfaceInk });
	});

	it("group headers show the count when given, 0 included", async () => {
		await render(<Gallery onBack={jest.fn()} />);

		for (const name of ["OVERDUE 1", "TODAY 3", "TODAY 0", "SOMEDAY"]) {
			expect(screen.getByRole("header", { name })).toBeOnTheScreen();
		}
		expect(screen.getByRole("header", { name: "OVERDUE 1" })).toHaveStyle({
			color: theme.color["accent-text"],
		});
		expect(screen.getByRole("header", { name: "TODAY 3" })).toHaveStyle({
			color: theme.color.muted,
		});
	});

	it("progress bars expose done of total and hide a zero total", async () => {
		await render(<Gallery onBack={jest.fn()} />);

		const bars = screen.getAllByRole("progressbar", { name: "Tasks done" });
		expect(bars).toHaveLength(3);
		expect(bars.map((bar) => bar.props.accessibilityValue)).toEqual([
			{ min: 0, max: 7, now: 0 },
			{ min: 0, max: 7, now: 2 },
			{ min: 0, max: 7, now: 7 },
		]);
		expect(screen.getByText("2 of 7 done")).toBeOnTheScreen();
		expect(screen.queryByText("0 of 0 done")).toBeNull();
	});

	it("Back calls onBack", async () => {
		const onBack = jest.fn();
		await render(<Gallery onBack={onBack} />);

		await fireEvent.press(screen.getByRole("button", { name: "Back" }));

		expect(onBack).toHaveBeenCalledTimes(1);
	});

	it("Task rows calls onOpenRows", async () => {
		const onOpenRows = jest.fn();
		await render(<Gallery onBack={jest.fn()} onOpenRows={onOpenRows} />);

		await fireEvent.press(screen.getByRole("button", { name: "Task rows" }));

		expect(onOpenRows).toHaveBeenCalledTimes(1);
	});

	it("the rows page shows controlled checkbox examples", async () => {
		await render(<Gallery section="rows" onBack={jest.fn()} />);

		expect(
			screen.getByRole("header", { name: "Task row gallery" }),
		).toBeOnTheScreen();
		for (const name of ["Unchecked example", "Checked example"]) {
			expect(screen.getByText(name)).toBeOnTheScreen();
		}
		const unchecked = () =>
			screen.getByRole("checkbox", { name: "Unchecked example" });
		const checked = () =>
			screen.getByRole("checkbox", { name: "Checked example" });
		expect(unchecked().props.accessibilityState).toMatchObject({
			checked: false,
		});
		expect(checked().props.accessibilityState).toMatchObject({
			checked: true,
		});

		await fireEvent.press(unchecked());

		expect(unchecked().props.accessibilityState).toMatchObject({
			checked: true,
		});

		await fireEvent.press(checked());

		expect(checked().props.accessibilityState).toMatchObject({
			checked: false,
		});
	});

	it("the rows page shows the task row fixtures", async () => {
		await render(<Gallery section="rows" onBack={jest.fn()} />);

		for (const title of [
			"Pay rent",
			"Review the pull request",
			"Buy milk",
			"Pick up the dry cleaning",
			"Call the landlord about the broken heating in the bathroom before the weekend",
		]) {
			expect(screen.getByText(title)).toBeOnTheScreen();
		}
		expect(screen.queryByText(/P4/)).toBeNull();
		expect(screen.getByText(/1 of 3 subtasks/)).toBeOnTheScreen();
		expect(screen.getByText("not synced yet")).toBeOnTheScreen();
		expect(
			screen.getByText("Review the pull request").props.accessibilityState,
		).toMatchObject({ selected: true });
		expect(screen.getByRole("checkbox", { name: "Buy milk" })).toBeChecked();
		const payRent = () => screen.getByRole("checkbox", { name: "Pay rent" });
		expect(payRent()).not.toBeChecked();

		await fireEvent.press(payRent());

		expect(payRent()).toBeChecked();
	});

	it("Controls calls onOpenControls", async () => {
		const onOpenControls = jest.fn();
		await render(
			<Gallery onBack={jest.fn()} onOpenControls={onOpenControls} />,
		);

		await fireEvent.press(screen.getByRole("button", { name: "Controls" }));

		expect(onOpenControls).toHaveBeenCalledTimes(1);
	});

	it("AC-30 Controls shows the waiting count and Retry", async () => {
		await render(<Gallery section="controls" onBack={jest.fn()} />);

		const banner = within(screen.getByTestId("banner-warning"));
		expect(
			banner.getByLabelText(
				/Working offline.*3 changes are saved on this phone and will sync when the server is reachable\./,
			),
		).toBeOnTheScreen();
		expect(screen.getByText("Selected: none")).toBeOnTheScreen();

		await fireEvent.press(banner.getByRole("button", { name: "Retry" }));

		expect(screen.getByText("Selected: Retry")).toBeOnTheScreen();
	});

	it("AC-35 Controls shows the update presentation", async () => {
		await render(<Gallery section="controls" onBack={jest.fn()} />);

		const banner = within(screen.getByTestId("banner-update"));
		expect(banner.getByText("Your server needs an update")).toBeOnTheScreen();
		expect(
			banner.getByText(
				"It runs API v1, this app supports v2. Newer features stay off until you update.",
			),
		).toBeOnTheScreen();

		await fireEvent.press(
			banner.getByRole("button", { name: "How to update" }),
		);

		expect(screen.getByText("Selected: How to update")).toBeOnTheScreen();
	});

	it("AC-28 Controls shows the Connect fields and reachable result", async () => {
		await render(<Gallery section="controls" onBack={jest.fn()} />);

		const address = screen.getByTestId("input-Server address");
		expect(address.props.value).toBe("https://tasks.example.com");
		expect(address.props.accessibilityHint).toBe(
			"Enter its address to continue.",
		);
		const token = () => screen.getByTestId("input-Access token");
		expect(token().props.value).toBe("example-only");
		expect(token().props.secureTextEntry).toBe(true);
		expect(token().props.accessibilityHint).toBe("Enter a valid access token.");
		expect(screen.getByText("Enter a valid access token.")).toBeOnTheScreen();

		await fireEvent.changeText(token(), "example-only-2");

		expect(token().props.value).toBe("example-only-2");
		expect(screen.queryByText("Enter a valid access token.")).toBeNull();

		await fireEvent.changeText(address, "https://other.example.com");

		expect(screen.getByTestId("input-Server address").props.value).toBe(
			"https://other.example.com",
		);

		const success = within(screen.getByTestId("banner-success"));
		expect(success.getByText("Server reachable · API v1")).toBeOnTheScreen();
		expect(success.queryByRole("button")).toBeNull();
	});

	it("Controls buttons report the selection and disabled Check again keeps it", async () => {
		await render(<Gallery section="controls" onBack={jest.fn()} />);

		expect(screen.getByRole("header", { name: "Controls" })).toBeOnTheScreen();
		for (const name of [
			"Connect",
			"Continue with limited features",
			"How to deploy with Docker",
		]) {
			await fireEvent.press(screen.getByRole("button", { name }));

			expect(screen.getByText(`Selected: ${name}`)).toBeOnTheScreen();
		}
		const again = screen.getByRole("button", { name: "Check again" });
		expect(again.props.accessibilityState).toMatchObject({ disabled: true });

		await fireEvent.press(again);

		expect(
			screen.getByText("Selected: How to deploy with Docker"),
		).toBeOnTheScreen();
	});

	it("Pickers calls onOpenPickers", async () => {
		const onOpenPickers = jest.fn();
		await render(<Gallery onBack={jest.fn()} onOpenPickers={onOpenPickers} />);

		await fireEvent.press(screen.getByRole("button", { name: "Pickers" }));

		expect(onOpenPickers).toHaveBeenCalledTimes(1);
	});

	it("Pickers starts with P1, @money, Red, Green, monthly and two reminders", async () => {
		await render(<Gallery section="pickers" onBack={jest.fn()} />);

		expect(screen.getByRole("header", { name: "Pickers" })).toBeOnTheScreen();
		const checkedIn = (group: string, role: "radio" | "checkbox") =>
			within(screen.getByLabelText(group))
				.getAllByRole(role)
				.filter((item) => item.props.accessibilityState.checked)
				.map((item) => item.props.accessibilityLabel);
		expect(checkedIn("Priority", "radio")).toEqual(["P1"]);
		expect(checkedIn("Labels", "checkbox")).toEqual(["@money, 6 tasks"]);
		expect(checkedIn("Color", "radio")).toEqual(["Red"]);
		expect(checkedIn("Label color", "radio")).toEqual(["Green"]);
		expect(checkedIn("Repeat", "radio")).toEqual(["Every month on the 1st"]);
		expect(checkedIn("Reminders", "checkbox")).toEqual([
			"At the time of the task",
			"1 day before",
		]);
		expect(screen.getByText("Color · Red")).toBeOnTheScreen();
		expect(screen.getByText("Label color · Green")).toBeOnTheScreen();
		expect(
			screen.getByText("P1 tasks rise to the top of Today. P4 is the default."),
		).toBeOnTheScreen();
		expect(
			screen.getByText(
				"Next one appears after you complete this one: Tue 1 Dec, 09:00.",
			),
		).toBeOnTheScreen();
		expect(screen.getByText("Home")).toBeOnTheScreen();
		expect(screen.getByText("5 tasks")).toBeOnTheScreen();
	});

	it("Pickers updates the previews", async () => {
		await render(<Gallery section="pickers" onBack={jest.fn()} />);
		const marker = (color: string) =>
			screen.queryByTestId(`marker-${color}`, { includeHiddenElements: true });
		expect(marker("red")).not.toBeNull();

		await fireEvent.press(screen.getByRole("radio", { name: "P2" }));

		expect(
			screen.getByRole("radio", { name: "P2" }).props.accessibilityState,
		).toMatchObject({ checked: true });

		await fireEvent.press(
			within(screen.getByLabelText("Color")).getByRole("radio", {
				name: "Blue",
			}),
		);

		expect(marker("blue")).not.toBeNull();
		expect(marker("red")).toBeNull();

		await fireEvent.press(
			screen.getByRole("checkbox", { name: "@calls, 3 tasks" }),
		);

		for (const name of ["@money, 6 tasks", "@calls, 3 tasks"]) {
			expect(
				screen.getByRole("checkbox", { name }).props.accessibilityState,
			).toMatchObject({ checked: true });
		}

		expect(screen.getByText("Selected: none")).toBeOnTheScreen();

		await fireEvent.press(screen.getByRole("button", { name: "New label" }));

		expect(screen.getByText("Selected: New label")).toBeOnTheScreen();
	});

	it("REQ-003 AC-14: a specific-time reminder is added once and kept with the others", async () => {
		await render(<Gallery section="pickers" onBack={jest.fn()} />);
		const add = () =>
			fireEvent.press(
				screen.getByRole("button", { name: "At a specific time" }),
			);

		await add();
		await add();

		expect(screen.getAllByRole("checkbox", { name: "At 10:00" })).toHaveLength(
			1,
		);
		for (const name of [
			"At 10:00",
			"At the time of the task",
			"1 day before",
		]) {
			expect(
				screen.getByRole("checkbox", { name }).props.accessibilityState,
			).toMatchObject({ checked: true });
		}
	});

	it("Navigation calls onOpenNavigation", async () => {
		const onOpenNavigation = jest.fn();
		await render(
			<Gallery onBack={jest.fn()} onOpenNavigation={onOpenNavigation} />,
		);

		await fireEvent.press(screen.getByRole("button", { name: "Navigation" }));

		expect(onOpenNavigation).toHaveBeenCalledTimes(1);
	});

	it("Overlays calls onOpenOverlays", async () => {
		const onOpenOverlays = jest.fn();
		await render(
			<Gallery onBack={jest.fn()} onOpenOverlays={onOpenOverlays} />,
		);

		await fireEvent.press(screen.getByRole("button", { name: "Overlays" }));

		expect(onOpenOverlays).toHaveBeenCalledTimes(1);
	});

	it("REQ-004: Navigation switches destinations and shows Add only on Today", async () => {
		await render(<Gallery section="navigation" onBack={jest.fn()} />);
		const press = (name: string) =>
			fireEvent.press(screen.getByRole("button", { name }));
		const todayLines = [
			"Sun 22 Nov · 5 tasks left",
			"2 of 7 done",
			"Send the invoice to the client",
			"Pay rent",
			"Review the pull request",
		];

		expect(
			screen.getByRole("header", { name: "Navigation" }),
		).toBeOnTheScreen();
		expect(screen.getByRole("header", { name: "Today" })).toBeOnTheScreen();
		expect(
			screen.getByRole("button", { name: "Today" }).props.accessibilityState,
		).toMatchObject({ selected: true });
		for (const line of todayLines) {
			expect(screen.getByText(line)).toBeOnTheScreen();
		}
		expect(screen.queryByText("Selected: Add task")).toBeNull();

		await press("Add task");

		expect(screen.getByText("Selected: Add task")).toBeOnTheScreen();

		await press("Browse");

		expect(screen.getByRole("header", { name: "Browse" })).toBeOnTheScreen();
		expect(screen.queryByRole("header", { name: "Today" })).toBeNull();
		expect(screen.getByText("Inbox")).toBeOnTheScreen();
		expect(screen.getByText("home-server · synced")).toBeOnTheScreen();
		expect(screen.queryByText("Pay rent")).toBeNull();
		expect(screen.queryByRole("button", { name: "Add task" })).toBeNull();

		for (const name of ["Upcoming", "Search"]) {
			await press(name);

			expect(screen.getByRole("header", { name })).toBeOnTheScreen();
			expect(screen.queryByText("Inbox")).toBeNull();
			expect(screen.queryByRole("button", { name: "Add task" })).toBeNull();
		}

		await press("Today");

		expect(screen.getByRole("header", { name: "Today" })).toBeOnTheScreen();
		expect(screen.getByRole("button", { name: "Add task" })).toBeOnTheScreen();
	});

	it("REQ-004 AC-15 the today-tabs section shows Today with project markers and the Today and Browse tabs", async () => {
		await render(<Gallery section="today-tabs" onBack={jest.fn()} />);

		expect(screen.getByRole("header", { name: "Today" })).toBeOnTheScreen();
		expect(
			screen.getByRole("button", { name: "Today" }).props.accessibilityState,
		).toMatchObject({ selected: true });
		expect(screen.getByRole("button", { name: "Browse" })).toBeOnTheScreen();
		expect(screen.getByRole("button", { name: "Add task" })).toBeOnTheScreen();
		const rent = screen
			.getAllByTestId("task-row")
			.find((row) => within(row).queryByRole("checkbox", { name: "Pay rent" }));
		if (rent === undefined) throw new Error("no row for Pay rent");
		expect(
			within(within(rent).getByTestId("task-project")).getByText("Home"),
		).toBeOnTheScreen();
		expect(
			within(rent).getByTestId("marker-red", { includeHiddenElements: true }),
		).toBeOnTheScreen();
	});

	it("REQ-004 AC-20 the browse section shows Inbox 3, Home, Bills, Work, Personal and Archived (1)", async () => {
		await render(<Gallery section="browse" onBack={jest.fn()} />);

		expect(screen.getByRole("header", { name: "Browse" })).toBeOnTheScreen();
		expect(screen.getByRole("button", { name: "Inbox" })).toHaveTextContent(
			/^Inbox\s*3$/,
		);
		const rows = screen.getAllByTestId(/^project-(row|subrow)$/);
		expect(
			rows.map(
				(row) =>
					within(row).getByText(/^(Home|Bills|Work|Personal)$/).props.children,
			),
		).toEqual(["Home", "Bills", "Work", "Personal"]);
		expect(
			screen.getByRole("button", { name: "Archived (1)" }),
		).toBeOnTheScreen();
		expect(
			screen.getByRole("button", { name: "Browse" }).props.accessibilityState,
		).toMatchObject({ selected: true });
		expect(screen.queryByRole("button", { name: "Add task" })).toBeNull();
	});

	it("REQ-004 AC-19 the search section shows rent, Project: Home, 2 open tasks, Completed and Done on 1 Oct · Home", async () => {
		await render(<Gallery section="search" onBack={jest.fn()} />);

		expect(screen.getByDisplayValue("rent")).toBeOnTheScreen();
		expect(
			screen.getByRole("button", { name: "Project: Home" }),
		).toBeOnTheScreen();
		expect(screen.getByText("2 OPEN TASKS")).toBeOnTheScreen();
		expect(screen.getByText("COMPLETED")).toBeOnTheScreen();
		expect(screen.getByText(/Done on 1 Oct · Home$/)).toBeOnTheScreen();
		expect(
			screen.getByRole("button", { name: "Save as filter" }),
		).toBeOnTheScreen();
		for (const name of ["Today", "Upcoming", "Browse"]) {
			expect(screen.getByRole("button", { name })).toBeOnTheScreen();
		}
		expect(
			screen.getByRole("button", { name: "Search" }).props.accessibilityState,
		).toMatchObject({ selected: true });
	});

	it("REQ-004 AC-19 the search-picker section shows the Project sheet with Any first and Home ticked", async () => {
		await render(<Gallery section="search-picker" onBack={jest.fn()} />);

		const radios = screen.getAllByRole("radio");
		expect(radios[0]).toHaveAccessibleName("Any");
		expect(
			screen.getByRole("radio", { name: "Home" }).props.accessibilityState,
		).toMatchObject({ selected: true });
	});

	it("REQ-004 AC-20 the browse section shows FILTERS Priority 1 3 and This week at work 5 under four tabs", async () => {
		await render(<Gallery section="browse" onBack={jest.fn()} />);

		for (const name of ["Today", "Upcoming", "Search", "Browse"]) {
			expect(screen.getByRole("button", { name })).toBeOnTheScreen();
		}
		expect(screen.getByText("FILTERS")).toBeOnTheScreen();
		const rows = screen.getAllByTestId("filter-row");
		expect(rows).toHaveLength(2);
		expect(within(rows[0] as never).getByText("Priority 1")).toBeOnTheScreen();
		expect(within(rows[0] as never).getByText("3")).toBeOnTheScreen();
		expect(
			within(rows[1] as never).getByText("This week at work"),
		).toBeOnTheScreen();
		expect(within(rows[1] as never).getByText("5")).toBeOnTheScreen();
	});

	it("REQ-002 AC-06 the inbox section shows 3 to sort and No date", async () => {
		await render(<Gallery section="inbox" onBack={jest.fn()} />);

		expect(screen.getByRole("header", { name: "Inbox" })).toBeOnTheScreen();
		expect(screen.getByText("3 to sort")).toBeOnTheScreen();
		expect(screen.getAllByText("No date")).toHaveLength(2);
		expect(screen.getByText("Tue 24 Nov")).toBeOnTheScreen();
	});

	it("REQ-005 AC-22 AC-23 the quick-add section shows the sample highlighted with its chips", async () => {
		await render(<Gallery section="quick-add" onBack={jest.fn()} />);

		expect(screen.getByRole("header", { name: "New task" })).toBeOnTheScreen();
		expect(screen.getByLabelText("New task")).toHaveTextContent(
			"Pay rent every 1st at 9:00 p1 #Home @money",
		);
		const segments = screen.getAllByTestId(/^segment-/);
		expect(segments).toHaveLength(3);
		["every 1st", "at 9:00", "p1"].forEach((text, index) => {
			expect(segments[index]).toHaveTextContent(text);
		});
		expect(screen.getByTestId("segment-priority")).toHaveStyle({
			backgroundColor: "#FCEBEE",
			color: "#8C1427",
		});
		const list = screen.getByLabelText("Understood as");
		expect(list.props.accessibilityRole).toBe("list");
		const chips = within(list).getAllByTestId(/^chip-/);
		expect(chips).toHaveLength(3);
		["Every month on the 1st", "09:00", "Priority 1"].forEach((text, index) => {
			expect(chips[index]).toHaveTextContent(text);
		});
		expect(
			screen.getByText("Type it the way you say it: dates, p1 to p4."),
		).toBeOnTheScreen();
		expect(screen.queryByText(/#project|@label/)).toBeNull();
		for (const name of ["Set date", "Set priority", "Add task"]) {
			expect(screen.getByRole("button", { name })).toBeOnTheScreen();
		}
	});

	it("REQ-010 AC-34 the quick-add-plain section has no highlights, chips or time field", async () => {
		await render(<Gallery section="quick-add-plain" onBack={jest.fn()} />);

		expect(screen.getByLabelText("New task")).toHaveTextContent(
			"Pay rent every 1st at 9:00 p1 #Home @money",
		);
		expect(screen.queryAllByTestId(/^segment-/)).toHaveLength(0);
		expect(screen.queryByLabelText("Understood as")).toBeNull();

		await fireEvent.press(screen.getByRole("button", { name: "Set date" }));

		expect(
			within(screen.getByLabelText("Due date"))
				.getAllByRole("radio")
				.map((radio) => radio.props.accessibilityLabel),
		).toEqual(["Today", "Tomorrow", "This weekend", "Next week", "No date"]);
		expect(screen.queryByLabelText("Time")).toBeNull();
	});

	it("REQ-005 AC-22 editing the gallery sample drops its highlights and chips", async () => {
		await render(<Gallery section="quick-add" onBack={jest.fn()} />);

		await fireEvent.changeText(
			screen.getByLabelText("New task"),
			"Pay rent every 1st at 9:00 p2",
		);

		expect(screen.queryAllByTestId(/^segment-/)).toHaveLength(0);
		expect(screen.queryByLabelText("Understood as")).toBeNull();
	});

	it("REQ-005 AC-24 the quick-add gallery keeps a manual choice", async () => {
		await render(<Gallery section="quick-add" onBack={jest.fn()} />);

		await fireEvent.press(screen.getByRole("button", { name: "Set date" }));
		await fireEvent.press(screen.getByRole("radio", { name: "Tomorrow" }));

		expect(screen.getByRole("radio", { name: "Tomorrow" })).toBeChecked();
	});

	it("REQ-002 AC-08 REQ-003 AC-13 the task-detail section shows Pay rent as in mobile/Task.png", async () => {
		await render(<Gallery section="task-detail" onBack={jest.fn()} />);

		expect(screen.getByRole("header", { name: "Pay rent" })).toBeOnTheScreen();
		for (const name of ["Back", "More actions", "Home / Bills"]) {
			expect(screen.getByRole("button", { name })).toBeOnTheScreen();
		}
		expect(
			screen.getByRole("checkbox", { name: "Completed" }),
		).not.toBeChecked();
		expect(
			screen.getByText(
				"Transfer to the landlord's account and keep the confirmation.",
			),
		).toBeOnTheScreen();
		expect(
			screen.getByRole("button", { name: "Due Every month on the 1st, 09:00" }),
		).toBeOnTheScreen();
		expect(screen.getByText("Priority 1")).toHaveStyle({ color: "#B01A31" });
		expect(screen.getByText("@money")).toBeOnTheScreen();
		expect(
			screen.getByRole("header", { name: "SUBTASKS · 1 OF 3" }),
		).toBeOnTheScreen();
		expect(
			screen.getByRole("checkbox", { name: "Check the amount" }),
		).toBeChecked();
		for (const name of ["Make the transfer", "Save the confirmation"]) {
			expect(screen.getByRole("checkbox", { name })).not.toBeChecked();
		}
		expect(
			screen.getByRole("button", { name: "Add subtask" }),
		).toBeOnTheScreen();
		expect(
			screen.getByText("Repeats monthly · next on Tue 1 Dec"),
		).toBeOnTheScreen();
		expect(screen.queryByText(/Reminder/)).toBeNull();
		expect(screen.queryByTestId("sheet-surface")).toBeNull();
	});

	it("REQ-002 AC-07 the project section shows Home, 5 tasks, Bills 2, Repairs 2, No section 1 and Add section", async () => {
		await render(<Gallery section="project" onBack={jest.fn()} />);

		expect(screen.getByRole("header", { name: "Home" })).toBeOnTheScreen();
		expect(screen.getByText("5 tasks")).toBeOnTheScreen();
		expect(
			screen
				.getAllByRole("header", { name: /^(Bills|Repairs|No section) \d+$/ })
				.map((header) => header.props.accessibilityLabel),
		).toEqual(["Bills 2", "Repairs 2", "No section 1"]);
		expect(
			screen.getByRole("button", { name: "Add section" }),
		).toBeOnTheScreen();
	});

	it("REQ-002 the archived section shows This project is archived. and Unarchive without checkboxes", async () => {
		await render(<Gallery section="archived" onBack={jest.fn()} />);

		expect(screen.getByText("This project is archived.")).toBeOnTheScreen();
		expect(screen.getByRole("button", { name: "Unarchive" })).toBeOnTheScreen();
		expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
	});

	it("REQ-002 AC-12 the move-picker section shows Move to with Inbox, Home, Bills, Repairs and Current", async () => {
		await render(<Gallery section="move-picker" onBack={jest.fn()} />);

		expect(screen.getByText("Move to")).toBeOnTheScreen();
		for (const name of ["Inbox", "Home", "Bills", "Repairs"]) {
			expect(screen.getByRole("button", { name })).toBeOnTheScreen();
		}
		expect(
			within(screen.getByRole("button", { name: "Inbox" })).getByText(
				"Current",
			),
		).toBeOnTheScreen();
		expect(screen.getAllByText("Current")).toHaveLength(1);
	});

	it("REQ-002 edit-project shows Edit project for Home with Save", async () => {
		await render(<Gallery section="edit-project" onBack={jest.fn()} />);

		expect(
			screen.getByRole("header", { name: "Edit project" }),
		).toBeOnTheScreen();
		expect(screen.getByLabelText("Name")).toHaveDisplayValue("Home");
		expect(screen.getByRole("button", { name: "Save" })).toBeOnTheScreen();
	});

	it("REQ-002 delete-project shows Delete “Home”? Its 5 tasks, 2 sections and 1 sub-project will be deleted.", async () => {
		await render(<Gallery section="delete-project" onBack={jest.fn()} />);

		expect(
			await screen.findByRole("header", { name: "Delete “Home”?" }),
		).toBeOnTheScreen();
		expect(
			await screen.findByText(
				/Its 5 tasks, 2 sections and 1 sub-project will be deleted\./,
			),
		).toBeOnTheScreen();
		const sheet = within(screen.getByTestId("sheet-surface"));
		for (const name of ["Cancel", "Delete"]) {
			expect(sheet.getByRole("button", { name })).toBeOnTheScreen();
		}
	});

	it("REQ-002 edit-label shows Edit label for money with four hues", async () => {
		await render(<Gallery section="edit-label" onBack={jest.fn()} />);

		expect(
			screen.getByRole("header", { name: "Edit label" }),
		).toBeOnTheScreen();
		const sheet = within(screen.getByTestId("sheet-surface"));
		expect(sheet.getByLabelText("Name")).toHaveDisplayValue("money");
		expect(sheet.getAllByRole("radio")).toHaveLength(4);
		for (const name of ["Save", "Delete label"]) {
			expect(sheet.getByRole("button", { name })).toBeOnTheScreen();
		}
	});

	it("REQ-005 AC-22 AC-23 quick-add-project shows #Home highlighted red and the chip Home with the marker", async () => {
		await render(<Gallery section="quick-add-project" onBack={jest.fn()} />);

		expect(screen.getByRole("header", { name: "New task" })).toBeOnTheScreen();
		const segment = screen.getByTestId("segment-project");
		expect(segment).toHaveTextContent("#Home");
		expect(segment).toHaveStyle({ color: theme.project.red });
		const chip = screen.getByTestId("chip-project");
		expect(chip).toHaveTextContent("Home");
		expect(
			within(chip).getByTestId("marker-red", { includeHiddenElements: true }),
		).toBeOnTheScreen();
		expect(
			screen.getByText(
				"Type it the way you say it: dates, p1 to p4, #project, @label.",
			),
		).toBeOnTheScreen();
	});

	it("REQ-002 the delete-task section shows the confirm sheet over the detail", async () => {
		await render(<Gallery section="delete-task" onBack={jest.fn()} />);

		expect(
			screen.getByRole("header", { name: "Delete “Pay rent”?" }),
		).toBeOnTheScreen();
		const sheet = within(screen.getByTestId("sheet-surface"));
		expect(
			sheet.getByText("Its 3 subtasks are deleted with it."),
		).toBeOnTheScreen();
		for (const name of ["Cancel", "Delete"]) {
			expect(sheet.getByRole("button", { name })).toBeOnTheScreen();
		}
		expect(
			screen.getByRole("header", {
				name: "Pay rent",
				includeHiddenElements: true,
			}),
		).toBeOnTheScreen();
		expect(
			screen.getByRole("header", {
				name: "SUBTASKS · 1 OF 3",
				includeHiddenElements: true,
			}),
		).toBeOnTheScreen();
	});

	it("REQ-002 AC-11 the due-picker section shows the date sheet as in mobile/DatePicker.png", async () => {
		await render(<Gallery section="due-picker" onBack={jest.fn()} />);

		expect(screen.getByRole("header", { name: "Due date" })).toBeOnTheScreen();
		expect(screen.getByRole("button", { name: "No date" })).toBeOnTheScreen();
		expect(screen.getByRole("radio", { name: "Tomorrow" })).toBeChecked();
		expect(screen.getByText("November 2026")).toBeOnTheScreen();
		expect(
			screen.getByRole("button", { name: "Repeat Never" }),
		).toBeOnTheScreen();
		expect(
			screen.getByRole("button", { name: "Set for Mon 23 Nov" }),
		).toBeOnTheScreen();
	});

	it("the due-picker gallery keeps a picked day", async () => {
		await render(<Gallery section="due-picker" onBack={jest.fn()} />);

		await fireEvent.press(
			screen.getByRole("button", { name: "Wed 25 Nov 2026" }),
		);

		expect(
			screen.getByRole("button", { name: "Set for Wed 25 Nov" }),
		).toBeOnTheScreen();
	});

	it("REQ-003 AC-13 the repeat-picker section shows Every month on the 1st and the next-one line", async () => {
		await render(<Gallery section="repeat-picker" onBack={jest.fn()} />);

		expect(
			screen.getByRole("radio", { name: "Every month on the 1st" }),
		).toBeChecked();
		expect(
			screen.getByText(
				"Next one appears after you complete this one: Tue 1 Dec, 09:00.",
			),
		).toBeOnTheScreen();
		expect(screen.queryByText(/remind/i)).toBeNull();
	});

	it("REQ-002 the priority-labels section shows P1 and four labels with @money checked", async () => {
		await render(<Gallery section="priority-labels" onBack={jest.fn()} />);

		expect(
			screen.getByRole("checkbox", { name: "@money, 6 tasks" }),
		).toBeChecked();
		for (const name of [
			"@calls, 3 tasks",
			"@waiting, 2 tasks",
			"@errands, 4 tasks",
		]) {
			expect(screen.getByRole("checkbox", { name })).not.toBeChecked();
		}

		await fireEvent.press(
			screen.getByRole("checkbox", { name: "@calls, 3 tasks" }),
		);

		expect(
			screen.getByRole("checkbox", { name: "@calls, 3 tasks" }),
		).toBeChecked();
	});

	it("REQ-004 AC-26 the filter-edit section shows New filter, This week at work, Work, This week, MATCHES NOW · 5 TASKS, and 2 more and the bot note", async () => {
		await render(<Gallery section="filter-edit" onBack={jest.fn()} />);

		expect(await screen.findByText("MATCHES NOW · 5 TASKS")).toBeOnTheScreen();
		expect(screen.getAllByText("New filter").length).toBeGreaterThan(0);
		expect(screen.getByLabelText("Name").props.value).toBe("This week at work");
		expect(
			within(screen.getByLabelText(/^Project is/)).getByText("Work"),
		).toBeOnTheScreen();
		expect(
			within(screen.getByLabelText(/^Due is/)).getByText("This week"),
		).toBeOnTheScreen();
		expect(screen.getByText("and 2 more")).toBeOnTheScreen();
		expect(
			screen.getByText(
				"Bots see saved filters too, so you can ask WAW Bot for this list by name.",
			),
		).toBeOnTheScreen();
	});

	it("REQ-004 the filter-view section shows This week at work, 5 tasks and 3 completed · Show", async () => {
		await render(<Gallery section="filter-view" onBack={jest.fn()} />);

		expect(
			await screen.findByRole("header", { name: "This week at work" }),
		).toBeOnTheScreen();
		expect(screen.getByText("5 tasks")).toBeOnTheScreen();
		expect(
			screen.getByRole("button", { name: "3 completed · Show" }),
		).toBeOnTheScreen();
	});

	it("the edit-label section shows Show tasks", async () => {
		await render(<Gallery section="edit-label" onBack={jest.fn()} />);

		expect(
			await screen.findByRole("button", { name: "Show tasks" }),
		).toBeOnTheScreen();
	});

	it("galleryRoute maps filter-edit and filter-view", () => {
		expect(galleryRoute("exp://127.0.0.1:8081/--/gallery/filter-edit")).toBe(
			"filter-edit",
		);
		expect(galleryRoute("exp://127.0.0.1:8081/--/gallery/filter-view")).toBe(
			"filter-view",
		);
	});
});
