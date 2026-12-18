<script lang="ts">
	import QRCode from 'qrcode-svg';

	let { title, url }: { title: string; url: string } = $props();
	const qr = $derived(new QRCode({ content: url, padding: 3, width: 180, height: 180, ecl: 'M' }).svg());
</script>

<div class="invite">
	<strong>{title}</strong>
	<img src={'data:image/svg+xml,' + encodeURIComponent(qr)} alt={title + ' QR 코드'} width="180" height="180" />
	<a class="pixel-link" href={url} target="_blank" rel="noopener noreferrer">초대 링크 열기</a>
</div>

<style>
	.invite { display: grid; justify-items: start; gap: .55rem; padding: .7rem; border: 2px solid var(--ui-line); background: var(--ui-ink); }
	img { display: block; max-width: 100%; height: auto; }
	strong { color: var(--ui-gold); }
</style>
