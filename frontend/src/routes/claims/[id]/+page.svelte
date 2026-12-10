<script lang="ts">
	// The adjuster's view of one claim, from the photo to the dispatch, with the form that verifies it.
	import { invalidateAll } from '$app/navigation';
	import CarDiagram from '$lib/CarDiagram.svelte';
	import Severity from '$lib/Severity.svelte';
	import { send } from '$lib/api';
	import { ASSESSORS, SEVERITY_TEXT, after, claimNo, outcome, rulingNo, slug, when } from '$lib/format';
	import { arrive, refreshWhile } from '$lib/poll.svelte';
	import type { Detail, Settings, Severity as Level } from '$lib/types';

	let { data } = $props();

	// The parts that the assessors and the judge name. The form offers the same list.
	const PARTS = ['front bumper', 'grille', 'headlight', 'hood', 'fender', 'windshield', 'side mirror', 'door', 'side window', 'roof', 'rear window', 'trunk', 'taillight', 'rear bumper', 'wheel'];
	const LEVELS: Level[] = ['minor', 'moderate', 'severe'];

	const claim = $derived(data.claim.data as Detail | null);
	const settings = $derived(data.settings.data as Settings | null);
	// The judge's verdict on the parts the assessors named: kept in the automated assessment, or dropped.
	const kept = $derived(claim?.decision?.Parts.filter((p) => p.Keep).map((p) => p.Part) ?? []);
	const dropped = $derived(claim?.decision?.Parts.filter((p) => !p.Keep).map((p) => p.Part) ?? []);
	const assessors = $derived(Object.keys(claim?.assessments ?? {}).length);

	// Until an adjuster dispatches the claim, a new ruling can check it again.
	refreshWhile(() => claim?.status !== 'Dispatched');

	// Who proposed a severity: the automated assessment and, when it applies, the ruling.
	const proposedBy = (level: Level) =>
		[claim?.decision?.Severity === level && 'the automated assessment', claim?.check?.Applies && claim.check.Severity === level && rulingNo(claim.check.Ruling!)].filter(Boolean).join(' and ');
	// The ruling and the automated assessment propose different severities, so the adjuster has to choose.
	const disputed = $derived(!!claim?.decision && !!claim.check?.Applies && claim.check.Severity !== claim.decision.Severity);

	// Why the desk routed the claim as it did: the reason from the index, the votes and the routing rules in force.
	function routing(claim: Detail, settings: Settings | null) {
		const votes = claim.decision?.SeverityVotes ?? 0;
		if (claim.status === 'Assessing') return 'The claim is routed once every assessment is in.';
		if (claim.ruling) return `${rulingNo(claim.ruling)} applies to this photo, which puts the claim on the fast track with the adjuster's earlier outcome: ${claim.check?.Severity} damage.`;
		if (claim.reason === 'Possible total loss') return 'Severe damage always needs a closer look.';
		if (claim.reason === 'Assessors disagree') return `Only ${votes} of ${assessors} assessors gave the automated assessment's rating, and the fast track needs ${settings?.minAgreement ?? 2}.`;
		if (claim.reason) return `Only damage up to ${settings?.fastTrackUpTo ?? 'moderate'} goes on the fast track.`;
		return `${votes} of ${assessors} assessors agree on ${claim.decision?.Severity} damage, which puts the claim on the fast track.`;
	}

	// The form starts from the proposal on the desk; it resets when the claim changes underneath.
	let severity = $state<Level>('moderate');
	let parts = $state<string[]>([]);
	let note = $state('');
	let makeRuling = $state(false);
	let condition = $state('');
	let saving = $state(false);
	let error = $state('');
	let saved = $state('');
	let seen = -1;
	$effect(() => {
		if (!claim || claim.token === seen) return;
		seen = claim.token;
		severity = claim.review?.Severity ?? claim.severity ?? 'moderate';
		parts = claim.review?.Parts ?? kept;
	});

	// Sends the review with the token the page was showing. A claim that changed since is refused, and the page shows the backend's message.
	async function dispatch(e: SubmitEvent) {
		e.preventDefault();
		if (!claim) return;
		saving = true;
		error = '';
		try {
			const result = await send<{ ruling: string | null }>('POST', `/api/claims/${slug(claim.id)}/review`, {
				severity,
				parts,
				note,
				condition: makeRuling ? condition : null,
				token: claim.token
			});
			saved = result.ruling
				? `Claim dispatched. ${rulingNo(result.ruling)} is saved, and every claim that needs a closer look and has no ruling yet is being checked against it.`
				: 'Claim dispatched.';
			makeRuling = false;
			condition = '';
			note = '';
			await invalidateAll();
		} catch (err) {
			error = (err as Error).message;
		} finally {
			saving = false;
		}
	}
</script>

<p class="back"><a href="/">Claims desk</a></p>

