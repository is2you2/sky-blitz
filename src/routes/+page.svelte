<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { asset } from '$app/paths';
	import { startTraining, type FlightStatus } from '#lib/flight/training.ts';

	import Guest from '#lib/remote/Guest.svelte';
	import Invite from '#lib/remote/Invite.svelte';
	import { openSkyRoom, prepareEmberModule } from '#lib/remote/session.ts';

	let canvas = $state<HTMLCanvasElement>();
	let mode = $state<'loading' | 'host' | 'pc' | 'controller'>('loading');
	let embedded = $state(false);
	let room = $state<Awaited<ReturnType<typeof openSkyRoom>>>();
	let opening = $state(false);
	let roomMessage = $state('');
	let pairing = $state('');
	let mounted = false;
	let emberSession: ReturnType<typeof prepareEmberModule> | undefined;
	let closing = $state(false);
	let emberBindings = $state(false);
	let status = $state<FlightStatus>();
	let error = $state('');
	let training: ReturnType<typeof startTraining> | undefined;

	function launch() {
		if (!canvas) return;
		training?.dispose();
		status = undefined;
		error = '';
		try {
			training = startTraining(canvas, (kind) => asset(`models/${kind}.glb`), asset('textures/sky.png'), (value) => {
				status = value;
			}, () => {
				error = '기체 모델을 불러오지 못했습니다.';
			});
		} catch {
			error = '3D 화면을 시작하지 못했습니다. 브라우저에서 WebGL 2 지원을 확인해 주세요.';
		}
	}

	function getEmberSession() {
		return emberSession ??= prepareEmberModule((event) => {
			if (!mounted) return;
			if (event.type === 'input-configuration' && event.config) {
				training?.configureInput(event.config);
				emberBindings = true;
			}
			if (event.type === 'input-settings') training?.suspendInput(event.open === true);
		}).catch((error) => { emberSession = undefined; throw error; });
	}

	async function startRoom() {
		if (!training || opening || closing) return;
		opening = true;
		roomMessage = '';
		try {
			const ember = await getEmberSession();
			if (!mounted) return;
			const opened = await openSkyRoom(ember, location.href, training.joinPilot, (message) => {
				room = undefined;
				pairing = '';
				roomMessage = message;
				training?.setLocalAssist();
			});
			if (!mounted) { await opened.close().catch(() => {}); return; }
			room = opened;
			training.setLocalAssist(opened.localControls);
		} catch (failure) {
			roomMessage = failure instanceof Error ? failure.message : String(failure);
		} finally { opening = false; }
	}

	async function closeRoom() {
		const current = room;
		room = undefined;
		pairing = '';
		training?.setLocalAssist();
		if (!current) return;
		closing = true;
		try { await current.close(); }
		catch (error) { if (mounted) roomMessage = String(error); }
		finally { closing = false; }
	}

	onMount(() => {
		mounted = true;
		const play = new URLSearchParams(location.search).get('play');
		mode = play === 'pc' || play === 'controller' ? play : 'host';
		embedded = window.parent !== window;
		if (mode === 'host') void tick().then(() => {
			if (!mounted) return;
			launch();
			if (embedded) void getEmberSession().catch((error) => { if (mounted) roomMessage = String(error); });
		});
		return () => {
			mounted = false;
			void closeRoom();
			void emberSession?.then((ember) => ember.dispose(), () => {});
			training?.dispose();
		};
	});
</script>

<svelte:head>
	<title>Sky Blitz · 비행 훈련</title>
	<meta name="description" content="키보드 또는 게임패드로 조종하는 Sky Blitz 비행 훈련" />
</svelte:head>

