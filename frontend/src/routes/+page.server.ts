import { read } from '$lib/server/read';
import type { Row, Stats } from '$lib/types';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ fetch, parent }) => {
	await parent();
	const [claims, stats] = await Promise.all([read<Row[]>(fetch, '/api/claims'), read<Stats>(fetch, '/api/stats')]);
	return { claims, stats };
};
