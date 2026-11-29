import fp from "fastify-plugin";

/** Another site may not frame any page of the app (clickjacking). */
export const FRAME_ANCESTORS = "frame-ancestors 'none'";

export default fp(async (fastify) => {
	fastify.addHook("onSend", async (_request, reply, payload) => {
		reply.header("content-security-policy", FRAME_ANCESTORS);
		return payload;
	});
});
