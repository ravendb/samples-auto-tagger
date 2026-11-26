import { read } from '$lib/server/read';
import type { Detail, Settings } from '$lib/types';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ fetch, params, parent }) => {
	await parent();
	const [claim, settings] = await Promise.all([
		read<Detail>(fetch, `/api/claims/${encodeURIComponent(params.id)}`),
		read<Settings>(fetch, '/api/settings')
	]);
	return { claim, settings };
};
