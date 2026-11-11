<script lang="ts">
	// The presenter's page: set up RavenDB, load the demo claims, start over, change the routing rules, and the script for the meeting.
	import { invalidateAll } from '$app/navigation';
	import StudioLink from '$lib/StudioLink.svelte';
	import { send } from '$lib/api';
	import demo from '$lib/demo.json';
	import { slug } from '$lib/format';
	import { refreshWhile } from '$lib/poll.svelte';
	import type { Row, Settings } from '$lib/types';

	let { data } = $props();

	// One line of the setup answer: what setup created or found in RavenDB.
	type Item = { kind: string; name: string; status: string };

	const claims = $derived((data.claims.data ?? []) as Row[]);
	const assessing = $derived(claims.filter((c) => c.status === 'Assessing').length);
	refreshWhile(() => assessing > 0);

	let busy = $state('');
	let error = $state('');
	let items = $state<Item[]>([]);
	let sent = $state(0);
	let total = $state(0);
	let saved = $state('');

	const ready = $derived(data.info.data?.ready ?? false);
	// The form starts from the stored routing rules.
	let minAgreement = $state(2);
	let fastTrackUpTo = $state('moderate');
	$effect(() => {
		const settings = data.settings.data as Settings | null;
		if (settings) ({ minAgreement, fastTrackUpTo } = settings);
	});

	// Runs one action while its button shows it is busy, then reloads the page data. A failure shows the backend's message.
	async function run(name: string, action: () => Promise<void>) {
		busy = name;
		error = '';
		try {
			await action();
			await invalidateAll();
		} catch (e) {
			error = (e as Error).message;
		} finally {
			busy = '';
		}
	}

	const setup = () =>
		run('setup', async () => {
			items = (await send<{ items: Item[] }>('POST', '/api/setup')).items;
		});

	// Sent one by one in a fixed order, so the claim numbers match the demo script.
	const loadDemo = () =>
		run('demo', async () => {
			total = demo.claims.length;
			sent = 0;
			for (const claim of demo.claims) {
				const form = new FormData();
				for (const key of ['holder', 'policy', 'vehicle', 'statement', 'credit'] as const) form.set(key, claim[key]);
				form.set('photo', await (await fetch(`/demo/${claim.photo}`)).blob(), claim.photo);
				await send('POST', '/api/claims', form);
				sent++;
			}
		});

	const reset = () => {
		if (confirm('Delete every claim and ruling? The tasks and the routing rules stay.'))
			run('reset', async () => {
				await send('POST', '/api/reset');
			});
	};

	const saveSettings = (e: SubmitEvent) => {
		e.preventDefault();
		run('settings', async () => {
			await send('PUT', '/api/settings', { minAgreement, fastTrackUpTo });
			saved = 'Saved. The desk routes every claim again with the new rules.';
		});
	};
</script>

<h1>Presenter</h1>
<p class="lead">Prepare the demo before the meeting. During it, open RavenDB Studio from here to show where each step runs.</p>

