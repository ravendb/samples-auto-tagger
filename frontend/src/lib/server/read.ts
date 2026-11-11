import { env } from '$env/dynamic/private';
import { api } from '$lib/api';

// The backend that the stack runs. Every backend serves the same API.
export const BACKEND = env.BACKEND_URL ?? `http://backend-${env.BACKEND ?? 'typescript'}:5000`;

// Loaders never throw: a page shows the error sentence instead of a failed load.
export async function read<T>(fetch: typeof globalThis.fetch, path: string) {
	try {
		return { data: await api<T>(fetch, BACKEND, path), error: null };
	} catch (e) {
		return { data: null, error: (e as Error).message };
	}
}
