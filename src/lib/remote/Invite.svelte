<script lang="ts">
	import QRCode from 'qrcode-svg';

	let { title, url }: { title: string; url: string } = $props();
	const qr = $derived(new QRCode({ content: url, padding: 3, width: 180, height: 180, ecl: 'M' }).svg());
</script>

<div class="invite">
	<strong>{title}</strong>
	<img src={'data:image/svg+xml,' + encodeURIComponent(qr)} alt={title + ' QR 코드'} width="180" height="180" />
	<a href={url} target="_blank" rel="noopener noreferrer">초대 링크 열기</a>
</div>

<style>
	.invite { display: grid; justify-items: start; gap: .45rem; }
	img { display: block; max-width: 100%; height: auto; }
	a { color: #a7faed; }
</style>
