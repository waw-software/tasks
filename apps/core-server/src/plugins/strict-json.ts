import { errorCodes } from "fastify";
import fp from "fastify-plugin";

// Module level; a non-streaming decode() keeps no state between calls. The BOM is left in
// the text (ignoreBOM) for secure-json-parse to strip, as before, so a double BOM stays a 400.
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * Fastify's default JSON parser decodes with Buffer#toString, which replaces invalid UTF-8
 * with U+FFFD (issue #84). This parser refuses such a body with the same 400 as any other
 * malformed JSON, and hands valid text to Fastify's own parser.
 */
export default fp(async (fastify) => {
	const { onProtoPoisoning, onConstructorPoisoning } = fastify.initialConfig;
	const parseJson = fastify.getDefaultJsonParser(
		onProtoPoisoning ?? "error",
		onConstructorPoisoning ?? "error",
	);
	fastify.addContentTypeParser<Buffer>(
		"application/json",
		{ parseAs: "buffer" },
		(request, body, done) => {
			let text: string;
			try {
				text = utf8.decode(body);
			} catch {
				done(new errorCodes.FST_ERR_CTP_INVALID_JSON_BODY(), undefined);
				return;
			}
			parseJson(request, text, done);
		},
	);
});
