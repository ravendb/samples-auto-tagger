<script lang="ts">
	// The claims desk: the claims grouped by status, with how many the fast track holds and how many of those an adjuster's ruling put there.
	import Severity from '$lib/Severity.svelte';
	import { claimNo, outcome, slug, when } from '$lib/format';
	import { refreshWhile } from '$lib/poll.svelte';
	import { crossfade } from 'svelte/transition';
	import type { Row, Status } from '$lib/types';

	let { data } = $props();

	// The desk follows new claims and decisions as they happen.
	refreshWhile(() => true);

	const GROUPS: { status: Status; title: string; empty?: string }[] = [
		{ status: 'CloserLook', title: 'Needs a closer look', empty: 'No claim needs a closer look.' },
		{ status: 'FastTracked', title: 'Fast track: ready to verify' },
		{ status: 'Assessing', title: 'Being assessed' },
		{ status: 'Dispatched', title: 'Verified and dispatched' }
	];

	// A row that changes status moves to its new group.
	const [send, receive] = crossfade({ duration: 700 });

	const claims = $derived(data.claims.data ?? []);
	const count = (status: Status) => data.stats.data?.status[status] ?? 0;
	const assessed = $derived(count('FastTracked') + count('CloserLook') + count('Dispatched'));
	const byRuling = $derived(claims.filter((claim: Row) => claim.status === 'FastTracked' && claim.ruling).length);
	const share = (n: number) => (assessed ? Math.round((100 * n) / assessed) : 0);
</script>

<header>
	<h1>Claims desk</h1>
	<a href="/claim">Report a claim as a customer</a>
</header>

{#if data.claims.error}
	<p class="error">{data.claims.error}</p>
{:else if claims.length === 0}
	<section class="empty">
		<h2>No claims yet</h2>
		<p>Claims appear here the moment a customer sends one. <a href="/claim">Report a claim</a> to see the first one arrive.</p>
	</section>
{:else}
	<section class="summary" aria-label="Claims by status">
		<p class="headline">
			{#if assessed}
				<strong>{count('FastTracked')} of {assessed}</strong> assessed claims are on the fast track{#if byRuling}, {byRuling} of them by an adjuster's ruling{/if}. An
				adjuster verifies every claim before it is dispatched.
			{:else}
				The first claims are being assessed.
			{/if}
		</p>
		<div class="bar" aria-hidden="true">
			{#each ['FastTracked', 'Dispatched', 'CloserLook', 'Assessing'] as status}
				{#if count(status as Status)}
					<span class={status} style="flex-grow: {count(status as Status)}"></span>
				{/if}
			{/each}
		</div>
		<ul class="legend">
			<li><span class="FastTracked"></span>{count('FastTracked')} on the fast track ({share(count('FastTracked'))}%)</li>
			<li><span class="Dispatched"></span>{count('Dispatched')} verified and dispatched</li>
			<li><span class="CloserLook"></span>{count('CloserLook')} need a closer look</li>
			<li><span class="Assessing"></span>{count('Assessing')} being assessed</li>
		</ul>
	</section>

	{#each GROUPS as g}
		{@const rows = claims.filter((claim: Row) => claim.status === g.status)}
		{#if rows.length || g.empty}
			<section class="group">
				<h2>{g.title} <span class="muted">{rows.length}</span></h2>
				{#if rows.length === 0}
					<p class="muted">{g.empty}</p>
				{:else}
					<ul class="rows">
						{#each rows as claim (claim.id)}
							<li in:receive|global={{ key: claim.id }} out:send|global={{ key: claim.id }}>
								<a href="/claims/{slug(claim.id)}" class="row {claim.status}">
									<img src="/api/claims/{slug(claim.id)}/photo" alt="" loading="lazy" />
									<span class="who">
										<strong>{claimNo(claim.id)}</strong>
										<span class="muted">{when(claim.reported)}</span>
									</span>
									<span class="who">
										<span>{claim.holder}</span>
										<span class="muted">{claim.vehicle}</span>
									</span>
									<span>{#if claim.status !== 'Assessing'}<Severity value={claim.severity} />{/if}</span>
									<span class="outcome">{outcome(claim)}</span>
								</a>
							</li>
						{/each}
					</ul>
				{/if}
			</section>
		{/if}
	{/each}
{/if}

<style>
	header {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: baseline;
		gap: 0.5rem 1rem;
		margin-bottom: 1.5rem;
	}

	.empty {
		padding: 2rem;
		background: var(--sheet);
		border: 1px solid var(--rule);
	}

	.empty h2 {
		margin-bottom: 0.5rem;
	}

	.summary {
		margin-bottom: 2.5rem;
	}

	.headline {
		font-size: 1.35rem;
		max-width: 48rem;
		margin-bottom: 0.75rem;
	}

	.headline strong {
		font-size: 2rem;
		font-weight: 800;
		font-variation-settings: 'wdth' 72;
	}

	.bar {
		display: flex;
		gap: 2px;
		height: 1.1rem;
		background: var(--rule);
	}

	.bar span {
		flex-basis: 0;
		transition: flex-grow 0.6s ease;
	}

	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem 1.5rem;
		list-style: none;
		margin-top: 0.6rem;
		font-size: 0.9rem;
	}

	.legend span {
		display: inline-block;
		width: 0.75rem;
		height: 0.75rem;
		margin-right: 0.4rem;
		vertical-align: -0.05rem;
	}

	.FastTracked {
		background: var(--go);
	}
	.Dispatched {
		background: var(--ink);
	}
	.CloserLook {
		background: var(--wait);
	}
	.Assessing {
		background: var(--rule-strong);
	}

	.group {
		margin-bottom: 2rem;
	}

	.group h2 {
		margin-bottom: 0.6rem;
	}

	.rows {
		list-style: none;
		border-top: 1px solid var(--rule);
	}

	.row {
		display: grid;
		grid-template-columns: 5.5rem 9rem minmax(10rem, 1fr) 11rem minmax(10rem, 1fr);
		gap: 1rem;
		align-items: center;
		padding: 0.6rem 0.75rem 0.6rem 0;
		border-bottom: 1px solid var(--rule);
		background: var(--sheet);
		color: inherit;
		text-decoration: none;
		border-left: 4px solid transparent;
	}

	.row:hover {
		background: #f7f9fb;
	}

	.row.CloserLook {
		border-left-color: var(--wait);
	}

	.row.FastTracked {
		border-left-color: var(--go);
	}

	.row img {
		width: 5rem;
		height: 3.4rem;
		object-fit: cover;
		background: var(--rule);
		margin-left: 0.5rem;
	}

	.who {
		display: flex;
		flex-direction: column;
		line-height: 1.3;
	}

	.outcome {
		font-weight: 600;
	}

	.row.CloserLook .outcome {
		color: var(--wait);
	}

	.row.FastTracked .outcome {
		color: var(--go);
	}

	.row.Assessing .outcome {
		color: var(--ink-2);
	}

	@media (max-width: 760px) {
		.row {
			grid-template-columns: 5.5rem 1fr;
			gap: 0.25rem 1rem;
		}
		.row img {
			grid-row: span 4;
		}
	}
</style>
