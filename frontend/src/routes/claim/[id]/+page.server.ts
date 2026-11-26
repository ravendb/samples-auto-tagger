import { read } from '$lib/server/read';
import type { Detail } from '$lib/types';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ fetch, params, parent }) => {
	await parent();
	return { claim: await read<Detail>(fetch, `/api/claims/${encodeURIComponent(params.id)}`) };
};
