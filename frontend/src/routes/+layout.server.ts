import { env } from '$env/dynamic/private';
import { read } from '$lib/server/read';
import type { LayoutServerLoad } from './$types';

// The browser opens Studio, so this is the published address, not the one the backends use.
export const load: LayoutServerLoad = async ({ fetch }) => {
	const info = await read<{ database: string }>(fetch, '/api/info');
	return {
		studioUrl: (env.STUDIO_URL ?? 'http://localhost:9360').replace(/\/$/, ''),
		database: info.data?.database ?? null
	};
};
