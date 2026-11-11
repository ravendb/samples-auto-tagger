<script lang="ts">
	// The rulings that adjusters wrote, each with the claims it applied to.
	import Severity from '$lib/Severity.svelte';
	import { claimNo, rulingNo, slug, when } from '$lib/format';
	import { arrive, refreshWhile } from '$lib/poll.svelte';

	let { data } = $props();

	// Applied counts grow while the claims that need a closer look are checked against a new ruling.
	refreshWhile(() => true);

	const rulings = $derived(data.rulings.data ?? []);
</script>

<h1>Adjuster rulings</h1>
<p class="intro">
	An adjuster writes a ruling while dispatching a claim. Each claim that needs a closer look is checked against the closest ruling, and moves to the fast
	track with the ruling's outcome when every statement of it is true in the claim's photo. An adjuster still verifies it.
</p>

{#if data.rulings.error}
	<p class="error">{data.rulings.error}</p>
{:else if rulings.length === 0}
	<section class="empty">
		<h2>No rulings yet</h2>
		<p>Open a claim that <a href="/">needs a closer look</a>, dispatch it and tick "Apply this outcome to similar claims".</p>
	</section>
{:else}
	<ol class="rulings">
		{#each rulings as r (r.id)}
			<li>
				<img src="/api/claims/{slug(r.claimId)}/photo" alt="The photo of {claimNo(r.claimId)}" loading="lazy" />
				<div>
					<h2>{rulingNo(r.id)}</h2>
					<blockquote>{r.condition}</blockquote>
					<p>Outcome <Severity value={r.severity} /></p>
					<p class="muted small">Written while dispatching <a href="/claims/{slug(r.claimId)}">{claimNo(r.claimId)}</a>, {when(r.at)}.</p>
				</div>
				<div class="applied">
					{#key r.applied}<p in:arrive><strong>{r.applied}</strong> {r.applied === 1 ? 'claim' : 'claims'} on the fast track by it</p>{/key}
					{#if r.embedded}
						{#key r.checked}<p class="small muted" in:arrive>{r.checked} {r.checked === 1 ? 'claim' : 'claims'} checked against it</p>{/key}
					{:else}
						<p class="small working">RavenDB is embedding its words for the vector search</p>
					{/if}
				</div>
			</li>
		{/each}
	</ol>
{/if}

<style>
	h1 {
		margin-bottom: 0.6rem;
	}

	.intro {
		max-width: 46rem;
		margin-bottom: 2rem;
	}

	.empty {
		padding: 2rem;
		background: var(--sheet);
		border: 1px solid var(--rule);
	}

	.empty h2 {
		margin-bottom: 0.5rem;
	}

	.rulings {
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.rulings > li {
		display: grid;
		grid-template-columns: 11rem minmax(0, 1fr) 9rem;
		gap: 1.5rem;
		padding: 1.25rem;
		background: var(--sheet);
		border: 1px solid var(--rule);
		border-left: 6px solid var(--marker);
	}

	img {
		width: 100%;
		aspect-ratio: 4 / 3;
		object-fit: cover;
	}

	h2 {
		margin-bottom: 0.5rem;
	}

	blockquote {
		padding-left: 1rem;
		border-left: 4px solid var(--rule-strong);
		font-size: 1.1rem;
		margin-bottom: 0.75rem;
	}

	li p {
		margin-bottom: 0.3rem;
	}

	.small {
		font-size: 0.875rem;
	}

	.applied {
		align-self: center;
		text-align: center;
		color: var(--ink-2);
	}

	.applied strong {
		display: block;
		font-size: 3rem;
		line-height: 1;
		font-weight: 800;
		font-variation-settings: 'wdth' 72;
		color: var(--go);
	}

	@media (max-width: 40rem) {
		.rulings > li {
			grid-template-columns: 1fr;
		}
	}
</style>
