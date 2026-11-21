<script lang="ts">
	import { onMount } from 'svelte';
	import { asset } from '$app/paths';
	import { startTraining, type FlightStatus } from '#lib/flight/training.ts';

	let canvas: HTMLCanvasElement;
	let status = $state<FlightStatus>();
	let error = $state('');
	let stop: (() => void) | undefined;

	function launch() {
		stop?.();
		status = undefined;
		error = '';
		try {
			stop = startTraining(canvas, (kind) => asset(`models/${kind}.glb`), (value) => {
				status = value;
			}, () => {
				error = '기체 모델을 불러오지 못했습니다.';
			});
		} catch {
			error = '3D 화면을 시작하지 못했습니다. 브라우저에서 WebGL 2 지원을 확인해 주세요.';
		}
	}

	onMount(() => {
		launch();
		return () => stop?.();
	});
</script>

<svelte:head>
	<title>Sky Blitz · 비행 훈련</title>
	<meta name="description" content="키보드, 마우스 또는 게임패드로 조종하는 Sky Blitz 비행 훈련" />
</svelte:head>

<main>
	<canvas bind:this={canvas} tabindex="0" aria-label="Sky Blitz 3D 비행 훈련 화면"></canvas>
	<header>
		<div>
			<p class="eyebrow">비행 훈련</p>
			<h1>SKY BLITZ</h1>
		</div>
		{#if status && !error}
			<dl>
				<div><dt>속도</dt><dd>{status.speed} <small>m/s</small></dd></div>
				<div><dt>고도</dt><dd>{status.altitude} <small>m</small></dd></div>
				<div><dt>남은 표적</dt><dd data-testid="targets">{status.remaining}</dd></div>
			</dl>
		{/if}
	</header>

	{#if status && !error}
		<div class="reticle" aria-hidden="true"><span></span></div>
	{/if}

	{#if error || status?.state !== 'flying'}
		<div class="notice" role="status">
			{#if error}
				{error}
			{:else if !status}
				훈련 장비 준비 중
			{:else if status.state === 'ready'}
				조종하거나 발사하면 훈련을 시작합니다
			{:else if status.state === 'crashed'}
				기체 추락 · R 또는 START로 재시작
			{:else}
				표적 전부 격파 · R 또는 START로 재시작
			{/if}
		</div>
	{/if}

	<footer>
		<div>
			<p><strong>키보드·마우스</strong> 마우스 또는 WASD 방향 · Q/E 롤 · Shift/Ctrl 속도 · 클릭/Space 발사 · R 재시작</p>
			<p><strong>{status?.gamepad ? '게임패드 연결됨' : '게임패드'}</strong> 왼쪽 스틱 방향 · 오른쪽 스틱 좌우 롤 · LB/RB 속도 · RT 발사 · START 재시작</p>
		</div>
	</footer>
</main>

<style>
	:global(body) { margin: 0; background: #12282f; font-family: system-ui, sans-serif; }
	main { position: relative; height: 100dvh; overflow: hidden; color: #f2f5f0; }
	canvas { display: block; width: 100%; height: 100%; outline: none; }
	header, footer { position: absolute; inset-inline: 0; padding: 1.4rem clamp(1rem, 3vw, 3rem); pointer-events: none; }
	header { top: 0; display: flex; justify-content: space-between; gap: 1rem; align-items: start; background: linear-gradient(#10232cc9, transparent); }
	footer { bottom: 0; background: linear-gradient(transparent, #10232ce8); }
	h1 { font-size: clamp(1.65rem, 4vw, 3rem); line-height: 1; margin: 0.25rem 0 0; font-weight: 850; letter-spacing: -0.06em; }
	p { margin: 0.35rem 0; }
	.eyebrow, dt { font-size: 0.75rem; font-weight: 700; color: #ffdc9d; }
	dl { display: flex; gap: clamp(0.75rem, 3vw, 2.4rem); margin: 0; }
	dd { margin: 0.2rem 0 0; font-weight: 750; font-variant-numeric: tabular-nums; }
	small { font-size: 0.65rem; }
	footer p { font-size: 0.78rem; line-height: 1.5; }
	footer strong { color: #ffdc9d; margin-right: 0.45rem; }
	.notice { position: absolute; top: 38%; left: 50%; transform: translate(-50%, -50%); width: max-content; max-width: 80%; padding: 0.7rem 1rem; text-align: center; background: #112b35e8; border: 1px solid #f5dbac70; pointer-events: none; }
	.reticle { position: absolute; top: 50%; left: 50%; width: 26px; height: 26px; transform: translate(-50%, -50%); border: 1px solid #fff4d88c; border-radius: 50%; box-shadow: 0 0 3px #193b41; display: grid; place-items: center; pointer-events: none; }
	.reticle span { width: 3px; height: 3px; border-radius: 50%; background: #ffdfa0; }
</style>
