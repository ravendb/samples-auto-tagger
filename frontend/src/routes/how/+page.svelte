<script lang="ts">
	import StudioLink from '$lib/StudioLink.svelte';
	import type { Studio } from '$lib/studio';

	// Each step of a claim: what happens, the RavenDB feature that runs it, and what it writes into the claim document.
	const STEPS: { title: string; feature: string; text: string; writes: string; studio: (s: Studio) => string; where: string }[] = [
		{
			title: 'The customer sends a photo',
			feature: 'Document with an attachment',
			text: 'The app saves the claim and its photo in one transaction. That is the last thing the app does for this claim.',
			writes: 'Claim, photo',
			studio: (s) => s.collection('Claims'),
			where: 'Claims'
		},
		{
			title: 'Three assessors look at the photo',
			feature: 'Three GenAI tasks',
			text: 'Each task reads the attached photo, asks its question as a different trade, and calls its own model through its own connection string.',
			writes: 'Assessments',
			studio: (s) => s.tasks(),
			where: 'AI tasks'
		},
		{
			title: 'A judge makes the automated assessment',
			feature: 'GenAI task with an update script',
			text: 'Starts when all three assessments exist. The model weighs them against the photo; the script keeps only parts most assessors named and counts the votes.',
			writes: 'Decision',
			studio: (s) => s.tasks(),
			where: 'AI tasks'
		},
		{
			title: 'The closest adjuster ruling is found',
			feature: 'Embeddings generation and vector search',
			text: 'RavenDB embeds every ruling an adjuster writes. A query inside the task searches those embeddings before the model is called.',
			writes: 'Candidate ruling',
			studio: (s) => s.collection('Rulings'),
			where: 'Rulings'
		},
		{
			title: 'The ruling is checked against the photo',
			feature: 'GenAI task with a query tool',
			text: "The model sees the photo and the ruling's condition, nothing that the assessors wrote, and decides each statement of the condition.",
			writes: 'Check',
			studio: (s) => s.tasks(),
			where: 'AI tasks'
		},
		{
			title: 'The claim is routed',
			feature: 'Static index',
			text: 'The index puts the claim on the fast track or marks it for a closer look, from the automated assessment, the check and the routing rules. The desk is one query.',
			writes: 'Status, in the index',
			studio: (s) => s.index('Claims/Desk'),
			where: 'Claims desk index'
		},
		{
			title: 'An adjuster verifies and dispatches the claim',
			feature: 'Patch, then patch by query',
			text: "The adjuster's review is saved only if nobody changed the claim meanwhile. A review can carry a ruling, and every claim that needs a closer look and has no ruling yet then searches the rulings again. A ruling that already applies is never replaced.",
			writes: 'Review, new ruling',
			studio: (s) => s.collection('Rulings'),
			where: 'Rulings'
		}
	];
</script>

<h1>How it works</h1>
<p class="lead">
	The models propose and an adjuster decides. The application saves documents and runs queries; every model call, retry and write-back happens inside
	RavenDB, as the claim document fills step by step.
</p>

<ol class="flow">
	{#each STEPS as s}
		<li>
			<div class="what">
				<h2>{s.title}</h2>
				<p>{s.text}</p>
			</div>
			<div class="feature">
				<p class="name">{s.feature}</p>
				<p class="small"><StudioLink to={s.studio}>{s.where}</StudioLink></p>
			</div>
			<p class="writes"><span class="muted small">Writes</span> {s.writes}</p>
		</li>
	{/each}
</ol>

<p class="none">No queue, no worker service and no model client in the application.</p>

<style>
	h1 {
		margin-bottom: 0.5rem;
	}

	.lead {
		max-width: 46rem;
		margin-bottom: 2rem;
		font-size: 1.1rem;
	}

	.flow {
		list-style: none;
		counter-reset: step;
		max-width: 64rem;
	}

	.flow > li {
		counter-increment: step;
		position: relative;
		display: grid;
		grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr) 10rem;
		gap: 1.5rem;
		padding: 1rem 1.25rem 1rem 4rem;
		background: var(--sheet);
		border: 1px solid var(--rule);
		margin-bottom: 1.5rem;
	}

	.flow > li::before {
		content: counter(step);
		position: absolute;
		left: 1.1rem;
		top: 1rem;
		width: 1.9rem;
		height: 1.9rem;
		border-radius: 50%;
		background: var(--ink);
		color: #fff;
		display: grid;
		place-items: center;
		font-weight: 800;
	}

	/* The connector carries the claim document from one step to the next. */
	.flow > li:not(:last-child)::after {
		content: '';
		position: absolute;
		left: 2.05rem;
		bottom: calc(-1.5rem - 1px);
		height: 1.5rem;
		border-left: 2px solid var(--rule-strong);
	}

	h2 {
		font-size: 1.15rem;
		font-weight: 700;
		font-stretch: 100%;
		font-variation-settings: 'wdth' 100;
		letter-spacing: 0;
		margin-bottom: 0.35rem;
	}

	.feature {
		border-left: 4px solid var(--marker);
		padding-left: 0.8rem;
	}

	.name {
		font-weight: 700;
		margin-bottom: 0.3rem;
	}

	.small {
		font-size: 0.875rem;
	}

	.writes {
		align-self: center;
		font-weight: 600;
		display: flex;
		flex-direction: column;
	}

	.none {
		font-weight: 700;
		font-size: 1.1rem;
	}

	@media (max-width: 48rem) {
		.flow > li {
			grid-template-columns: 1fr;
			gap: 0.75rem;
		}
	}
</style>
