import { read } from '$lib/server/read';
import type { Row, Settings } from '$lib/types';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ fetch }) => {
	const [info, settings, claims] = await Promise.all([
		read<{ ready: boolean; documents: number }>(fetch, '/api/info'),
		read<Settings>(fetch, '/api/settings'),
		read<Row[]>(fetch, '/api/claims')
	]);
	return { info, settings, claims };
};
