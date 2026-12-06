import { fireEvent, render, screen } from "@testing-library/react-native";
import { Text } from "react-native";
import { ConnectedShell, type ConnectedShellProps } from "./ConnectedShell";

type Drawn = {
	type?: string;
	props?: Record<string, unknown>;
	children?: Drawn[] | string[] | null;
};

/** How many scroll views are drawn. */
function scrollViews(node: unknown = screen.toJSON()): number {
	if (node === null || typeof node === "string") return 0;
	if (Array.isArray(node)) {
		return node.reduce((sum: number, child) => sum + scrollViews(child), 0);
	}
	const { type, children } = node as Drawn;
	return (type === "RCTScrollView" ? 1 : 0) + scrollViews(children ?? []);
}

const NOT_SAVED =
	"This phone could not save the connection. You will need to connect again after the app restarts.";
const LIMITED =
	"Your server needs an update. Newer features stay off until the server is updated.";

function props(
	overrides: Partial<ConnectedShellProps> = {},
): ConnectedShellProps {
	return {
		limited: false,
		persisted: true,
		onSignOut: jest.fn(),
		signOutPending: false,
		onCheckAgain: jest.fn(),
		...overrides,
	};
}

describe("ConnectedShell", () => {
	it("REQ-004 a tap with the keyboard open reaches the row under it", async () => {
		await render(
			<ConnectedShell {...props()}>
				<Text>Child</Text>
			</ConnectedShell>,
		);

		const scroll = screen.toJSON() as Drawn | null;
		expect(scroll?.type).toBe("RCTScrollView");
		expect(scroll?.props?.keyboardShouldPersistTaps).toBe("handled");
	});

	it("REQ-004 AC-18 the shell does not scroll when scrolls is false", async () => {
		const view = await render(
			<ConnectedShell {...props({ onOpenGallery: jest.fn() })}>
				<Text>Child</Text>
			</ConnectedShell>,
		);

		expect(scrollViews()).toBe(1);

		await view.rerender(
			<ConnectedShell {...props({ onOpenGallery: jest.fn() })} scrolls={false}>
				<Text>Child</Text>
			</ConnectedShell>,
		);

		expect(scrollViews()).toBe(0);
		expect(screen.getByText("Child")).toBeOnTheScreen();
		expect(screen.getByRole("header", { name: "WAW Tasks" })).toBeOnTheScreen();
		expect(
			screen.getByRole("button", { name: "Component gallery" }),
		).toBeOnTheScreen();
	});

	it("REQ-010 AC-35 the limited shell shows the update banner with Check again", async () => {
		const onCheckAgain = jest.fn();
		await render(
			<ConnectedShell {...props({ limited: true, onCheckAgain })} />,
		);

		expect(screen.getByLabelText(LIMITED)).toBeOnTheScreen();
		await fireEvent.press(screen.getByRole("button", { name: "Check again" }));

		expect(onCheckAgain).toHaveBeenCalledTimes(1);
	});

	it("REQ-010 AC-35 the full, saved shell shows no banner", async () => {
		await render(<ConnectedShell {...props()} />);

		expect(screen.getByRole("header", { name: "WAW Tasks" })).toBeOnTheScreen();
		expect(screen.queryByLabelText(LIMITED)).toBeNull();
		expect(screen.queryByLabelText(NOT_SAVED)).toBeNull();
		expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
		expect(screen.queryByRole("alert")).toBeNull();
	});

	it("REQ-007 AC-28 warns that a connection that could not be saved will not survive a restart", async () => {
		await render(<ConnectedShell {...props({ persisted: false })} />);

		expect(screen.getByLabelText(NOT_SAVED)).toBeOnTheScreen();
		expect(screen.getByTestId("banner-warning")).toBeOnTheScreen();
		expect(screen.queryByLabelText(LIMITED)).toBeNull();
	});

	it("REQ-007 AC-28 Sign out calls onSignOut and is disabled while pending", async () => {
		const onSignOut = jest.fn();
		const view = await render(<ConnectedShell {...props({ onSignOut })} />);

		await fireEvent.press(screen.getByRole("button", { name: "Sign out" }));
		expect(onSignOut).toHaveBeenCalledTimes(1);

		await view.rerender(
			<ConnectedShell {...props({ onSignOut, signOutPending: true })} />,
		);
		const button = screen.getByRole("button", { name: "Sign out" });
		expect(button).toBeDisabled();
		await fireEvent.press(button);
		expect(onSignOut).toHaveBeenCalledTimes(1);
	});

	it("REQ-007 AC-28 shows the sign-out error as an alert", async () => {
		await render(
			<ConnectedShell
				{...props({ signOutError: "Sign-out failed. Try again." })}
			/>,
		);

		expect(screen.getByRole("alert")).toHaveTextContent(
			"Sign-out failed. Try again.",
		);
	});

	it("offers the component gallery only with onOpenGallery", async () => {
		const onOpenGallery = jest.fn();
		const view = await render(<ConnectedShell {...props()} />);

		expect(screen.getByRole("button", { name: "Sign out" })).toBeOnTheScreen();
		expect(
			screen.queryByRole("button", { name: "Component gallery" }),
		).toBeNull();

		await view.rerender(<ConnectedShell {...props({ onOpenGallery })} />);
		await fireEvent.press(
			screen.getByRole("button", { name: "Component gallery" }),
		);

		expect(onOpenGallery).toHaveBeenCalledTimes(1);
	});
});
