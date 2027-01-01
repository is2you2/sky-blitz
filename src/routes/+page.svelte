<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { asset } from '$app/paths';
	import VirtualGamepad from '#lib/flight/VirtualGamepad.svelte';
	import { neutral } from '#lib/remote/session.ts';
	import { vibrateHit } from '#lib/remote/haptics.ts';
	import ControlGuide from '#lib/flight/ControlGuide.svelte';
	import { startTraining, type FlightStatus } from '#lib/flight/training.ts';

	import { sensorContextHint } from '#lib/remote/sensor-context.ts';
	import type { ControllerMenu, ControllerCommand } from '#lib/remote/controller-menu.ts';
	import Controller from '#lib/remote/Controller.svelte';
	import Participant from '#lib/remote/Participant.svelte';
	import Invite from '#lib/remote/Invite.svelte';
	import { openSkyRoom, prepareEmberModule } from '#lib/remote/session.ts';

	let canvas = $state<HTMLCanvasElement>();
	let mode = $state<'loading' | 'host' | 'participant' | 'controller'>('loading');
	let embedded = $state(false);
	let secureContext = $state(false);
	let room = $state<Awaited<ReturnType<typeof openSkyRoom>>>();
	let opening = $state(false);
	let roomMessage = $state('');
	let mounted = false;
	const inputOverlays = new Set<string>();
	let overlayOpen = $state(false);
	let touchInput = neutral;
	let emberSession: ReturnType<typeof prepareEmberModule> | undefined;
	let closing = $state(false);
	let controlsOpening = $state(false);
	let controlsMessage = $state('');
	let menuView = $state<'main' | 'controls' | 'online' | 'controller'>('main');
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
			training.onHit((kind,slot) => { if (slot !== 0) return; if (emberSession) void emberSession.then(api => vibrateHit(kind,api), () => {}); else vibrateHit(kind); });
			training.setTouchControls(() => touchInput);
		} catch {
			error = '3D 화면을 시작하지 못했습니다. 브라우저에서 WebGL 2 지원을 확인해 주세요.';
		}
	}

	function getEmberSession() {
		return emberSession ??= prepareEmberModule((event) => {
			if (!mounted) return;
			if (event.type === 'input-configuration' && event.config) {
				training?.configureInput(event.config);
				training?.suspendInput(inputOverlays.size > 0);
			}
			if (event.type === 'input-settings' || event.type === 'chat-focus') {
				if (event.open) inputOverlays.add(event.type);
				else inputOverlays.delete(event.type);
				overlayOpen = inputOverlays.size > 0;
				training?.suspendInput(inputOverlays.size > 0);
				if (event.type === 'input-settings' && !event.open && inputOverlays.size === 0) {
					canvas?.focus({ preventScroll: true });
				}
			}
		}).catch((error) => { emberSession = undefined; training?.configureInput(); training?.suspendInput(false); inputOverlays.clear(); overlayOpen=false; throw error; });
	}

	async function generateQr(content: string) { return (await getEmberSession()).qr.svg(content,{size:180,padding:4,ecl:'M'}); }

	async function openControls() {
		if (!embedded) {
			menuView = 'controls';
			return;
		}
		controlsOpening = true;
		controlsMessage = '';
		try {
			const ember = await getEmberSession();
			if (mounted && !await ember.input.open()) controlsMessage = 'Ember 조작 설정을 열 수 없습니다.';
		} catch {
			if (mounted) controlsMessage = 'Ember 조작 설정을 열 수 없습니다. 잠시 후 다시 시도해 주세요.';
		} finally {
			controlsOpening = false;
		}
	}

	function startGame() {
		menuView = 'main';
		training?.startEncounter();
		canvas?.focus({ preventScroll: true });
	}

	async function startRoom() {
		if (!training || room || opening || closing) return;
		opening = true;
		roomMessage = '';
		try {
			const ember = await getEmberSession();
			if (!mounted) return;
			const opened = await openSkyRoom(ember, training.joinPilot, (message) => {
				room = undefined;
				roomMessage = message;
			}, training.onSound, training.setControllerInput, training.localAttitude, controllerMenu, handleControllerCommand, training.onHit);
			if (!mounted) { await opened.close().catch(() => {}); return; }
			room = opened;
		} catch (failure) {
			roomMessage = failure instanceof Error ? failure.message : String(failure);
		} finally { opening = false; }
	}

	function openConnection(view: 'online' | 'controller') {
		menuView = view;
		if (embedded && !room) void startRoom();
	}

	function controllerMenu(): ControllerMenu {
		const inMenu=status?.state==='ready'||status?.state==='returning';
		if(!inMenu)return {view:'play',actions:status?.state==='crashed'||status?.state==='complete'?[{id:'back',label:'메인 메뉴로'}]:[]};
		if(menuView==='main')return {view:'main',actions:[
			{id:'start',label:'게임 시작',disabled:!status?.canStart},
			{id:'online',label:'온라인 협동',disabled:opening||closing},
			{id:'controller',label:'휴대폰 컨트롤러 연결',disabled:opening||closing},
			{id:'controls',label:'조작 정보'}
		]};
		return {view:menuView,actions:[{id:'back',label:'메인 메뉴로'},...(room?[{id:'close-room' as const,label:'온라인 방 닫기'}]:[])]};
	}
	function handleControllerCommand(action: ControllerCommand) {
		if(!controllerMenu().actions.some(item=>item.id===action&&!item.disabled))return;
		if(action==='start')startGame();
		if(action==='online')openConnection('online');
		if(action==='controller')openConnection('controller');
		if(action==='back'){
			if(status?.state==='crashed'||status?.state==='complete')training?.restart();
			else menuView='main';
		}
		if(action==='close-room')void closeRoom();
	}

	async function closeRoom() {
		const current = room;
		room = undefined;
		menuView = 'main';
		if (!current) return;
		closing = true;
		try { await current.close(); }
		catch (error) { if (mounted) roomMessage = String(error); }
		finally { closing = false; }
	}

	onMount(() => {
		mounted = true;
		secureContext = window.isSecureContext;
		const play = new URLSearchParams(location.search).get('play');
		mode = play === 'controller' ? 'controller' : play === 'participant' ? 'participant' : 'host';
		embedded = window.parent !== window;
		if (mode === 'host') void tick().then(() => {
			if (!mounted) return;
			launch();
			if (embedded) void getEmberSession().catch((error) => { if (mounted) roomMessage = String(error); });
		});
		let chatOpening=false;
		const chatShortcut=(event: KeyboardEvent)=>{
			if(!room||overlayOpen||chatOpening||event.code!=='Enter'||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||event.repeat||event.isComposing||event.defaultPrevented)return;
			if(event.target instanceof HTMLElement&&event.target.closest('input,textarea,select,button,[contenteditable],[role=textbox]'))return;
			event.preventDefault();event.stopImmediatePropagation();chatOpening=true;
			void room.openChat().catch(()=>{roomMessage='채팅을 열 수 없습니다.';}).finally(()=>{chatOpening=false;});
		};
		window.addEventListener('keydown',chatShortcut);
		return () => {
			window.removeEventListener('keydown',chatShortcut);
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

{#if mode === 'controller'}
	<Controller />
{:else if mode === 'participant'}
	<Participant />
{:else if mode === 'host'}
<main>
	<canvas bind:this={canvas} tabindex="0" aria-label="Sky Blitz 3D 비행 훈련 화면"></canvas>
	{#if (status?.state === 'ready' || status?.state === 'returning') && !error}
		<div class="main-menu">
			{#if menuView === 'controls'}
				<ControlGuide back={() => { menuView = 'main'; }} />
			{:else if menuView === 'online' || menuView === 'controller'}
				<section class="online pixel-panel" aria-labelledby="online-title">
					<h2 class="pixel-heading" id="online-title">{menuView === 'online' ? '온라인 협동' : '휴대폰 컨트롤러 연결'}</h2>
					{#if room}
						<div class="invites">
							<small>Ember 서버 {room.serverOrigin}</small>
							{#if menuView === 'online'}
								<Invite title="플레이어 초대" url={room.inviteUrl} generateQr={generateQr} />
							{:else}
								<p class="sensor-hint">{sensorContextHint}</p>
								<Invite title="이 PC의 휴대폰 컨트롤러" url={room.controllerUrl} generateQr={generateQr} />
							{/if}
							<button class="pixel-button" onclick={closeRoom}>온라인 방 닫기</button>
						</div>
					{:else if embedded}
						{#if opening || closing}<p role="status">{opening ? '연결 중' : '방 닫는 중'}</p>
						{:else}<button class="pixel-button pixel-button--primary" onclick={startRoom}>다시 연결</button>{/if}
					{:else}
						<p>Ember의 모듈 화면에서 이 게임을 열어 온라인 방을 만들 수 있습니다.</p>
					{/if}
					{#if roomMessage}<p role="status">{roomMessage}</p>{/if}
					<button class="pixel-button back" onclick={() => { menuView = 'main'; }}>메인 메뉴로</button>
				</section>
			{:else}
				<section class="title-screen" aria-label="메인 메뉴">
					<h1><img src={asset('ui/sky-blitz-title.png')} alt="Sky Blitz" width="56" height="13" /></h1>
					<div class="title-actions">
						<button class="pixel-button pixel-button--primary" disabled={!status.canStart} onclick={startGame}>게임 시작</button>
						<button class="pixel-button" disabled={opening || closing} onclick={() => openConnection('online')}>온라인 협동</button>
						{#if embedded}<button class="pixel-button" disabled={opening || closing} onclick={()=>openConnection('controller')}>휴대폰 컨트롤러 연결</button>
							{#if !secureContext}<small>{sensorContextHint}</small>{/if}{/if}
						<button class="pixel-button" disabled={controlsOpening} onclick={openControls} aria-describedby={embedded ? 'controls-hint' : undefined}>조작 정보</button>
						{#if embedded}<small id="controls-hint">키보드와 게임패드 버튼을 변경합니다.</small>{/if}
						{#if controlsMessage}<p class="pixel-panel" role="status">{controlsMessage}</p>{/if}
					</div>
				</section>
			{/if}
		</div>
	{:else if error || !status}
		<div class="notice pixel-panel" role="status">{error || '훈련 장비 준비 중'}</div>
	{:else}
		<VirtualGamepad enabled={!overlayOpen} onchange={value => { touchInput=value; }} />
		{#if status.text.altitude}<output class="altitude">{status.text.altitude}</output>{/if}
		{#if status.text.hit}<output class="hit-confirmation pixel-panel">{status.text.hit}</output>{/if}
		{#if status.text.warning}<div class="warning" role="status">{status.text.warning}</div>{/if}
		{#if status.text.message}<div class="notice pixel-panel" role="status">{status.text.message}</div>{/if}
		{#if status.state === 'crashed' || status.state === 'complete'}
			<button class="return-button pixel-button pixel-button--primary" onclick={() => training?.restart()}>메인 메뉴로</button>
		{/if}
	{/if}


</main>
{/if}

<style>
	main { position: relative; height: 100dvh; overflow: hidden; color: var(--ui-text); }
	canvas { display: block; width: 100%; height: 100%; outline: none; image-rendering: pixelated; }
	p { margin: .35rem 0; }
	small { font-size: .76rem; }
	.main-menu {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		background: linear-gradient(180deg, #0b1b25a0, transparent 38%, transparent 61%, #0b1b25b8);
		pointer-events: none;
	}
	.title-screen {
		--inset: clamp(1.25rem, 5vw, 5rem);
		position: absolute;
		inset: clamp(1rem, 2.6dvh, 2rem) clamp(1rem, 2.6vw, 2rem);
		display: grid;
		grid-template-rows: auto 1fr auto;
		padding: clamp(.7rem, 3dvh, 2.2rem) var(--inset);
		background:
			linear-gradient(var(--ui-teal), var(--ui-teal)) left top / 24px 2px,
			linear-gradient(var(--ui-teal), var(--ui-teal)) left top / 2px 24px,
			linear-gradient(var(--ui-teal), var(--ui-teal)) right top / 24px 2px,
			linear-gradient(var(--ui-teal), var(--ui-teal)) right top / 2px 24px,
			linear-gradient(var(--ui-teal), var(--ui-teal)) left bottom / 24px 2px,
			linear-gradient(var(--ui-teal), var(--ui-teal)) left bottom / 2px 24px,
			linear-gradient(var(--ui-teal), var(--ui-teal)) right bottom / 24px 2px,
			linear-gradient(var(--ui-teal), var(--ui-teal)) right bottom / 2px 24px;
		background-repeat: no-repeat;
	}
	.title-screen h1 { margin: 0; }
	.title-screen h1 img {
		display: block;
		width: clamp(14rem, 42vw, 31.5rem);
		width: round(down, clamp(14rem, 42vw, 31.5rem), 56px);
		max-width: 100%;
		height: auto;
		image-rendering: pixelated;
	}
	.title-actions {
		grid-row: 3;
		display: grid;
		width: min(18rem, 100%);
		gap: .65rem;
		pointer-events: auto;
	}
	.title-actions .pixel-button { justify-content: space-between; padding-inline: 1rem; font-size: 16px; line-height: 20px; text-align: left; }
	.title-actions .pixel-button::after {
		content: '';
		width: 12px;
		height: 12px;
		flex: none;
		background: currentColor;
		clip-path: polygon(0 0, 33% 0, 33% 17%, 50% 17%, 50% 33%, 67% 33%, 67% 50%, 83% 50%, 83% 67%, 67% 67%, 67% 83%, 50% 83%, 50% 100%, 17% 100%, 17% 83%, 33% 83%, 33% 67%, 50% 67%, 50% 50%, 33% 50%, 33% 33%, 17% 33%, 17% 17%, 0 17%);
	}
	.title-actions .pixel-button--primary { min-height: 49px; }
	.title-actions small { color: var(--ui-teal); padding-top: .2rem; text-shadow: 1px 2px var(--ui-ink); }
	.title-actions p { padding: .55rem; font-size: .8rem; }
	.return-button, .notice, .warning { position: absolute; inset-inline: 0; margin-inline: auto; width: max-content; }
	.return-button { top: 48%; top: round(nearest, 48%, 1px); }
	.notice { top: 38%; top: round(nearest, 38%, 1px); max-width: 80%; padding: 10px 16px; text-align: center; pointer-events: none; }
	.hit-confirmation { position: absolute; top: 65%; inset-inline: 0; margin-inline: auto; width: max-content; padding: 6px 12px; color: var(--ui-teal); pointer-events: none; }
	.altitude, .warning { position: absolute; font-size: 14px; line-height: 18px; font-weight: 700; pointer-events: none; }
	.altitude { top: 16px; right: 16px; padding: 4px 8px; background: #10232c; }
	.warning { top: 21%; top: round(nearest, 21%, 1px); padding: 6px 10px; background: #652e35; border: 2px solid #f98e76; box-shadow: 2px 3px var(--ui-ink); }
	.online { display: grid; justify-items: start; gap: .75rem; pointer-events: auto; width: min(27rem, calc(100vw - 2rem)); max-height: 84dvh; overflow: auto; padding: clamp(.75rem, 3vw, 1.2rem); }
	.online h2 { width: 100%; }
	.online p { font-size: .88rem; line-height: 1.55; }
	.online .back { margin-top: .25rem; }
	.invites { display: grid; gap: .75rem; width: 100%; }
	.invites small { color: var(--ui-muted); overflow-wrap: anywhere; }

	@media (max-width: 620px) {
		.title-screen { justify-items: center; padding-inline: 1.15rem; }
		.title-screen h1 { width: min(23rem, 100%); }
		.title-screen h1 img { width: 100%; width: round(down, 100%, 56px); margin-inline: auto; }
	}
	@media (max-height: 440px) {
		.title-screen { padding-block: .3rem; }
		.title-screen h1 img { width: min(30vw, 21rem); width: round(down, min(30vw, 21rem), 56px); }
		.title-actions { gap: .45rem; }
	}
</style>
