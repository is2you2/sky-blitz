<script lang="ts">
	import { onMount } from 'svelte';
	import { bindFlightInput } from '../flight/input';
	import { joinSkyRoom, neutral } from './session';
	import Invite from './Invite.svelte';

	let { role }: { role: 'pc' | 'controller' } = $props();
	let soundOn = $state(false);
	let video = $state<HTMLVideoElement>();
	let message = $state('Ember 연결 중');
	let connected = $state(false);
	let pairing = $state('');
	let session: ReturnType<typeof joinSkyRoom> | undefined;
	let left = $state({ x: 0, y: 0 });
	let roll = $state(0);
	const active = new Map<string, number>();
	let buttons = $state(new Set<string>());
	const actions = [
		['accelerate', '가속'], ['brake', '감속'],
		['missile', '미사일'], ['torpedo', '어뢰'], ['flare', '플레어']
	];

	function reset() {
		left = { x: 0, y: 0 };
		roll = 0;
		active.clear();
		buttons = new Set();
	}

	function stick(event: PointerEvent, side: 'left' | 'right') {
		const element = event.currentTarget as HTMLElement;
		if (event.type === 'pointerdown') {
			if (active.has(side)) return;
			active.set(side, event.pointerId);
			element.setPointerCapture(event.pointerId);
		}
		if (active.get(side) !== event.pointerId) return;
		const { left: x, top: y, width, height } = element.getBoundingClientRect();
		const axis = (value: number) => Math.abs(value) < .15 ? 0 : Math.max(-1, Math.min(1, value));
		const released = event.type !== 'pointerdown' && event.type !== 'pointermove';
		if (released) active.delete(side);
		const dx = released ? 0 : axis(2 * (event.clientX - x) / width - 1);
		const dy = released ? 0 : axis(2 * (event.clientY - y) / height - 1);
		if (side === 'left') left = { x: dx, y: dy };
		else roll = dx;
	}

	function button(event: PointerEvent, action: string) {
		if (event.type === 'pointerdown') {
			if (active.has(action)) return;
			active.set(action, event.pointerId);
			(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
			buttons = new Set([...buttons, action]);
		} else if (active.get(action) === event.pointerId) {
			active.delete(action);
			buttons = new Set([...buttons].filter((id) => id !== action));
		}
	}

	onMount(() => {
		const url = new URL(location.href);
		const input = role === 'pc' ? bindFlightInput(() => {}) : undefined;
		const read = () => input?.read() ?? {
			...neutral, pitch: -left.y, yaw: -left.x, roll: -roll,
			throttle: Number(buttons.has('accelerate')) - Number(buttons.has('brake')),
			missile: buttons.has('missile'), torpedo: buttons.has('torpedo'), flare: buttons.has('flare')
		};
		try {
			session = joinSkyRoom({
				role, server: url.searchParams.get('server') ?? '', room: url.searchParams.get('room') ?? '',
				signalPath: url.searchParams.get('signal') ?? '/remote-play', code: url.hash.slice(1), read,
				status: (text, ready = false) => { message = text; connected = ready; if (!ready) reset(); },
				stream: (stream) => { if (video) { video.srcObject = stream; void video.play().catch(() => {}); } },
				pair: (link) => { pairing = link; }
			});
		} catch (error) { message = error instanceof Error ? error.message : String(error); }
		const updateViewport = () => {
			if (!video) return;
			const { width, height } = video.getBoundingClientRect();
			if (width >= 1 && height >= 1) session?.setViewport({ width, height, pixelRatio: window.devicePixelRatio });
		};
		const observer = video ? new ResizeObserver(updateViewport) : undefined;
		if (video) observer?.observe(video);
		updateViewport();
		window.addEventListener('resize', updateViewport);
		window.addEventListener('blur', reset);
		document.addEventListener('visibilitychange', reset);
		return () => {
			observer?.disconnect();
			window.removeEventListener('resize', updateViewport);
			window.removeEventListener('blur', reset);
			document.removeEventListener('visibilitychange', reset);
			session?.close();
			input?.dispose();
			if (video) video.srcObject = null;
		};
	});
</script>

<main class:viewer={role === 'pc'}>
	<header>
		<strong>{role === 'pc' ? 'Sky Blitz · 원격 플레이' : 'Sky Blitz · PC용 컨트롤러'}</strong>
		<span role="status">{message}</span>
		{#if role === 'pc' && connected}
			<button class="pixel-button" onclick={() => { soundOn = !soundOn; void video?.play().catch(() => {}); }}>{soundOn ? '소리 끄기' : '소리 켜기'}</button>
			<button class="pixel-button" onclick={() => session?.requestPair()}>모바일을 컨트롤러로 연결</button>
		{/if}
	</header>
	{#if role === 'pc'}
		<!-- svelte-ignore a11y_media_has_caption -->
		<video bind:this={video} autoplay muted={!soundOn} playsinline tabindex="0" aria-label="원격 비행 화면"></video>
		{#if pairing}<aside class="pixel-panel"><Invite title="PC용 모바일 컨트롤러 · 2분" url={pairing} /><button class="pixel-button" onclick={() => pairing = ''}>닫기</button></aside>{/if}
	{:else if connected}
		<div class="pad">
			<div class="stick" role="group" aria-label="방향 스틱"
				onpointerdown={(e) => stick(e, 'left')} onpointermove={(e) => stick(e, 'left')}
				onpointerup={(e) => stick(e, 'left')} onpointercancel={(e) => stick(e, 'left')}
				onlostpointercapture={(e) => stick(e, 'left')}>방향</div>
			<div class="stick" role="group" aria-label="급선회 스틱"
				onpointerdown={(e) => stick(e, 'right')} onpointermove={(e) => stick(e, 'right')}
				onpointerup={(e) => stick(e, 'right')} onpointercancel={(e) => stick(e, 'right')}
				onlostpointercapture={(e) => stick(e, 'right')}>급선회</div>
			<div class="actions">
				{#each actions as [id, label] (id)}
					<button class="pixel-button" class:pressed={buttons.has(id)} onpointerdown={(e) => button(e, id)}
						onpointerup={(e) => button(e, id)} onpointercancel={(e) => button(e, id)}
						onlostpointercapture={(e) => button(e, id)}>{label}</button>
				{/each}
			</div>
		</div>
	{/if}
	{#if !connected}<a class="pixel-link" href={role === 'pc' ? '' : location.pathname}> {role === 'pc' ? '다시 연결' : '나가기'} </a>{/if}
</main>

<style>
	main { min-height: 100dvh; background: var(--ui-ink); color: var(--ui-text); }
	header { display: flex; flex-wrap: wrap; align-items: center; gap: .55rem .85rem; padding: .7rem .9rem; background: var(--ui-panel); border-bottom: 2px solid var(--ui-line); }
	header strong { color: var(--ui-gold); }
	header span { color: var(--ui-teal); font-size: .82rem; }
	button { touch-action: none; }
	.viewer { display: flex; flex-direction: column; height: 100dvh; }
	video { display: block; flex: 1 1 0; min-height: 0; width: 100%; background: var(--ui-ink); object-fit: contain; image-rendering: pixelated; }
	aside { position: absolute; top: 4rem; right: .75rem; max-width: calc(100vw - 1.5rem); padding: .8rem; }
	aside button { margin-top: .55rem; }
	.pad { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem; max-width: 40rem; margin: auto; padding: 1rem; user-select: none; }
	.stick {
		display: grid;
		place-items: center;
		width: min(100%, 25vh, 10rem);
		aspect-ratio: 1;
		justify-self: center;
		border: 2px solid var(--ui-line);
		border-top-color: var(--ui-teal);
		background: radial-gradient(closest-side, var(--ui-raised) 58%, transparent 59%), var(--ui-panel);
		box-shadow: inset 0 0 0 4px var(--ui-ink), 3px 4px var(--ui-ink);
		color: var(--ui-gold);
		touch-action: none;
	}
	.actions { grid-column: 1 / -1; display: flex; flex-wrap: wrap; justify-content: center; gap: .55rem; }
	.actions button { min-height: 48px; }
	main > a { margin: .85rem; }
</style>
