<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { asset } from '$app/paths';
	import type { FlightBindings } from '#lib/flight/input.ts';
	import ControlGuide from '#lib/flight/ControlGuide.svelte';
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
	const inputOverlays = new Set<string>();
	let emberSession: ReturnType<typeof prepareEmberModule> | undefined;
	let closing = $state(false);
	let emberBindings = $state<FlightBindings>();
	let menuView = $state<'main' | 'controls' | 'online'>('main');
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
				emberBindings = event.config;
			}
			if (event.type === 'input-settings' || event.type === 'chat-focus') {
				if (event.open) inputOverlays.add(event.type);
				else inputOverlays.delete(event.type);
				training?.suspendInput(inputOverlays.size > 0);
			}
		}).catch((error) => { emberSession = undefined; throw error; });
	}

	function startGame() {
		menuView = 'main';
		training?.startEncounter();
		canvas?.focus({ preventScroll: true });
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
	{#if (status?.state === 'ready' || status?.state === 'returning') && !error}
		<div class="main-menu">
			{#if menuView === 'controls'}
				<ControlGuide {embedded} bindings={emberBindings} back={() => { menuView = 'main'; }} />
			{:else if menuView === 'online'}
				<section class="online" aria-labelledby="online-title">
					<h2 id="online-title">온라인 협동</h2>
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
					<button onclick={() => { menuView = 'main'; }}>메인 메뉴로</button>
				</section>
			{:else}
				<section aria-label="메인 메뉴">
					<h1>Sky Blitz</h1>
					<button disabled={!status.canStart} onclick={startGame}>게임 시작</button>
					<button onclick={() => { menuView = 'online'; }}>온라인 협동</button>
					<button onclick={() => { menuView = 'controls'; }}>조작 정보</button>
				</section>
			{/if}
		</div>
	{:else if error || !status}
		<div class="notice" role="status">{error || '훈련 장비 준비 중'}</div>
	{:else}
		{#if status.text.altitude}<output class="altitude">{status.text.altitude}</output>{/if}
		{#if status.text.weapons}<output class="weapon-status">{status.text.weapons}</output>{/if}
		{#if status.text.warning}<div class="warning" role="status">{status.text.warning}</div>{/if}
		{#if status.text.message}<div class="notice" role="status">{status.text.message}</div>{/if}
		{#if status.state === 'crashed' || status.state === 'complete'}
			<button class="return-button" onclick={() => training?.restart()}>메인 메뉴로</button>
		{/if}
	{/if}


</main>
{/if}

<style>
	:global(body) { margin: 0; background: #12282f; font-family: system-ui, sans-serif; }
	main { position: relative; height: 100dvh; overflow: hidden; color: #f2f5f0; }
	canvas { display: block; width: 100%; height: 100%; outline: none; image-rendering: pixelated; }
	p { margin: 0.35rem 0; }
	small { font-size: 0.65rem; }
	.main-menu { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; gap: .9rem; background: linear-gradient(90deg, #10232c55, #10232c95, #10232c55); pointer-events: none; }
	.main-menu > section { display: grid; justify-items: center; gap: .65rem; }
	.main-menu h1 { margin: 0; font-size: clamp(3rem, 9vw, 6rem); line-height: 1; font-weight: 850; letter-spacing: -.055em; text-shadow: 0 4px #10232c; }
	.main-menu > section > button, .return-button { pointer-events: auto; min-width: 10rem; padding: .74rem 1rem; background: #ffdc9d; border: 2px solid #ffedc9; color: #10232c; font: 750 1rem system-ui; cursor: pointer; }
	.main-menu button:disabled { opacity: .55; cursor: default; }
	.main-menu button:not(:disabled):hover, .main-menu button:focus-visible { background: #fff0cf; }
	.return-button { position: absolute; top: 48%; left: 50%; transform: translateX(-50%); }
	.notice { position: absolute; top: 38%; left: 50%; transform: translate(-50%, -50%); width: max-content; max-width: 80%; padding: 0.7rem 1rem; text-align: center; background: #112b35e8; border: 1px solid #f5dbac70; pointer-events: none; }
	.altitude, .weapon-status, .warning { position: absolute; color: #fff4d8; font-size: .85rem; font-weight: 700; pointer-events: none; text-shadow: 0 1px 4px #10232c; }
	.altitude { top: 1rem; right: 1rem; }
	.weapon-status { bottom: 1rem; left: 50%; transform: translateX(-50%); white-space: nowrap; }
	.warning { top: 21%; left: 50%; transform: translateX(-50%); padding: .4rem .65rem; background: #622524; border: 1px solid #f98e76; }
	.online { pointer-events: auto; max-width: min(28rem, calc(100vw - 2rem)); max-height: 84dvh; overflow: auto; box-sizing: border-box; padding: 1rem; background: #10232cf5; border: 1px solid #65929b; }
	.online h2 { margin: 0; font-size: 1.35rem; }
	.online p { font-size: .85rem; }
	.online button { color: inherit; background: #234854; border: 1px solid #65929b; border-radius: .4rem; padding: .45rem .6rem; font: inherit; cursor: pointer; }
	.online a { color: #a7faed; }
	.invites { display: grid; gap: .55rem; margin-top: .55rem; }
</style>
