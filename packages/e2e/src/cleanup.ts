import { redact } from "./redact.ts";

export type Defer = (step: () => Promise<void> | void) => void;

function messageOf(error: unknown): string {
	return redact(error instanceof Error ? error.message : String(error));
}

/**
 * Runs `body`; then every deferred step in reverse order, each awaited, each
 * even if an earlier one rejected. A failed body keeps its own error, and the
 * cleanup failures go to stderr. After a passing body they are the error.
 */
export async function withCleanup<T>(
	body: (defer: Defer) => Promise<T>,
): Promise<T> {
	const steps: Parameters<Defer>[0][] = [];
	const runSteps = async () => {
		const failures: string[] = [];
		for (const step of steps.reverse()) {
			try {
				await step();
			} catch (error) {
				failures.push(messageOf(error));
			}
		}
		return failures;
	};

	let result: T;
	try {
		result = await body((step) => {
			steps.push(step);
		});
	} catch (error) {
		for (const failure of await runSteps()) {
			console.error(`cleanup: ${failure}`);
		}
		throw error;
	}
	const failures = await runSteps();
	if (failures.length > 0) {
		throw new Error(`cleanup failed: ${failures.join("; ")}`);
	}
	return result;
}
