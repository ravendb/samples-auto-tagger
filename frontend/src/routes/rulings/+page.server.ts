import { read } from '$lib/server/read';
import type { RulingRow } from '$lib/types';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ fetch }) => ({ rulings: await read<RulingRow[]>(fetch, '/api/rulings') });
