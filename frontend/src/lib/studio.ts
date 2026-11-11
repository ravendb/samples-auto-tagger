// Every Studio link is built here. Each route is one that Studio 7.2.7 opens; a document link needs a document that exists.
export function studioLinks(address: string, database: string) {
	const url = (route: string, params: Record<string, string> = {}) =>
		`${address}/studio/index.html#${route}?&${new URLSearchParams({ ...params, database })}`;
	const document = (collection: string, id: string) => url('databases/edit', { collection, id });

	return {
		claim: (id: string) => document('Claims', id),
		ruling: (id: string) => document('Rulings', id),
		collection: (collection: string) => url('databases/documents', { collection }),
		embedding: (rulingId: string) => document('@embeddings/Rulings', `embeddings/${rulingId.toLowerCase()}`),
		tasks: () => url('databases/tasks/ongoingTasks'),
		connectionStrings: () => url('databases/settings/connectionStrings'),
		indexes: () => url('databases/indexes'),
		index: (name: string) => url(`databases/indexes/edit/${encodeURIComponent(name)}`)
	};
}

export type Studio = ReturnType<typeof studioLinks>;
