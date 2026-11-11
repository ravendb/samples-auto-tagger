<script lang="ts">
	import { SEVERITY_TEXT } from '$lib/format';
	import type { Severity } from '$lib/types';

	let { value }: { value: Severity | null } = $props();
</script>

{#if value}
	<span class="severity {value}">{SEVERITY_TEXT[value]}</span>
{:else}
	<span class="severity none">Not rated</span>
{/if}

<style>
	.severity {
		display: inline-block;
		padding: 0.05rem 0.55rem;
		border-radius: 2px;
		font-weight: 600;
		font-size: 0.875rem;
		white-space: nowrap;
	}
	.minor {
		background: var(--minor);
	}
	.moderate {
		background: var(--moderate);
	}
	.severe {
		background: var(--severe);
		color: #fff;
	}
	.none {
		border: 1px dashed var(--ink-2);
		color: var(--ink-2);
	}
</style>
