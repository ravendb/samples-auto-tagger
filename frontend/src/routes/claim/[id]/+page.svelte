<script lang="ts">
	// What the customer sees: the status in plain words, and how many assessors have answered.
	import { after, claimNo, customerStatus, slug } from '$lib/format';
	import { arrive, refreshWhile } from '$lib/poll.svelte';
	import type { Detail } from '$lib/types';

	let { data } = $props();
	const claim = $derived(data.claim.data as Detail | null);
	const status = $derived(claim ? customerStatus(claim) : null);
	const answered = $derived(Object.keys(claim?.assessments ?? {}).length);

	refreshWhile(() => claim?.status !== 'Dispatched');
</script>

<div class="track">
	{#if !claim || !status}
		<p class="error">{data.claim.error}</p>
	{:else}
		<p class="muted">{claimNo(claim.id)}, {claim.vehicle}</p>
		{#key claim.status}
			<div in:arrive>
				<h1 class={claim.status}>{status.title}</h1>
				<p class="lead">{status.text}</p>
				{#if claim.review}<p class="muted when">Dispatched {after(claim.reported, claim.review.At)} after you sent the photo.</p>{/if}
			</div>
		{/key}
		<ol class="progress">
			<li class="done">Claim received</li>
			<li class:done={claim.status !== 'Assessing'} class:now={claim.status === 'Assessing'}>Photo assessed</li>
			<li class:done={claim.status === 'Dispatched'} class:now={claim.status === 'FastTracked' || claim.status === 'CloserLook'}>Verified and dispatched</li>
		</ol>
		{#if claim.status === 'Assessing'}<p class="working">Three assessors look at your photo: {answered} of 3 have answered.</p>{/if}
		<img src="/api/claims/{slug(claim.id)}/photo" alt="The damage you sent with this claim" />
		<p><a href="/claim">Report another claim</a></p>
	{/if}
</div>

<style>
	.track {
		max-width: 34rem;
		margin: 0 auto;
	}

	h1 {
		font-size: 2.6rem;
		margin: 0.3rem 0 0.6rem;
	}

	h1.Dispatched {
		color: var(--go);
	}

	h1.CloserLook {
		color: var(--wait);
	}

	.lead {
		font-size: 1.1rem;
		margin-bottom: 1.5rem;
	}

	.when {
		margin: -1rem 0 1.5rem;
	}

	.progress {
		list-style: none;
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 0.3rem;
		margin-bottom: 1.5rem;
		font-weight: 600;
		font-size: 0.9rem;
	}

	.progress li {
		padding-top: 0.5rem;
		border-top: 6px solid var(--rule);
		color: var(--ink-2);
	}

	.progress .done {
		border-top-color: var(--go);
		color: var(--ink);
	}

	.progress .now {
		border-top-color: var(--marker);
		color: var(--ink);
	}

	img {
		width: 100%;
		margin-bottom: 1rem;
		border: 1px solid var(--rule);
	}
</style>
