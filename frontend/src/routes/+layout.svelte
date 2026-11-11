<script lang="ts">
	// The frame of every page: the navigation, and the Studio links that the pages share through a context.
	import type { Snippet } from 'svelte';
	import { setContext } from 'svelte';
	import { page } from '$app/state';
	import { studioLinks } from '$lib/studio';

	let { children, data }: { children: Snippet; data: { studioUrl: string; database: string | null } } = $props();

	const studio = $derived(data.database ? studioLinks(data.studioUrl, data.database) : null);
	setContext('studio', () => studio);

	const PAGES = [
		{ href: '/claim', label: 'Report a claim' },
		{ href: '/', label: 'Claims desk' },
		{ href: '/rulings', label: 'Rulings' }
	];
	const BACKSTAGE = [
		{ href: '/how', label: 'How it works' },
		{ href: '/presenter', label: 'Presenter' }
	];

	// A page is current when the path is its own or below it. The desk also owns the claim pages.
	const under = (href: string) => page.url.pathname === href || page.url.pathname.startsWith(href + '/');
	const current = (href: string) => (href === '/' ? under('/') || under('/claims') : under(href));
</script>

<svelte:head>
	<title>Northwind Insurance</title>
</svelte:head>

<nav aria-label="Main">
	<a class="brand" href="/">
		<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 4 5v6c0 5 3.4 9.3 8 11 4.6-1.7 8-6 8-11V5z" /></svg>
		Northwind Insurance
	</a>
	{#each [PAGES, BACKSTAGE] as group}
		<ul>
			{#each group as p}
				<li><a href={p.href} aria-current={current(p.href) ? 'page' : undefined}>{p.label}</a></li>
			{/each}
		</ul>
	{/each}
</nav>

<main>
	{@render children()}
</main>

<style>
	:global(:root) {
		--paper: #eef1f4;
		--sheet: #ffffff;
		--ink: #15233b;
		--ink-2: #4e5b70;
		--rule: #cad2dd;
		--rule-strong: #8e9bb0;
		--marker: #ffd60a;
		--minor: #ffe680;
		--moderate: #ffa94d;
		--severe: #c8102e;
		--go: #16795f;
		--wait: #b4462b;
		--link: #1f4fb8;
		--condensed: 'Archivo', system-ui, sans-serif;
	}

	:global(*, *::before, *::after) {
		box-sizing: border-box;
		margin: 0;
		padding: 0;
	}

	:global(body) {
		font-family: 'Archivo', system-ui, sans-serif;
		font-variation-settings: 'wdth' 100;
		background: var(--paper);
		color: var(--ink);
		line-height: 1.5;
		overflow-wrap: anywhere;
	}

	:global(h1, h2, h3) {
		font-weight: 800;
		line-height: 1.1;
	}

	/* Condensed only at display sizes: below them the letters run together. */
	:global(h1, h2) {
		font-stretch: 72%;
		font-variation-settings: 'wdth' 72;
		letter-spacing: -0.01em;
	}


	:global(h1) {
		font-size: 2.25rem;
	}

	:global(h2) {
		font-size: 1.4rem;
	}

	:global(h3) {
		font-size: 1.1rem;
		font-weight: 700;
	}

	:global(a) {
		color: var(--link);
	}

	:global(:focus-visible) {
		outline: 3px solid var(--link);
		outline-offset: 2px;
	}

	:global(button) {
		padding: 0.55rem 1.1rem;
		border: 2px solid var(--ink);
		border-radius: 3px;
		background: var(--ink);
		color: #fff;
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}

	:global(button.quiet) {
		background: transparent;
		color: var(--ink);
	}

	:global(button:disabled) {
		opacity: 0.6;
		cursor: wait;
	}

	:global(input, select, textarea) {
		width: 100%;
		padding: 0.55rem 0.7rem;
		border: 1px solid var(--rule-strong);
		border-radius: 3px;
		font: inherit;
		background: var(--sheet);
		color: inherit;
	}

	:global(label) {
		display: block;
		font-weight: 600;
		margin-bottom: 0.3rem;
	}

	:global(.error) {
		color: var(--severe);
		font-weight: 600;
	}

	/* A RavenDB task is waiting for its model. */
	:global(.working::before) {
		content: '';
		display: inline-block;
		width: 0.6rem;
		height: 0.6rem;
		margin-right: 0.5rem;
		border-radius: 50%;
		background: var(--marker);
		animation: working 1.4s ease-out infinite;
	}

	@keyframes -global-working {
		from {
			box-shadow: 0 0 0 0 var(--marker);
		}
		to {
			box-shadow: 0 0 0 0.5rem transparent;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		:global(.working::before) {
			animation: none;
		}
	}

	:global(.muted) {
		color: var(--ink-2);
	}

	nav {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 2rem;
		padding: 0.8rem max(1rem, calc((100vw - 1200px) / 2));
		background: var(--ink);
		color: #fff;
	}

	nav :global(:focus-visible) {
		outline-color: #fff;
	}

	.brand {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		color: #fff;
		text-decoration: none;
		font-weight: 800;
		font-size: 1.15rem;
		font-variation-settings: 'wdth' 80;
	}

	.brand svg {
		width: 1.3rem;
		fill: var(--marker);
	}

	ul {
		display: flex;
		gap: 1.5rem;
		list-style: none;
	}

	ul:last-child {
		margin-left: auto;
	}

	ul a {
		color: #d6dceb;
		text-decoration: none;
		padding-bottom: 0.2rem;
		border-bottom: 3px solid transparent;
	}

	ul a[aria-current='page'] {
		color: #fff;
		border-bottom-color: var(--marker);
	}

	main {
		padding: 2rem max(1rem, calc((100vw - 1200px) / 2)) 4rem;
	}
</style>
