<script lang="ts">


	let { title, url, generateQr }: { title: string; url: string; generateQr?: (content: string) => Promise<string> } = $props();
	let qr = $state('');
	$effect(() => {
		const content=url, generate=generateQr;
		let active=true; qr='';
		if(generate) void generate(content).then(svg=>{if(active)qr='data:image/svg+xml,'+encodeURIComponent(svg);},()=>{});
		return()=>{active=false;};
	});
	let result = $state<{ url: string; copied: boolean }>();

	async function copyLink(event: MouseEvent) {
		const button = event.currentTarget as HTMLButtonElement;
		const link = url;
		let copied = false;
		try {
			await navigator.clipboard.writeText(link);
			copied = true;
		} catch {
			// LAN pages and embedded modules can lack Clipboard API access.
			if (!button.isConnected || url !== link) return;
			const field = document.createElement('textarea');
			field.value = link;
			field.readOnly = true;
			field.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
			document.body.append(field);
			try {
				field.select();
				copied = document.execCommand('copy');
			} catch {
				copied = false;
			} finally {
				field.remove();
				button.focus({ preventScroll: true });
			}
		}
		if (url === link) result = { url: link, copied };
	}
</script>

<div class="invite">
	<strong>{title}</strong>
	<button type="button" class="qr-copy" aria-label={title + ' 초대 링크 복사'} onclick={copyLink}>
		{#if qr}<img src={qr} alt="" width="180" height="180" />{/if}
		<span>링크 복사</span>
	</button>
	{#if result?.url === url}
		<small role="status">{result.copied ? '초대 링크를 복사했습니다.' : '복사할 수 없습니다. 아래 링크에서 주소를 복사해 주세요.'}</small>
	{/if}
	<a class="pixel-link" href={url} target="_blank" rel="noopener noreferrer">초대 링크 열기</a>
</div>

<style>
	.invite { display: grid; justify-items: start; gap: .55rem; padding: .7rem; border: 2px solid var(--ui-line); background: var(--ui-ink); }
	.qr-copy { display: grid; justify-items: center; max-width: 100%; padding: 0; border: 2px solid var(--ui-line); background: var(--ui-panel); color: var(--ui-teal); font: inherit; cursor: pointer; }
	.qr-copy:hover { border-color: var(--ui-teal); }
	.qr-copy:focus-visible { outline: 2px dashed var(--ui-gold); outline-offset: 3px; }
	.qr-copy span { padding: 4px 8px; font-size: .75rem; }
	img { display: block; max-width: 100%; height: auto; }
	strong { color: var(--ui-gold); }
</style>