{#if !claim}
	<p class="error">{data.claim.error}</p>
{:else}
	<header>
		<div>
			<h1>{claimNo(claim.id)}</h1>
			<p class="muted">{claim.holder}, policy {claim.policy}, {claim.vehicle}. Reported {when(claim.reported)}.</p>
		</div>
		{#key claim.status}<p class="status {claim.status}" in:arrive>{outcome(claim)}</p>{/key}
	</header>

	<div class="sheet">
		<figure>
			<img src="/api/claims/{slug(claim.id)}/photo" alt="The photo the customer sent with {claimNo(claim.id)}" />
			{#if claim.credit}<figcaption class="muted">Photo: {claim.credit}</figcaption>{/if}
		</figure>

		{#key claim.status}
			<div class="verdict" in:arrive>
				<CarDiagram marked={claim.review?.Parts ?? kept} dropped={claim.review ? [] : dropped} label="Damaged parts of the vehicle, marked on a top view" />
				{#if claim.status === 'Assessing'}
					<p class="pending working">{assessors} of 3 assessors have answered.</p>
				{:else}
					<p class="small muted">{claim.review ? 'Verified by an adjuster' : claim.ruling ? `Proposed by ${rulingNo(claim.ruling)}` : 'Automated assessment, not verified yet'}</p>
					<p><Severity value={claim.severity} /></p>
					{#if claim.review?.Note || !claim.ruling}<p>{claim.review?.Note || claim.decision?.SeverityReason}</p>{/if}
					{#if disputed && !claim.review}
						<p class="disputed">
							Two proposals disagree: the automated assessment says {claim.decision?.Severity} damage, {rulingNo(claim.check!.Ruling!)} says {claim.check!.Severity} damage.
							The adjuster decides which one is right.
						</p>
					{/if}
					<p class="muted">{routing(claim, settings)}</p>
				{/if}
			</div>
		{/key}
	</div>

	<section class="statement">
		<h2>What the customer told us</h2>
		<blockquote>{claim.statement}</blockquote>
		<p class="muted">No model reads this statement: the assessment comes from the photo alone.</p>
	</section>

	<section>
		<h2>How the claim was assessed</h2>
		<ol class="steps">
			<li>
				<h3>Three assessors looked at the photo</h3>
				<div class="assessors">
					{#each Object.entries(ASSESSORS) as [key, name]}
						{@const assessment = claim.assessments[key]}
						{#key assessment?.At}
							<div class:waiting={!assessment} in:arrive>
								<h4>{name}</h4>
								{#if assessment}
									<p><Severity value={assessment.Severity} /></p>
									<p class="small">{assessment.SeverityReason}</p>
									<p class="small muted">{assessment.Parts.map((p) => p.Part).join(', ') || 'No damaged part named'}</p>
									<p class="small muted">Answered {after(claim.reported, assessment.At)} after the claim arrived.</p>
								{:else}
									<p class="working">Looking at the photo</p>
									<p class="small muted">The GenAI task assessor-{key} in RavenDB is waiting for its model.</p>
								{/if}
							</div>
						{/key}
					{/each}
				</div>
			</li>
			<li>
				<h3>The automated assessment</h3>
				<p class="small muted">A judge model weighs the three answers against the photo, part by part.</p>
				{#key claim.decision?.At}
					<div in:arrive>
						{#if claim.decision}
							<table class="votes">
								<thead><tr><th>Part</th><th>Named by</th><th>Kept</th><th>Why</th></tr></thead>
								<tbody>
									{#each claim.decision.Parts as p}
										<tr class:dropped={!p.Keep}>
											<td>{p.Part}</td>
											<td>{p.Votes} of {assessors}</td>
											<td>{p.Keep ? 'Yes' : 'No'}</td>
											<td class="small">{p.Reason}</td>
										</tr>
									{/each}
								</tbody>
							</table>
							<p class="small muted">Answered {after(claim.reported, claim.decision.At)} after the claim arrived.</p>
						{:else if assessors < 3}
							<p class="muted">Waits for all three assessments: {assessors} of 3 are in.</p>
						{:else}
							<p class="working">Weighing the three assessments against the photo</p>
							<p class="small muted">The GenAI task judge in RavenDB is waiting for its model.</p>
						{/if}
					</div>
				{/key}
			</li>
			<li>
				<h3>Earlier adjuster rulings were checked</h3>
				{#key claim.check?.At}
					<div in:arrive>
						{#if !claim.check && assessors < 3}
							<p class="muted">Waits for all three assessments.</p>
						{:else if !claim.check}
							<p class="working">Searching the adjuster rulings for the closest one</p>
							<p class="small muted">The GenAI tasks ruling-search and ruling-check in RavenDB find the closest ruling and check it against the photo.</p>
						{:else if !claim.check.Ruling}
							<p>No adjuster ruling exists yet.</p>
						{:else}
							<p>
								<strong>{rulingNo(claim.check.Ruling)} {claim.check.Applies ? 'applies' : 'does not apply'}.</strong>
								The adjuster ruled {claim.check.Severity} damage when every statement is true in the photo.
							</p>
							{#if claim.check.Complete === false}
								<p class="small">The statements below do not repeat the whole condition, so the condition was not checked whole and the ruling does not apply.</p>
							{/if}
							<table class="statements">
								<thead><tr><th>Statement</th><th>True</th><th>In the photo</th></tr></thead>
								<tbody>
									{#each claim.check.Statements as st}
										<tr>
											<td>{st.Statement}</td>
											<td class:holds={st.Holds}>{st.Holds ? 'Yes' : 'No'}</td>
											<td class="small">{st.Seen}</td>
										</tr>
									{/each}
								</tbody>
							</table>
							<p class="small muted">Answered {after(claim.reported, claim.check.At)} after the claim arrived.</p>
						{/if}
					</div>
				{/key}
			</li>
			<li>
				<h3>The claim was routed</h3>
				{#key claim.status}<p in:arrive>{routing(claim, settings)}</p>{/key}
			</li>
			<li>
				<h3>An adjuster verified it</h3>
				{#key claim.review?.At}
					<div in:arrive>
						{#if claim.review && claim.decision}
							{@const by = proposedBy(claim.review.Severity)}
							{@const removed = kept.filter((p) => !claim.review!.Parts.includes(p))}
							{@const added = claim.review.Parts.filter((p) => !kept.includes(p))}
							<p>
								Dispatched {after(claim.reported, claim.review.At)} after the claim arrived, as {claim.review.Severity} damage{#if by}, as {by} proposed{/if}.
								{#if !by}The adjuster revised the automated assessment of {claim.decision.Severity} damage.{/if}
							</p>
							{#if removed.length}<p class="small">The adjuster took out {removed.join(', ')}.</p>{/if}
							{#if added.length}<p class="small">The adjuster added {added.join(', ')}.</p>{/if}
						{:else if claim.status === 'Assessing'}
							<p class="muted">Waits for the automated assessment.</p>
						{:else}
							<p class="muted">Waits for an adjuster to verify the assessment and dispatch the claim.</p>
						{/if}
					</div>
				{/key}
			</li>
		</ol>
	</section>

	{#if claim.decision}
		<section class="decide">
			<h2>{claim.review ? 'Revise the dispatched claim' : 'Verify and dispatch'}</h2>
			<form onsubmit={dispatch}>
				<p class="muted">The assessment is a proposal. Correct anything the photo does not support, then dispatch the claim.</p>
				<fieldset>
					<legend>Severity</legend>
					<div class="levels">
						{#each LEVELS as level}
							<label class="level {level}">
									<input type="radio" bind:group={severity} value={level} />
									<span>{SEVERITY_TEXT[level]}{#if proposedBy(level)}<span class="by">, proposed by {proposedBy(level)}</span>{/if}</span>
								</label>
						{/each}
					</div>
				</fieldset>
				<fieldset>
					<legend>Damaged parts</legend>
					<div class="parts">
						<div class="diagram"><CarDiagram marked={parts} label="Parts you marked as damaged" /></div>
						<div class="checks">
							{#each PARTS as p}
								<label class="check"><input type="checkbox" bind:group={parts} value={p} />{p}</label>
							{/each}
						</div>
					</div>
				</fieldset>
				<div>
					<label for="note">Note for the file</label>
					<textarea id="note" rows="2" bind:value={note}></textarea>
				</div>
				<label class="check ruling"><input type="checkbox" bind:checked={makeRuling} />Apply this outcome to similar claims</label>
				{#if makeRuling}
					<div>
						<label for="condition">When does it apply?</label>
						<textarea id="condition" rows="3" required bind:value={condition} placeholder="All the damage is at the front of the car, ahead of the windshield. The doors, the windshield and the cabin are undamaged."></textarea>
						<p class="small muted">Say where the damage is and what is intact, as you would see it in a photo. Each new claim is checked against the closest ruling, and when it applies, the claim gets your outcome: {SEVERITY_TEXT[severity].toLowerCase()}.</p>
					</div>
				{/if}
				{#if error}<p class="error" role="alert">{error}</p>{/if}
				{#if saved}<p class="saved" role="status">{saved}</p>{/if}
				<p><button disabled={saving}>{makeRuling ? 'Dispatch and save ruling' : 'Dispatch claim'}</button></p>
			</form>
		</section>
	{/if}
{/if}

<style>
	.back {
		margin-bottom: 1rem;
	}

	header {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: flex-end;
		gap: 1rem;
		margin-bottom: 1.5rem;
	}

	h1 {
		font-size: 3rem;
	}

	.status {
		font-weight: 700;
		font-size: 1.1rem;
		padding: 0.4rem 0.9rem;
		border: 2px solid currentColor;
		border-radius: 3px;
	}

	.status.CloserLook {
		color: var(--wait);
	}
	.status.FastTracked {
		color: var(--go);
	}
	.status.Assessing,
	.status.Dispatched {
		color: var(--ink-2);
	}

	.sheet {
		display: grid;
		grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr);
		gap: 2rem;
		padding: 1.5rem;
		background: var(--sheet);
		border: 1px solid var(--rule);
	}

	figure img {
		width: 100%;
		max-height: 30rem;
		object-fit: contain;
		background: var(--paper);
	}

	figcaption {
		font-size: 0.8rem;
		margin-top: 0.3rem;
	}

	.verdict {
		display: flex;
		flex-direction: column;
		gap: 0.8rem;
	}

	.pending {
		color: var(--ink-2);
		font-weight: 600;
	}

	section {
		margin-top: 2.5rem;
	}

	section h2 {
		margin-bottom: 0.75rem;
	}

	blockquote {
		max-width: 46rem;
		padding-left: 1rem;
		border-left: 4px solid var(--rule-strong);
		font-size: 1.1rem;
		margin-bottom: 0.4rem;
	}

	.steps {
		list-style: none;
		counter-reset: step;
	}

	.steps > li {
		counter-increment: step;
		position: relative;
		padding: 0 0 1.5rem 3rem;
		border-left: 2px solid var(--rule);
		margin-left: 1rem;
	}

	.steps > li::before {
		content: counter(step);
		position: absolute;
		left: -1rem;
		top: -0.2rem;
		width: 2rem;
		height: 2rem;
		border-radius: 50%;
		background: var(--ink);
		color: #fff;
		display: grid;
		place-items: center;
		font-weight: 800;
	}

	.steps h3 {
		margin-bottom: 0.6rem;
	}

	.assessors {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
		gap: 1rem;
	}

	.assessors > div {
		padding: 0.9rem;
		background: var(--sheet);
		border-top: 3px solid var(--ink);
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}

	.assessors > .waiting {
		border-top-color: var(--marker);
	}

	h4 {
		font-size: 1rem;
	}

	.small {
		font-size: 0.875rem;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		background: var(--sheet);
	}

	th,
	td {
		text-align: left;
		padding: 0.45rem 0.7rem;
		border-bottom: 1px solid var(--rule);
		vertical-align: top;
	}

	th {
		font-size: 0.85rem;
		color: var(--ink-2);
		font-weight: 600;
	}

	.votes :is(th, td):nth-child(-n + 3) {
		white-space: nowrap;
	}

	.statements td:first-child {
		width: 32%;
	}

	.statements :is(th, td):nth-child(2) {
		white-space: nowrap;
	}

	.statements td:nth-child(2) {
		font-weight: 700;
		color: var(--wait);
	}

	.statements td.holds {
		color: var(--go);
	}

	tr.dropped td:first-child {
		text-decoration: line-through;
		color: var(--ink-2);
	}

	.decide form {
		display: flex;
		flex-direction: column;
		gap: 1.2rem;
		max-width: 52rem;
		padding: 1.5rem;
		background: var(--sheet);
		border: 1px solid var(--rule);
		border-top: 6px solid var(--marker);
	}

	fieldset {
		border: 0;
	}

	legend {
		font-weight: 600;
		margin-bottom: 0.4rem;
	}

	.levels {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.level {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		padding: 0.45rem 0.9rem;
		border: 2px solid var(--rule);
		border-radius: 3px;
		cursor: pointer;
		margin: 0;
	}

	.level:has(input:checked).minor {
		background: var(--minor);
		border-color: var(--ink);
	}
	.level:has(input:checked).moderate {
		background: var(--moderate);
		border-color: var(--ink);
	}
	.level:has(input:checked).severe {
		background: var(--severe);
		border-color: var(--ink);
		color: #fff;
	}

	input[type='radio'],
	input[type='checkbox'] {
		width: auto;
		accent-color: var(--ink);
	}

	.parts {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: 1.5rem;
		align-items: start;
	}

	.checks {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 0.2rem 1rem;
	}

	.check {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		font-weight: 400;
		margin: 0;
	}

	.ruling {
		font-weight: 600;
	}

	.by {
		font-weight: 400;
	}

	.disputed {
		padding: 0.6rem 0.8rem;
		border-left: 4px solid var(--wait);
		background: var(--paper);
		font-weight: 600;
	}

	.saved {
		color: var(--go);
		font-weight: 600;
	}

	@media (max-width: 760px) {
		.sheet,
		.parts {
			grid-template-columns: 1fr;
		}
		h1 {
			font-size: 2.25rem;
		}
	}
</style>
