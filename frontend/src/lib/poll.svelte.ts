import { invalidateAll } from '$app/navigation';

// Re-reads the page data every two seconds while the condition holds.
export function refreshWhile(waiting: () => boolean) {
	$effect(() => {
		if (!waiting()) return;
		const timer = setInterval(invalidateAll, 2000);
		return () => clearInterval(timer);
	});
}

// Highlights what a RavenDB task just wrote. As a local transition it plays when the data changes, not when the page opens.
export const arrive = (_: Element) => ({
	duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1800,
	css: (t: number) => `box-shadow: inset 0 0 0 100vmax color-mix(in srgb, var(--marker) ${Math.round(45 * (1 - t))}%, transparent)`
});
