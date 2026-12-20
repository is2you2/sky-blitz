<script lang="ts">
	import '#lib/flight/interface.css';
	import { asset } from '$app/paths';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" type="image/x-icon" sizes="16x16 32x32 48x48" href={asset('favicon.ico')} />
	<link rel="icon" type="image/png" sizes="16x16" href={asset('favicon-16.png')} />
	<link rel="icon" type="image/png" sizes="32x32" href={asset('favicon-32.png')} />
	<link rel="apple-touch-icon" sizes="180x180" href={asset('apple-touch-icon.png')} />
</svelte:head>

{@render children()}
