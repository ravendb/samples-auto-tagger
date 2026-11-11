<script lang="ts">
	// A link that opens a Studio page in a new tab. It shows only once the database name is known.
	import type { Snippet } from 'svelte';
	import { getContext } from 'svelte';
	import type { Studio } from '$lib/studio';

	let { to, children }: { to: (studio: Studio) => string; children: Snippet } = $props();
	const studio = getContext<() => Studio | null>('studio');
	const links = $derived(studio());
</script>

{#if links}
	<a href={to(links)} target="_blank" rel="noopener noreferrer">{@render children()} (Studio, new tab)</a>
{/if}
