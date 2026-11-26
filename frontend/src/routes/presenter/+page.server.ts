import { read } from '$lib/server/read';
import type { Row, Settings } from '$lib/types';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ fetch, parent }) => {
	const { ready } = await parent();
	const [settings, claims] = await Promise.all([
		read<Settings>(fetch, '/api/settings'),
		ready ? read<Row[]>(fetch, '/api/claims') : { data: [], error: null }
	]);
	return { settings, claims };
};
