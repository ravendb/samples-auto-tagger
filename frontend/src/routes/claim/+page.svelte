<script lang="ts">
	// The customer's form. The browser scales the photo down, then sends it with the text fields as one multipart request.
	import { goto } from '$app/navigation';
	import { send } from '$lib/api';
	import { slug } from '$lib/format';
	import { prepare } from '$lib/resize';

	let photo = $state<File | null>(null);
	let preview = $state('');
	let sending = $state(false);
	let error = $state('');

	// Previews the photo as it will be sent.
	async function choose(e: Event) {
		const file = (e.currentTarget as HTMLInputElement).files?.[0];
		if (!file) return;
		photo = await prepare(file);
		if (preview) URL.revokeObjectURL(preview);
		preview = URL.createObjectURL(photo);
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (!photo) {
			error = 'Add a photo of the damage.';
			return;
		}
		const form = new FormData(e.currentTarget as HTMLFormElement);
		form.set('photo', photo);
		sending = true;
		error = '';
		try {
			const { id } = await send<{ id: string }>('POST', '/api/claims', form);
			await goto(`/claim/${slug(id)}`);
		} catch (err) {
			error = (err as Error).message;
			sending = false;
		}
	}
</script>

<div class="intake">
	<h1>Report damage to your car</h1>
	<p class="lead">Send one clear photo of the damage. AI assesses it within a minute, and an adjuster verifies the assessment and dispatches most claims within minutes.</p>

	<form onsubmit={submit}>
		<div class="photo">
			<label for="photo">Photo of the damage</label>
			<label class="drop" class:filled={preview}>
				{#if preview}
					<img src={preview} alt="Your damage, ready to send" />
					<span>Choose another photo</span>
				{:else}
					<span>Take or choose a photo</span>
				{/if}
				<input id="photo" type="file" accept="image/jpeg,image/png" capture="environment" onchange={choose} />
			</label>
		</div>
		<div>
			<label for="holder">Your name</label>
			<input id="holder" name="holder" required autocomplete="name" />
		</div>
		<div class="pair">
			<div>
				<label for="policy">Policy number</label>
				<input id="policy" name="policy" required placeholder="NW-000000" />
			</div>
			<div>
				<label for="vehicle">Vehicle</label>
				<input id="vehicle" name="vehicle" required placeholder="2019 Ford Focus" />
			</div>
		</div>
		<div>
			<label for="statement">What happened?</label>
			<textarea id="statement" name="statement" rows="4" required></textarea>
		</div>
		{#if error}<p class="error" role="alert">{error}</p>{/if}
		<button disabled={sending}>{sending ? 'Sending claim' : 'Send claim'}</button>
	</form>
</div>

<style>
	.intake {
		max-width: 34rem;
		margin: 0 auto;
	}

	h1 {
		font-size: 2.6rem;
		margin-bottom: 0.6rem;
	}

	.lead {
		font-size: 1.1rem;
		margin-bottom: 1.5rem;
	}

	form {
		display: flex;
		flex-direction: column;
		gap: 1.1rem;
		padding: 1.5rem;
		background: var(--sheet);
		border: 1px solid var(--rule);
		border-top: 6px solid var(--marker);
	}

	.pair {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 1rem;
	}

	.drop {
		position: relative;
		display: grid;
		place-items: center;
		gap: 0.5rem;
		min-height: 11rem;
		border: 2px dashed var(--rule-strong);
		border-radius: 3px;
		background: var(--paper);
		cursor: pointer;
		font-weight: 600;
		color: var(--link);
		text-decoration: underline;
		margin: 0;
	}

	.drop.filled {
		padding: 0.6rem;
	}

	.drop img {
		max-width: 100%;
		max-height: 16rem;
	}

	.drop input {
		position: absolute;
		inset: 0;
		opacity: 0;
		cursor: pointer;
	}

	.drop:focus-within {
		outline: 3px solid var(--link);
		outline-offset: 2px;
	}

	button {
		align-self: flex-start;
		font-size: 1.05rem;
		padding: 0.7rem 1.5rem;
	}

	@media (max-width: 520px) {
		.pair {
			grid-template-columns: 1fr;
		}
	}
</style>
