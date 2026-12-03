// react-native loads a module the first time its export is read, so an export first read in
// a render is loaded, and on a cold cache compiled, inside that test's time. Record the
// exports read while this file loads, and those a render reads.
// Import this before anything that loads react-native, so the file's own loads are recorded.
const reactNative = jest.requireActual<Record<string, unknown>>("react-native");
const readWithTheFileSet = new Set<string>();
let reads: Set<string> | null = readWithTheFileSet;
for (const [name, property] of Object.entries(
	Object.getOwnPropertyDescriptors(reactNative),
)) {
	const { get } = property;
	if (!get || !property.configurable) continue;
	Object.defineProperty(reactNative, name, {
		...property,
		get() {
			reads?.add(name);
			return get.call(reactNative);
		},
	});
}
beforeAll(() => {
	reads = null;
});

/** The react-native exports read while the test file loaded (closed by a top-level beforeAll). */
export const readWithTheFile: ReadonlySet<string> = readWithTheFileSet;

/** Start recording reads into `target`, or stop recording with `null`. */
export function recordReads(target: Set<string> | null): void {
	reads = target;
}
