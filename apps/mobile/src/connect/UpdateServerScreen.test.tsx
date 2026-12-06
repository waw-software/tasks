import { fireEvent, render, screen } from "@testing-library/react-native";
import {
	CodeBlock,
	UpdateServerScreen,
	type UpdateServerScreenProps,
} from "./UpdateServerScreen";

function props(
	overrides: Partial<UpdateServerScreenProps> = {},
): UpdateServerScreenProps {
	return {
		health: {
			apiVersion: 1,
			capabilities: [
				"connect",
				"today",
				"quick-add",
				"task-detail",
				"projects",
				"upcoming",
				"filters",
			],
		},
		appApiVersion: 2,
		pending: false,
		onRetry: jest.fn(),
		onContinue: jest.fn(),
		...overrides,
	};
}

describe("UpdateServerScreen", () => {
	it("REQ-010 AC-35 shows Your server API v1 and This app supports API v2 for appApiVersion 2", async () => {
		await render(<UpdateServerScreen {...props()} />);

		expect(
			screen.getByRole("header", { name: "Your server needs an update" }),
		).toBeOnTheScreen();
		expect(
			screen.getByText(
				"Your tasks are safe. Newer features stay off until the server is updated.",
			),
		).toBeOnTheScreen();
		expect(screen.getByLabelText("Your server: API v1")).toBeOnTheScreen();
		expect(
			screen.getByLabelText("This app supports: API v2"),
		).toBeOnTheScreen();
		expect(screen.getByText("Run this on the server")).toBeOnTheScreen();
		expect(
			screen.getByText("docker compose pull\ndocker compose up -d"),
		).toBeOnTheScreen();
	});

	it("REQ-010 AC-35 lists only known capability labels, never a server-supplied name", async () => {
		await render(
			<UpdateServerScreen
				{...props({
					health: { apiVersion: 1, capabilities: ["server-made-up-name"] },
					appApiVersion: 1,
				})}
			/>,
		);

		expect(screen.getByText("Waiting for the update")).toBeOnTheScreen();
		expect(screen.getByText("Connecting new devices")).toBeOnTheScreen();
		expect(screen.queryByText(/server-made-up-name/)).toBeNull();
	});

	it("REQ-010 AC-35 an M4 server lists Today view", async () => {
		await render(
			<UpdateServerScreen
				{...props({
					health: { apiVersion: 1, capabilities: ["connect"] },
					appApiVersion: 1,
				})}
			/>,
		);

		expect(screen.getByText("Waiting for the update")).toBeOnTheScreen();
		expect(screen.getByText("Today view")).toBeOnTheScreen();
		expect(screen.getByText("Quick add")).toBeOnTheScreen();
		expect(screen.queryByText("Connecting new devices")).toBeNull();
	});

	it("REQ-010 AC-35 a server without quick-add lists 'Quick add' on the update screen", async () => {
		await render(
			<UpdateServerScreen
				{...props({
					health: { apiVersion: 1, capabilities: ["connect", "today"] },
					appApiVersion: 1,
				})}
			/>,
		);

		expect(screen.getByText("Waiting for the update")).toBeOnTheScreen();
		expect(screen.getByText("Quick add")).toBeOnTheScreen();
		expect(screen.queryByText("Today view")).toBeNull();
		expect(screen.queryByText("Connecting new devices")).toBeNull();
	});

	it("REQ-010 AC-35 a server without task-detail lists 'Task detail'", async () => {
		await render(
			<UpdateServerScreen
				{...props({
					health: {
						apiVersion: 1,
						capabilities: ["connect", "today", "quick-add"],
					},
					appApiVersion: 1,
				})}
			/>,
		);

		expect(screen.getByText("Waiting for the update")).toBeOnTheScreen();
		expect(screen.getByText("Task detail")).toBeOnTheScreen();
		expect(screen.queryByText("Quick add")).toBeNull();
		expect(screen.queryByText("Today view")).toBeNull();
		expect(screen.queryByText("Connecting new devices")).toBeNull();
	});

	it("REQ-010 AC-35 the update screen lists Projects for an M7 server", async () => {
		await render(
			<UpdateServerScreen
				{...props({
					health: {
						apiVersion: 1,
						capabilities: ["connect", "today", "quick-add", "task-detail"],
					},
					appApiVersion: 1,
				})}
			/>,
		);

		expect(screen.getByText("Waiting for the update")).toBeOnTheScreen();
		expect(screen.getByText("Projects")).toBeOnTheScreen();
		expect(screen.queryByText("Task detail")).toBeNull();
	});

	it("REQ-010 AC-35 the update screen lists Upcoming for an M8 server", async () => {
		await render(
			<UpdateServerScreen
				{...props({
					health: {
						apiVersion: 1,
						capabilities: [
							"connect",
							"today",
							"quick-add",
							"task-detail",
							"projects",
						],
					},
					appApiVersion: 1,
				})}
			/>,
		);

		expect(screen.getByText("Waiting for the update")).toBeOnTheScreen();
		expect(screen.getByText("Upcoming")).toBeOnTheScreen();
		expect(screen.queryByText("Projects")).toBeNull();
	});

	it("REQ-010 AC-35 the update screen lists Search and filters for an M9 server", async () => {
		await render(
			<UpdateServerScreen
				{...props({
					health: {
						apiVersion: 1,
						capabilities: [
							"connect",
							"today",
							"quick-add",
							"task-detail",
							"projects",
							"upcoming",
						],
					},
					appApiVersion: 1,
				})}
			/>,
		);

		expect(screen.getByText("Waiting for the update")).toBeOnTheScreen();
		expect(screen.getByText("Search and filters")).toBeOnTheScreen();
		expect(screen.queryByText("Upcoming")).toBeNull();
	});

	it("REQ-010 AC-35 omits the waiting list when no known capability is missing", async () => {
		await render(<UpdateServerScreen {...props()} />);

		expect(screen.getByText("Run this on the server")).toBeOnTheScreen();
		expect(screen.queryByText("Waiting for the update")).toBeNull();
		expect(screen.queryByText("Connecting new devices")).toBeNull();
	});

	it("REQ-010 AC-35 Check again calls onRetry and is disabled while pending", async () => {
		const onRetry = jest.fn();
		const view = await render(<UpdateServerScreen {...props({ onRetry })} />);

		await fireEvent.press(screen.getByRole("button", { name: "Check again" }));
		expect(onRetry).toHaveBeenCalledTimes(1);

		await view.rerender(
			<UpdateServerScreen {...props({ onRetry, pending: true })} />,
		);
		const again = screen.getByRole("button", { name: "Check again" });
		expect(again).toBeDisabled();
		await fireEvent.press(again);
		expect(onRetry).toHaveBeenCalledTimes(1);
	});

	it("REQ-010 AC-35 Continue with limited features calls onContinue", async () => {
		const onContinue = jest.fn();
		const onRetry = jest.fn();
		await render(<UpdateServerScreen {...props({ onContinue, onRetry })} />);

		await fireEvent.press(
			screen.getByRole("button", { name: "Continue with limited features" }),
		);

		expect(onContinue).toHaveBeenCalledTimes(1);
		expect(onRetry).not.toHaveBeenCalled();
	});

	it("REQ-010 AC-35 CodeBlock shows the whole command as selectable text", async () => {
		await render(<CodeBlock code={"first line\nsecond line"} />);

		const code = screen.getByText("first line\nsecond line");
		expect(code.props.selectable).toBe(true);
		expect(code.props.numberOfLines).toBeUndefined();
	});
});