{#if mode === 'pc' || mode === 'controller'}
	<Guest role={mode} />
{:else if mode === 'host'}
<main>
	<canvas bind:this={canvas} tabindex="0" aria-label="Sky Blitz 3D 비행 훈련 화면"></canvas>
	<header>
		<div>
			<p class="eyebrow">비행 훈련</p>
			<h1>SKY BLITZ</h1>
		</div>
		{#if status && !error}
			<dl>
				<div><dt>기체</dt><dd data-testid="health">{status.health}%</dd></div>
				<div><dt>속도</dt><dd>{status.speed} <small>m/s</small></dd></div>
				<div><dt>고도</dt><dd>{status.altitude} <small>m</small></dd></div>
				<div><dt>남은 표적</dt><dd data-testid="targets">{status.remaining}</dd></div>
			</dl>
		{/if}
	</header>

	{#if status && !error}
		{#if status.aim}
			<div class="reticle" style:left={`${status.aim.x}%`} style:top={`${status.aim.y}%`} aria-hidden="true"><span></span></div>
		{/if}
		{#if status.marker && status.state === 'flying'}
			<div class="target-marker" class:locked={status.lock === 'locked'}
				style:left={`${status.marker.x}%`} style:top={`${status.marker.y}%`} aria-hidden="true"><span data-testid="target-health">{status.targetHealth}%</span></div>
		{/if}
		<div class="weapons">
			<span>기관총 자동 사격</span>
			<span data-testid="lock">{status.lock === 'locked' ? '락온 완료' : status.lock === 'acquiring' ? '락온 중' : '표적 탐색'}</span>
			<span data-testid="missiles">{status.missileWait > 0 ? `미사일 재장전 ${status.missileWait.toFixed(1)}초` : '미사일 준비'}</span>
			<span data-testid="flares">{status.flareWait > 0 ? `플레어 재사용 ${status.flareWait.toFixed(1)}초` : '플레어 준비'}</span>
		</div>
		{#if status.incoming && status.state === 'flying'}
			<div class="warning" role="status">적 미사일 접근</div>
		{/if}
	{/if}

	{#if error || status?.state !== 'flying'}
		<div class="notice" role="status">
			{#if error}
				{error}
			{:else if !status}
				훈련 장비 준비 중
			{:else if status.state === 'ready'}
				조종하거나 무장을 사용하면 훈련을 시작합니다
			{:else if status.state === 'crashed'}
				기체 추락 · R 또는 START로 재시작
			{:else if status.state === 'destroyed'}
				기체 격추 · R 또는 START로 재시작
			{:else}
				표적 전부 격파 · R 또는 START로 재시작
			{/if}
		</div>
	{/if}

	{#if status && !error}
		<details class="online">
			<summary>온라인 협동</summary>
			{#if room}
				<div class="invites">
					<small>Ember 서버 {room.serverOrigin}</small>
					<Invite title="모바일로 플레이" url={room.mobileUrl} />
					<a href={room.pcUrl} target="_blank" rel="noopener noreferrer">PC로 플레이 링크 열기</a>
					<button onclick={() => { pairing = room?.pairLink() ?? ''; }}>이 PC에 모바일 컨트롤러 연결</button>
					{#if pairing}<Invite title="이 PC의 컨트롤러 · 2분" url={pairing} />{/if}
					<button onclick={closeRoom}>온라인 방 닫기</button>
				</div>
			{:else if embedded}
				<button disabled={opening || closing} onclick={startRoom}>{opening ? '연결 중' : 'Ember 방 열기'}</button>
			{:else}
				<p>Ember의 모듈 화면에서 이 게임을 열어 온라인 방을 만들 수 있습니다.</p>
			{/if}
			{#if roomMessage}<p role="status">{roomMessage}</p>{/if}
		</details>
	{/if}
	<footer>
		<div>
			<p><strong>키보드</strong> {emberBindings ? 'Ember 키 설정 사용 · R 재시작' : 'WASD 방향 · Q/E 급선회 · Shift/Ctrl 속도 · F 미사일 · C 플레어 · R 재시작'}</p>
			<p><strong>{status?.gamepad ? '게임패드 연결됨' : '게임패드'}</strong> 왼쪽 스틱 방향 · 오른쪽 스틱 좌우 급선회 · LB/RB 속도 · LT 미사일 · B/○ 플레어 · START 재시작</p>
		</div>
	</footer>
</main>
{/if}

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
	.reticle { position: absolute; width: 26px; height: 26px; transform: translate(-50%, -50%); border: 1px solid #fff4d88c; border-radius: 50%; box-shadow: 0 0 3px #193b41; display: grid; place-items: center; pointer-events: none; }
	.reticle span { width: 3px; height: 3px; border-radius: 50%; background: #ffdfa0; }
	.target-marker { position: absolute; width: 30px; height: 30px; transform: translate(-50%, -50%) rotate(45deg); border: 2px dashed #ffdb8f; pointer-events: none; }
	.target-marker span { position: absolute; left: 100%; bottom: 100%; transform: rotate(-45deg); font-size: .75rem; color: #fff4d8; text-shadow: 0 1px 3px #10232c; }
	.target-marker.locked { border-style: solid; border-color: #a7faed; }
	.weapons, .warning { position: absolute; left: 50%; transform: translateX(-50%); pointer-events: none; }
	.weapons { bottom: 6rem; display: grid; gap: 0.2rem; color: #f3fff9; text-align: center; font-size: 0.75rem; font-weight: 750; text-shadow: 0 1px 4px #10232c, 0 1px 2px #10232c; }
	.warning { top: 26%; padding: 0.35rem 0.65rem; color: #ffddd6; background: #641f24; border: 1px solid #ffa08c; font-weight: 800; }
	.online { position: absolute; z-index: 2; top: 5.5rem; right: .8rem; max-width: min(18rem, 82vw); max-height: 70vh; overflow: auto; padding: .55rem .7rem; background: #10232ce8; border: 1px solid #65929b; border-radius: .4rem; }
	.online summary { cursor: pointer; }
	.online button { color: inherit; background: #234854; border: 1px solid #65929b; border-radius: .4rem; padding: .45rem .6rem; font: inherit; cursor: pointer; }
	.online a { color: #a7faed; }
	.invites { display: grid; gap: .55rem; margin-top: .55rem; }
</style>
