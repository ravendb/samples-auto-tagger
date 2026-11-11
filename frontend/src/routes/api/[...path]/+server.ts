// Same-origin API proxy: the browser calls the frontend, which forwards to the backend.

import { BACKEND } from '$lib/server/read';
import type { RequestHandler } from './$types';

const handler: RequestHandler = async ({ request, params, url }) => {
	const target = `${BACKEND}/api/${params.path}${url.search}`;

	const headers = new Headers(request.headers);
	headers.delete('host');

	const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
	const res = await fetch(target, {
		method: request.method,
		headers,
		body: hasBody ? await request.arrayBuffer() : undefined,
		// @ts-expect-error: Node's fetch accepts duplex, which the types omit
		duplex: hasBody ? 'half' : undefined
	});

	const responseHeaders = new Headers(res.headers);
	responseHeaders.delete('transfer-encoding');

	return new Response(res.body, {
		status: res.status,
		statusText: res.statusText,
		headers: responseHeaders
	});
};

export const GET = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
export const OPTIONS = handler;