{#if error}<p class="error" role="alert">{error}</p>{/if}

<section>
	<h2>Before the meeting</h2>
	<ol class="steps">
		<li>
			<h3>Set up RavenDB</h3>
			<p>
				{ready
					? 'RavenDB is set up: the assessor tasks, the ruling tasks, the embeddings task and the claims desk index exist.'
					: 'Creates the AI tasks, the connection strings to the model, the embeddings task and the claims desk index.'}
			</p>
			<button onclick={setup} disabled={!!busy}>{busy === 'setup' ? 'Setting up' : ready ? 'Check the setup again' : 'Set up RavenDB'}</button>
			{#if items.length}
				<ul class="items">
					{#each items as i}<li><span class="muted">{i.kind}</span> {i.name} <span class="muted">{i.status}</span></li>{/each}
				</ul>
			{/if}
		</li>
		<li>
			<h3>Load the demo claims</h3>
			<p>Sends a dozen claims from fictional customers, with real photos of damaged cars. RavenDB assesses them in a few minutes.</p>
			<button onclick={loadDemo} disabled={!!busy || !ready || claims.length > 0}>{busy === 'demo' ? `Sent ${sent} of ${total}` : 'Load demo claims'}</button>
			{#if assessing}
				<p class="muted">{assessing} of {claims.length} claims are being assessed. RavenDB writes the answers in batches, so the desk fills in waves.</p>
			{:else if claims.length}
				<p class="muted">{claims.length} claims are on the <a href="/">claims desk</a>, all assessed. Start over to load them again.</p>
			{/if}
		</li>
	</ol>
</section>

{#snippet claimOf(holder: string)}
	{@const row = claims.find((c) => c.holder === holder)}
	{#if row}<a href="/claims/{slug(row.id)}">{holder}'s claim</a>{:else}{holder}'s claim{/if}
{/snippet}

<section>
	<h2>During the meeting</h2>
	<p class="muted">Each step says what to do and what to say. The tour in the tutorial folder plays the same story by itself.</p>
	<ol class="steps">
		<li>
			<h3>The claims desk</h3>
			<p>Open the <a href="/">claims desk</a>.</p>
			<blockquote>
				Customers send one photo of the damage. AI running inside RavenDB prepares an assessment within a minute, and an adjuster verifies it before the claim is
				dispatched. The fast track holds the claims an adjuster can verify at a glance; the others need a closer look, with the reason in plain words.
			</blockquote>
		</li>
		<li>
			<h3>A customer reports a claim</h3>
			<p>
				Save <a href="/demo/{demo.live.photo}" download>this photo</a>, open <a href="/claim">Report a claim</a> and send it as {demo.live.holder}, policy {demo.live.policy},
				{demo.live.vehicle}: "{demo.live.statement}"
			</p>
			<blockquote>The app saves one document with the photo attached, and that is all it does. RavenDB calls the models.</blockquote>
		</li>
		<li>
			<h3>The claim file fills in</h3>
			<p>Open the new claim on the <a href="/">claims desk</a>. Each step of "How the claim was assessed" changes as its task answers.</p>
			<blockquote>
				Each assessor is its own AI task in RavenDB and answers on its own. With all three in, a judge model weighs them into the automated assessment, while
				another task looks for an earlier adjuster ruling.
			</blockquote>
		</li>
		<li>
			<h3>An adjuster verifies it</h3>
			<p>On the same claim, press "Dispatch claim". The customer page then reads "Your claim is dispatched".</p>
			<blockquote>The models propose and the adjuster decides. The claim is dispatched minutes after the photo arrived.</blockquote>
		</li>
		<li>
			<h3>The same claim in RavenDB</h3>
			<p>Open the claim in <StudioLink to={(s) => s.collection('Claims')}>Studio</StudioLink>, then the <StudioLink to={(s) => s.tasks()}>AI tasks</StudioLink>.</p>
			<blockquote>
				RavenDB wrote the assessments and the automated assessment into the claim, next to the adjuster's review. Each assessor is a prompt and two short scripts,
				and each can call a different model.
			</blockquote>
		</li>
		<li>
			<h3>An adjuster corrects the fast track</h3>
			<p>
				Open {@render claimOf(demo.revise.holder)}, on the fast track. Set it to {demo.revise.severity} damage, {demo.revise.parts.join(', ')} only, and dispatch
				it.
			</p>
			<blockquote>The automated assessment is a proposal. The photo shows only the corner of the bumper pulled loose, so the adjuster corrects it before dispatching.</blockquote>
		</li>
		<li>
			<h3>An adjuster writes a ruling</h3>
			<p>
				Open {@render claimOf(demo.ruling.holder)}, which needs a closer look. Set it to {demo.ruling.severity} damage, tick "Apply this outcome to similar claims"
				and write:
			</p>
			<blockquote class="condition">{demo.ruling.condition}</blockquote>
			<blockquote>The automated assessment says severe. The front end is crushed, but the cabin is intact: the adjuster revises it, and writes down when the same outcome applies.</blockquote>
		</li>
		<li>
			<h3>Similar claims follow</h3>
			<p>Open <a href="/rulings">Rulings</a>, then the <a href="/">claims desk</a>. Within a minute or two, the front-end crashes read "Ready to verify: Ruling 1 applies".</p>
			<blockquote>RavenDB embeds the ruling, finds it for every claim that needs a closer look and has no ruling yet, and checks each statement against each photo. The wrecks still need a closer look.</blockquote>
		</li>
		<li>
			<h3>Two proposals disagree</h3>
			<p>
				Open {@render claimOf(demo.dispute.holder)}. The automated assessment says severe, Ruling 1 says moderate. Pick {demo.dispute.severity} damage and dispatch
				it.
			</p>
			<blockquote>Every statement of the ruling is true, but on a 1992 car a new front end costs more than the car is worth. The adjuster decides which proposal is right.</blockquote>
		</li>
		<li>
			<h3>How it works</h3>
			<p>Close on <a href="/how">How it works</a>.</p>
			<blockquote>The models propose and the adjusters decide. The application saves documents and runs queries; every model call runs inside RavenDB.</blockquote>
		</li>
	</ol>
</section>

{#if data.settings.data}
	<section>
		<h2>Routing rules</h2>
		<form onsubmit={saveSettings}>
			<label>
				Assessors that must agree on the severity
				<select bind:value={minAgreement}>
					<option value={1}>1 of 3</option>
					<option value={2}>2 of 3</option>
					<option value={3}>All 3</option>
				</select>
			</label>
			<label>
				Fast track for damage up to
				<select bind:value={fastTrackUpTo}>
					<option value="minor">Minor</option>
					<option value="moderate">Moderate</option>
				</select>
			</label>
			<button disabled={!!busy}>Save rules</button>
		</form>
		<p class="muted">Severe damage always needs a closer look. The rules decide which claims an adjuster can verify at a glance; they live in one document that the claims desk index reads, so a change reroutes every claim.</p>
		{#if saved}<p>{saved}</p>{/if}
	</section>
{/if}

<section>
	<h2>Start over</h2>
	<p>Deletes every claim and ruling, so the story can run again. The tasks and the routing rules stay.</p>
	<button class="danger" onclick={reset} disabled={!!busy}>{busy === 'reset' ? 'Deleting' : 'Delete all claims and rulings'}</button>
</section>

<section>
	<h2>Show it in RavenDB Studio</h2>
	<ul class="studio">
		<li><StudioLink to={(s) => s.tasks()}>AI tasks</StudioLink> The three assessors, the judge that makes the automated assessment, the ruling search and the ruling check. Open one to show its prompt and scripts.</li>
		<li><StudioLink to={(s) => s.connectionStrings()}>Connection strings</StudioLink> One per task. Point one assessor at another model here; only that task changes.</li>
		<li><StudioLink to={(s) => s.collection('Claims')}>Claims</StudioLink> Each claim with its photo attached and every assessment written back into the document.</li>
		<li><StudioLink to={(s) => s.index('Claims/Desk')}>Claims desk index</StudioLink> Routes every claim: the status, the reason and the order of the desk.</li>
		<li><StudioLink to={(s) => s.collection('Rulings')}>Rulings</StudioLink> What adjusters wrote. RavenDB embeds each condition for the vector search.</li>
	</ul>
</section>

<style>
	h1 {
		margin-bottom: 0.5rem;
	}

	.lead {
		max-width: 44rem;
		margin-bottom: 1.5rem;
	}

	section {
		margin-bottom: 2.5rem;
		max-width: 52rem;
	}

	h2 {
		margin-bottom: 1rem;
	}

	.steps {
		list-style: none;
		counter-reset: step;
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.steps > li {
		counter-increment: step;
		position: relative;
		padding: 1.1rem 1.25rem 1.25rem 3.75rem;
		background: var(--sheet);
		border: 1px solid var(--rule);
	}

	.steps > li::before {
		content: counter(step);
		position: absolute;
		left: 1.1rem;
		top: 1rem;
		width: 1.8rem;
		height: 1.8rem;
		border-radius: 50%;
		background: var(--ink);
		color: #fff;
		display: grid;
		place-items: center;
		font-weight: 800;
	}

	.steps p {
		margin: 0.4rem 0 0.8rem;
	}

	blockquote {
		margin: 0.6rem 0;
		padding-left: 0.9rem;
		border-left: 4px solid var(--marker);
		font-style: italic;
	}

	blockquote.condition {
		border-left-color: var(--rule-strong);
		font-style: normal;
	}

	.items {
		list-style: none;
		margin-top: 0.8rem;
		columns: 2 18rem;
		font-size: 0.875rem;
	}

	form {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: 1rem 1.5rem;
		padding: 1.25rem;
		background: var(--sheet);
		border: 1px solid var(--rule);
		margin-bottom: 0.6rem;
	}

	label {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		font-weight: 600;
	}

	button.danger {
		background: var(--severe);
	}

	.studio {
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.studio :global(a) {
		font-weight: 600;
		margin-right: 0.4rem;
	}
</style>
