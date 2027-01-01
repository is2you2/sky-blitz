<script lang="ts">
	import { onMount } from 'svelte';
	import VirtualGamepad from '../flight/VirtualGamepad.svelte';
	import { asset } from '$app/paths';
	import { startTraining, type FlightStatus } from '../flight/training';
	import { joinStateRoom, neutral } from './session';
	import { sensorContextHint } from './sensor-context';
	import type { ControllerMenu, ControllerCommand } from './controller-menu';
	import { vibrateHit } from './haptics';
	import Invite from './Invite.svelte';
	import { mergeControls } from './controls';
	import { connectEmberModule } from './ember-sdk';

	let controllerUrl = $state('');
	let pairingOpen = $state(false);
	let generateQr=$state<((content: string)=>Promise<string>)>();
	let pairedInput = neutral;
	let pairedAt=0;
	let canvas: HTMLCanvasElement;
	let game: ReturnType<typeof startTraining> | undefined;
	let connection: Awaited<ReturnType<typeof joinStateRoom>> | undefined;
	let status = $state<FlightStatus>();
	let message = $state('게임을 불러오는 중');
	let connected = $state(false);
	let settingsOpen = $state(false);
	let chatOpen = $state(false);
	let failure = $state(false);
	let soundEnabled = $state(false);
	let touchInput = neutral;
	function reset() { touchInput = neutral; }
	function controllerMenu(): ControllerMenu {
		if(pairingOpen)return {view:'controller',actions:[{id:'back',label:'메인 메뉴로'}]};
		if(status?.state==='ready'||status?.state==='returning')return {view:'main',actions:[
			{id:'start',label:'게임 시작',disabled:true},
			{id:'controller',label:'휴대폰 컨트롤러 연결'},
			{id:'controls',label:'조작 정보'}
		]};
		return {view:'play',actions:[]};
	}
	function handleControllerCommand(action: ControllerCommand) {
		if(action==='back')pairingOpen=false;
		if(action==='controller')pairingOpen=true;
	}

	onMount(()=>{
		let stopped=false;
		const embedded=parent!==window;
		let bridge: Awaited<ReturnType<typeof connectEmberModule>> | undefined;
		let detach: (()=>void) | undefined;
		game=startTraining(canvas,kind=>asset(`models/${kind}.glb`),asset('textures/sky.png'),value=>{
			status=value;
		},()=>{message='게임 모델을 불러오지 못했습니다.';failure=true;},true);
		const readControls = (includePaired = true)=>{
			if(settingsOpen || chatOpen || !connected || document.activeElement?.tagName==='INPUT')return neutral;
			const input=mergeControls(mergeControls(game?.readControls()??neutral,touchInput),includePaired && performance.now()-pairedAt<500?pairedInput:neutral);
			return {...input,targetId:game?.remoteTargetId() ?? 0};
		};
		game.setPredictionControls(readControls);
		game.setRemoteMenu(()=>{void bridge?.input.open().catch(()=>{message='입력 설정을 열지 못했습니다.';});});
		void (async()=>{
			if(!embedded) throw Error('Ember에서 받은 새 초대 링크로 접속해 주세요.');
			const api=await connectEmberModule();
			if(stopped){api.dispose();return;}
			bridge=api;generateQr=content=>api.qr.svg(content,{size:180,padding:4,ecl:'M'});
			let configurationUpdates=0;
			detach=api.onEvent(event=>{
				if(event.type==='input-configuration' && event.config){configurationUpdates++;game?.configureInput(event.config);}
				if(event.type==='input-settings') settingsOpen=Boolean(event.open);
				if(event.type==='chat-focus') chatOpen=Boolean(event.open);
				if(event.type==='input-settings'||event.type==='chat-focus') {
					reset();game?.suspendInput(settingsOpen||chatOpen);
					if(!settingsOpen&&!chatOpen) canvas.focus({preventScroll:true});
				}
			});
			const joined=await joinStateRoom(api,{
				read:()=>readControls(false),
				hit:kind=>vibrateHit(kind,api),
				menu:controllerMenu,onCommand:handleControllerCommand,
				paired:url=>{controllerUrl=url;},
				controllerInput:controls=>{pairedInput=controls;pairedAt=performance.now();},
				world:state=>game?.receiveWorld(state),
				sound:(event,slot)=>game?.playRemoteSound(event,slot),
				status:(text,ready)=>{message=text;connected=ready;failure=!ready;if(!ready)reset();},
				chat:entry=>{void api.chat.publish(entry).catch(()=>{message='채팅을 표시하지 못했습니다.';});}
			});
			if(stopped){joined.close();return;}
			connection=joined;
			const previousUpdates=configurationUpdates;
			try {
				const {config}=await api.input.get();
				if(stopped)return;
				if(previousUpdates===configurationUpdates)game?.configureInput(config);
			} catch { if(previousUpdates===configurationUpdates)game?.configureInput(); }
			if(!stopped)void api.input.open().catch(()=>{message='기본 조작으로 플레이합니다. 입력 설정은 Ember에서 다시 열 수 있습니다.';});
		})().catch(error=>{if(!stopped){message=String(error);failure=true;connection?.close();}});
		const unlock=()=>{game?.unlockAudio();soundEnabled=true;};
		let chatOpening=false;
		const shortcuts=(event:KeyboardEvent)=>{
			if(event.defaultPrevented||event.isComposing||event.repeat||settingsOpen||chatOpen||!connected||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
			if(event.target instanceof HTMLElement && event.target.closest('input,textarea,select,button,[contenteditable],[role=textbox]'))return;
			if(event.code==='Enter'&&!chatOpening){event.preventDefault();event.stopImmediatePropagation();chatOpening=true;void bridge?.chat.open().catch(()=>{}).finally(()=>{chatOpening=false;});}
			if(event.code==='Escape'){event.preventDefault();void bridge?.input.open().catch(()=>{});}
		};
		window.addEventListener('keydown',shortcuts);
		window.addEventListener('pointerdown',unlock);
		window.addEventListener('keydown',unlock);
		const hidden=()=>{if(document.hidden)reset();};
		document.addEventListener('visibilitychange',hidden);
		window.addEventListener('blur',reset);
		return()=>{stopped=true;document.removeEventListener('visibilitychange',hidden);window.removeEventListener('blur',reset);window.removeEventListener('keydown',shortcuts);window.removeEventListener('pointerdown',unlock);window.removeEventListener('keydown',unlock);detach?.();connection?.close();game?.dispose();bridge?.dispose();};
	});
</script>

<main>
	{#if controllerUrl}
		<button class="pair pixel-button" onclick={()=>{pairingOpen=!pairingOpen;}}>휴대폰 컨트롤러 연결</button>
		{#if pairingOpen}<section class="pair-panel pixel-panel"><p>{sensorContextHint}</p><Invite title="이 PC의 휴대폰 컨트롤러" url={controllerUrl} generateQr={generateQr}/><button class="pixel-button" onclick={()=>{pairingOpen=false;}}>닫기</button></section>{/if}
	{/if}
	<canvas bind:this={canvas} tabindex="0" aria-label="참가자 비행 화면"></canvas>
	{#if !connected || failure}
		<section class="connection pixel-panel" role="status">
			<p>{message}</p>
			{#if failure}<button class="pixel-button" onclick={()=>location.reload()}>다시 연결</button>{/if}
		</section>
	{/if}
	{#if connected && !settingsOpen && !chatOpen}
		{#if !soundEnabled}<button class="sound pixel-button" onclick={()=>{game?.unlockAudio();soundEnabled=true;}}>소리 켜기</button>{/if}
		{#if status?.text.altitude}<output class="altitude">{status.text.altitude}</output>{/if}
		{#if status?.text.message}<p class="notice pixel-panel" role="status">{status.text.message}</p>{/if}
		{#if status?.text.warning}<p class="warning pixel-panel" role="status">{status.text.warning}</p>{/if}
		{#if status?.text.hit}<p class="hit pixel-panel">{status.text.hit}</p>{/if}
	{/if}
	<VirtualGamepad enabled={connected && !settingsOpen && !chatOpen && !pairingOpen} onchange={value => { touchInput=value; }} />
</main>

<style>
	main{height:100dvh;position:relative;overflow:hidden}canvas{width:100%;height:100%;display:block;image-rendering:pixelated}
	.notice,.warning,.hit,.connection{position:absolute;inset-inline:0;margin-inline:auto;width:max-content;max-width:85%;padding:12px}
	.notice{top:35%}.warning{top:18%;color:#ff9a75}.hit{top:65%;color:var(--ui-teal)}.connection{top:8%}
	.altitude{position:absolute;right:12px;top:56px;background:var(--ui-panel);padding:6px}
	.pair{position:absolute;top:8px;left:50%;transform:translateX(-50%);z-index:2}
	.pair-panel{position:absolute;top:52px;left:50%;transform:translateX(-50%);z-index:3;padding:12px;max-height:80dvh;overflow:auto}
	.sound{position:absolute;right:64px;bottom:12px}
</style>
