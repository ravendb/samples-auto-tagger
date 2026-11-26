import { env } from '$env/dynamic/private';
import { redirect } from '@sveltejs/kit';
import { read } from '$lib/server/read';
import type { LayoutServerLoad } from './$types';

// Setup creates the desk index that every page but the presenter's reads, so until setup has run they all lead to the presenter page.
// A page load that calls the backend awaits this load first.
export const load: LayoutServerLoad = async ({ fetch, url }) => {
	const info = await read<{ database: string; ready: boolean }>(fetch, '/api/info');
	if (info.data?.ready === false && url.pathname !== '/presenter') redirect(307, '/presenter');
	return {
		// The browser opens Studio, so this is the published address, not the one the backends use.
		studioUrl: (env.STUDIO_URL ?? 'http://localhost:9360').replace(/\/$/, ''),
		database: info.data?.database ?? null,
		ready: info.data?.ready ?? false
	};
};
