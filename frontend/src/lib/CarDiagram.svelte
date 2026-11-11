<script lang="ts">
	// The top view from a claim form, front to the left. Each part name of the assessors' vocabulary owns its shapes.
	// A marked part is damaged; a dashed part was proposed and then dropped.
	// A part with several shapes lights all of them: the vocabulary does not name a side.
	let { marked = [], dropped = [], label }: { marked?: string[]; dropped?: string[]; label: string } = $props();

	type Shape = { rect: [number, number, number, number, number?] } | { points: string };

	const SHAPES: Record<string, Shape[]> = {
		'front bumper': [{ rect: [16, 50, 14, 100, 6] }],
		headlight: [{ rect: [32, 40, 16, 24, 4] }, { rect: [32, 136, 16, 24, 4] }],
		grille: [{ rect: [32, 72, 12, 56, 3] }],
		hood: [{ rect: [52, 48, 76, 104, 10] }],
		fender: [{ rect: [52, 30, 76, 14, 3] }, { rect: [52, 156, 76, 14, 3] }, { rect: [300, 30, 72, 14, 3] }, { rect: [300, 156, 72, 14, 3] }],
		windshield: [{ points: '132,50 160,58 160,142 132,150' }],
		roof: [{ rect: [164, 60, 104, 80, 8] }],
		'rear window': [{ points: '272,58 296,52 296,148 272,142' }],
		trunk: [{ rect: [300, 48, 72, 104, 10] }],
		taillight: [{ rect: [374, 40, 14, 24, 4] }, { rect: [374, 136, 14, 24, 4] }],
		'rear bumper': [{ rect: [390, 50, 14, 100, 6] }],
		door: [{ rect: [132, 30, 82, 14, 3] }, { rect: [216, 30, 82, 14, 3] }, { rect: [132, 156, 82, 14, 3] }, { rect: [216, 156, 82, 14, 3] }],
		'side window': [{ rect: [164, 46, 104, 9, 2] }, { rect: [164, 145, 104, 9, 2] }],
		'side mirror': [{ points: '138,30 150,30 146,18 136,20' }, { points: '138,170 150,170 146,182 136,180' }],
		wheel: [{ rect: [64, 18, 46, 10, 4] }, { rect: [64, 172, 46, 10, 4] }, { rect: [312, 18, 46, 10, 4] }, { rect: [312, 172, 46, 10, 4] }]
	};

	const state = (part: string) => (marked.includes(part) ? 'marked' : dropped.includes(part) ? 'dropped' : 'clean');
</script>

<svg viewBox="0 0 420 200" role="img" aria-label={label}>
	<rect class="body" x="28" y="28" width="364" height="144" rx="34" />
	{#each Object.entries(SHAPES) as [part, shapes]}
		<g class={state(part)}>
			<title>{part}{state(part) === 'marked' ? ', damaged' : state(part) === 'dropped' ? ', proposed and dropped' : ''}</title>
			{#each shapes as s}
				{#if 'rect' in s}
					<rect x={s.rect[0]} y={s.rect[1]} width={s.rect[2]} height={s.rect[3]} rx={s.rect[4] ?? 0} />
				{:else}
					<polygon points={s.points} />
				{/if}
			{/each}
		</g>
	{/each}
</svg>

<style>
	svg {
		display: block;
		width: 100%;
		height: auto;
	}
	.body {
		fill: var(--sheet);
		stroke: var(--ink);
		stroke-width: 2;
	}
	g {
		stroke: var(--rule-strong);
		stroke-width: 1.2;
		fill: var(--sheet);
	}
	.marked {
		fill: var(--marker);
		stroke: var(--ink);
		stroke-width: 1.6;
	}
	.dropped {
		stroke: var(--ink-2);
		stroke-dasharray: 3 3;
	}
</style>
