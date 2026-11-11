// One call for the browser (base '' goes through the proxy) and for the server loaders (base is the backend URL).
// Failures throw an ApiError whose message is the backend's own error text, ready to show.
export class ApiError extends Error {
	constructor(
		message: string,
		readonly status: number
	) {
		super(message);
	}
}

export async function api<T>(fetch: typeof globalThis.fetch, base: string, path: string, method = 'GET', body?: unknown): Promise<T> {
	// A FormData body keeps its own multipart content type.
	const payload = body === undefined || body instanceof FormData ? body : JSON.stringify(body);
	let res: Response;
	try {
		res = await fetch(base + path, { method, headers: typeof payload === 'string' ? { 'content-type': 'application/json' } : undefined, body: payload });
	} catch {
		throw new ApiError('The backend is not reachable.', 0);
	}
	const answer = await res.json().catch(() => null);
	if (!res.ok) throw new ApiError(answer?.error ?? `The backend answered ${res.status}.`, res.status);
	return answer;
}

export const send = <T>(method: string, path: string, body?: unknown) => api<T>(fetch, '', path, method, body);
