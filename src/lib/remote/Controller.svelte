<script lang="ts">
	import { onMount } from 'svelte';
	import type { Quaternion } from 'three';
	import { createTiltSteering, sensorAttitude, steeringSensitivity } from '../flight/attitude';
	import { sensorAvailability } from './sensor-context';
	import { bindFlightInput } from '../flight/input';
	import { connectEmberModule, type ModuleEvent, type SensorStatus, type ParentCapabilities } from './ember-sdk';
	import { joinStateRoom, neutral } from './session';
	import { mergeControls } from './controls';
	import type { ControllerMenu, ControllerCommand } from './controller-menu';
	import { vibrateHit } from './haptics';
	import { controllerLayout } from './controller-layout';
	let sensitivity=$state(2.5);
	let pcMenu=$state<ControllerMenu>({view:'play',actions:[]});
	const menuVisible=$derived(pcMenu.view!=='play');
	let command:(action:ControllerCommand)=>void=()=>{};
	let viewport:HTMLElement;
	let viewportSize=$state({width:1,height:1});
	const layout=$derived(controllerLayout(viewportSize.width,viewportSize.height));
	let settingsOpen=$state(false);
	let buttonsOnly=$state(false);
	let connected=$state(false), message=$state('PC 컨트롤러에 연결하는 중');
	let blocked=$state(false);
	let held=$state(new Map<number,string>());
	let unavailable=$state('');
	let capabilities: ParentCapabilities | undefined;
	let sensorMessage=$state('휴대폰을 가로로 잡고 센서를 시작하세요.');
	let sensorReady=$state(false),sensorEnabled=$state(false),hasSample=$state(false);
	const panelOpen=$derived(settingsOpen||!connected||(!sensorReady&&!buttonsOnly));
	let startSensors:()=>Promise<void>=async()=>{};
	let recenter:()=>void=()=>{};
	let alignFront:()=>void=()=>{};
	let frontAligned=$state(false);
	let stopSensors:()=>void=()=>{};
	const leftActions=[['flare','플레어']];
	const rightActions=[['missile','미사일'],['torpedo','어뢰'],['switchUnit','기체 전환']];
	function reset(){held=new Map();}
	function button(event:PointerEvent,action:string){
		if(event.type==='pointerdown'){
			(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
			held=new Map(held).set(event.pointerId,action);
		}else{const next=new Map(held);next.delete(event.pointerId);held=next;}
	}
	onMount(()=>{
		let stopped=false;
		try{sensitivity=steeringSensitivity(Number(localStorage.getItem('sky-blitz.controller.sensitivity')??2.5));}catch{};
		let pose:Quaternion|undefined,lastSample=0,calibration=0;
		let hasReference=false;
		const steering=createTiltSteering();
		let lastControlAt=performance.now();
		let firstSample=false;
		let alignmentTimer:ReturnType<typeof setTimeout>|undefined;
		let bridge:Awaited<ReturnType<typeof connectEmberModule>>|undefined;
		let statusUpdates=0,lastParentTimestamp=-Infinity,parentAngle=0;
		let hasParentAngle=false;
		const raw=[0,0,0];
		const rawValid=[false,false,false];
		unavailable=sensorAvailability(capabilities)??'';
		const orientation=()=>parentAngle+layout.rotation;
		recenter=()=>{
			if(!pose || !hasSample || performance.now()-lastSample>500){sensorMessage='센서 측정값을 기다리는 중입니다.';return;}
			hasReference=true;steering.calibrate(pose);calibration++;sensorReady=true;settingsOpen=false;reset();
			sensorMessage='현재 휴대폰의 방향과 기울기를 중립으로 설정했습니다.';
		};
		alignFront=()=>{
			if(!sensorEnabled||!sensorReady||!pose||performance.now()-lastSample>250)return;
			steering.alignFront(pose);
			lastControlAt=performance.now();
			frontAligned=true;
			clearTimeout(alignmentTimer);
			alignmentTimer=setTimeout(()=>{frontAligned=false;},1000);
		};
		function applyStatus(status:SensorStatus) {
			if(stopped)return;
			if(status==='granted'){sensorEnabled=true;sensorMessage='센서 측정값을 기다리는 중입니다.';return;}
			sensorEnabled=false;sensorReady=false;hasSample=false;pose=undefined;hasReference=false;reset();
			const text={prompt:'Ember의 기울임 조종 허용 버튼을 눌러 주세요.',denied:'센서 권한이 거부되었습니다. 센서를 다시 시작해 Ember에서 허용해 주세요.',unsupported:'자세 센서를 사용할 수 없거나 측정값이 없습니다. 기기와 보안 환경을 확인해 주세요.',stopped:'자세 조종이 중지되었습니다. 센서를 다시 시작하세요.'};
			sensorMessage=text[status];
		}
		const sample=(event:ModuleEvent)=>{
			if(!sensorEnabled||document.hidden)return;
			if(typeof event.timestamp!=='number'||!Number.isFinite(event.timestamp)||event.timestamp<=lastParentTimestamp)return;
			const values=[event.alpha,event.beta,event.gamma];
			if(!values.some(value=>typeof value==='number'&&Number.isFinite(value)))return;
			lastParentTimestamp=event.timestamp;
			if(typeof event.screenAngle==='number'&&Number.isFinite(event.screenAngle)) {
				if(hasParentAngle&&event.screenAngle!==parentAngle)screenChanged();
				parentAngle=event.screenAngle;hasParentAngle=true;
			}
			values.forEach((value,index)=>{if(typeof value==='number'&&Number.isFinite(value)){raw[index]=value;rawValid[index]=true;}});
			pose=sensorAttitude(raw[0],raw[1],raw[2],orientation());
			// The parent timestamp is only used for ordering, never compared to this frame's clock.
			lastSample=performance.now();hasSample=rawValid[1]&&rawValid[2];
			if(new URLSearchParams(location.search).has('profile'))console.debug('[Sky Blitz gyro]',{alpha:raw[0],beta:raw[1],gamma:raw[2],screen:orientation(),at:event.timestamp});
			if(firstSample&&hasSample){firstSample=false;recenter();}
		};
		stopSensors=()=>{
			sensorEnabled=false;sensorReady=false;hasSample=false;firstSample=false;pose=undefined;hasReference=false;reset();
			sensorMessage='자세 조종이 중지되었습니다. 센서를 다시 시작하세요.';
			void bridge?.sensors.stop().catch(()=>{});
		};
		startSensors=async()=>{
			const reason=sensorAvailability(capabilities);
			if(reason){unavailable=reason;return;}
			if(!bridge)return;
			buttonsOnly=false;unavailable='';sensorEnabled=false;sensorReady=false;firstSample=true;pose=undefined;hasReference=false;hasSample=false;hasParentAngle=false;
			raw.fill(0);rawValid.fill(false);reset();
			try{
				const previous=statusUpdates;
				const response=await bridge.sensors.start({orientation:true});
				if(!stopped&&previous===statusUpdates)applyStatus(response.status);
			}catch(error){if(!stopped){sensorMessage=error instanceof Error?error.message:String(error);sensorEnabled=false;sensorReady=false;}}
		};
		const screenChanged=()=>{rawValid.fill(false);hasReference=false;pose=undefined;hasSample=false;sensorReady=false;firstSample=false;sensorMessage='화면 방향이 변경되었습니다. 중립 자세를 다시 설정하세요.';reset();};
		const resize=()=>{
			const bounds=viewport.getBoundingClientRect();
			const previous=layout.rotation;
			viewportSize={width:bounds.width,height:bounds.height};
			if(sensorEnabled && previous!==(bounds.height>bounds.width?90:0))screenChanged();
			reset();
		};
		const observer=new ResizeObserver(resize);observer.observe(viewport);resize();
		const stale=setInterval(()=>{if(sensorReady&&performance.now()-lastSample>500){stopSensors();sensorMessage='센서 입력이 중단되었습니다. 센서를 다시 시작하세요.';}},250);
		let connection:Awaited<ReturnType<typeof joinStateRoom>>|undefined;
		let detach:(()=>void)|undefined;
		const overlays=new Set<string>();
		const keyboard=bindFlightInput(()=>{void bridge?.input.open().catch(()=>{});});
		void(async()=>{
			if(parent===window)throw Error('PC에서 표시한 Ember 컨트롤러 QR로 접속해 주세요.');
			const token=new URLSearchParams(location.search).get('pair');
			if(!token||!/^\w{32}$/.test(token))throw Error('컨트롤러 연결 링크를 확인해 주세요.');
			const api=await connectEmberModule();
			if(stopped){api.dispose();return;}
			bridge=api;
			try { capabilities=await api.capabilities(); } catch { /* Older Ember: let the sensor request report availability. */ }
			if(stopped)return;
			command=action=>{reset();if(action==='controls')void api.input.open().catch(()=>{});else connection?.command(action);};
			detach=api.onEvent(event=>{
				if(event.type==='sensor-status'&&event.status){statusUpdates++;applyStatus(event.status);}
				if(event.type==='sensor-orientation')sample(event);
				if(event.type==='input-configuration'&&event.config)keyboard.configure(event.config);
				if(event.type==='input-settings'||event.type==='chat-focus'){
					if(event.open)overlays.add(event.type);else overlays.delete(event.type);
					blocked=overlays.size>0;reset();keyboard.suspend(blocked);
				}
			});
			const joined=await joinStateRoom(api,{
				controllerToken:token,
				onMenu:menu=>{if(JSON.stringify(menu)!==JSON.stringify(pcMenu)){const starting=pcMenu.view==='main'&&menu.view==='play';pcMenu=menu;reset();if(starting&&sensorReady)recenter();}},
				read:()=>{
					const now=performance.now();
					const dt=(now-lastControlAt)/1000;lastControlAt=now;
					if(!connected||blocked||panelOpen||menuVisible||document.hidden)return neutral;
					const down=(action:string)=>[...held.values()].includes(action);
					return mergeControls(keyboard.read(),{...neutral,attitude:sensorReady&&pose&&hasReference&&performance.now()-lastSample<250?steering.update(pose,dt,sensitivity):undefined,calibration,
						throttle:0,missile:down('missile'),
						torpedo:down('torpedo'),flare:down('flare'),switchUnit:down('switchUnit')});
				},
				world:()=>{},sound:()=>{},hit:kind=>vibrateHit(kind,api),
				status:(text,ready)=>{message=text;connected=ready;if(!ready)reset();},
				chat:record=>{void api.chat.publish(record).catch(()=>{});}
			});
			if(stopped){joined.close();return;}
			connection=joined;
			try { const {config}=await api.input.get();if(stopped)return;keyboard.configure(config); } catch { keyboard.configure(); }
			if(stopped)return;keyboard.suspend(overlays.size>0);
			await startSensors();
		})().catch(error=>{if(!stopped){message=String(error);connected=false;connection?.close();}});
		const hidden=()=>{if(document.hidden)stopSensors();};
		window.addEventListener('blur',reset);document.addEventListener('visibilitychange',hidden);
		return()=>{stopped=true;clearTimeout(alignmentTimer);observer.disconnect();clearInterval(stale);window.removeEventListener('blur',reset);document.removeEventListener('visibilitychange',hidden);reset();keyboard.dispose();detach?.();void bridge?.sensors.stop().catch(()=>{});connection?.close();bridge?.dispose();};
	});
</script>
<main bind:this={viewport} class="viewport" oncontextmenu={event=>event.preventDefault()}>
	<div class="surface" style:width={`${layout.width}px`} style:height={`${layout.height}px`} style:transform={`translate(-50%,-50%) rotate(${layout.rotation}deg)`}>
		<div class="pad" class:disabled={blocked} inert={blocked||panelOpen} aria-hidden={blocked||panelOpen}>
			{#each [leftActions,rightActions] as actions,index}
				<div class="hand" class:menu={menuVisible} class:left={index===0} class:right={index===1} role="group" aria-label={index===0?'왼손 조작':'오른손 조작'}>
					{#if menuVisible}
						{#each pcMenu.actions.filter((_,i)=>i%2===index) as item}
							<button class="action" disabled={item.disabled} onclick={()=>command(item.id)}>{item.label}</button>
						{/each}
					{:else}
						{#each actions as [id,label],row}
							<button class="action" class:primary={row===0} class:pressed={[...held.values()].includes(id)} class:missile={id==='missile'} class:flare={id==='flare'}
								onpointerdown={event=>button(event,id)} onpointerup={event=>button(event,id)} onpointercancel={event=>button(event,id)} onlostpointercapture={event=>button(event,id)}>{label}</button>
						{/each}
					{/if}
				</div>
			{/each}
			<div class="rail">
				<span class="nose" aria-label="기수 방향">▲</span>
				<button class="utility front" aria-label="앞 재정렬" title="현재 휴대폰 방향과 기울기를 중립으로 설정" disabled={!sensorReady} onclick={()=>alignFront()}>{frontAligned ? '정렬됨' : '앞 재정렬'}</button>
				<button class="utility" aria-label="컨트롤러 설정" onclick={()=>{reset();settingsOpen=true;}}>⚙</button>
				{#if !menuVisible}{#each pcMenu.actions as item}<button class="utility return" disabled={item.disabled} onclick={()=>command(item.id)}>{item.label}</button>{/each}{/if}
				<span class="ready-light" aria-label="자세 조종 중"></span>
			</div>
		</div>
		<div class="sensitivity">
			<input type="range" min="1" max="4" step="0.1" value={sensitivity} aria-label="조종 배율" onpointerdown={()=>reset()} oninput={event=>{sensitivity=steeringSensitivity(event.currentTarget.valueAsNumber);try{localStorage.setItem('sky-blitz.controller.sensitivity',String(sensitivity));}catch{}}} />
		</div>
		{#if panelOpen}
			<div class="setup" role="dialog" tabindex="-1" aria-modal="true" aria-label="컨트롤러 설정">
				<div class="setup-panel pixel-panel">
					<h1>{connected?'자세 조종':'컨트롤러 연결'}</h1>
					{#if connected}{#each pcMenu.actions.filter(item=>item.id==='back') as item}<button class="pixel-button" disabled={item.disabled} onclick={()=>command(item.id)}>{item.label}</button>{/each}{/if}
					{#if !connected}
						<p role="status">{message}</p>
						<button class="pixel-button" onclick={()=>location.reload()}>다시 연결</button>
					{:else if unavailable}<p role="alert">{unavailable}</p>
					{:else}
						<p role="status">{sensorMessage}</p>
						<button class="pixel-button" onclick={()=>{void startSensors();}}>센서 시작</button>
						<button class="pixel-button" disabled={!sensorEnabled||!hasSample} onclick={()=>recenter()}>중립 자세 재설정</button>
						{#if sensorEnabled}<button class="pixel-button" onclick={()=>stopSensors()}>센서 중지</button>{/if}
						{#if sensorReady||buttonsOnly}<button class="pixel-button" onclick={()=>{reset();settingsOpen=false;}}>닫기</button>{/if}
					{/if}
					{#if connected}<button class="pixel-button" onclick={()=>{buttonsOnly=true;settingsOpen=false;stopSensors();}}>버튼만 사용</button>{/if}
				</div>
			</div>
		{/if}
	</div>
</main>
<style>
	.viewport{position:fixed;inset:0;overflow:hidden;background:var(--ui-ink);color:var(--ui-text);user-select:none;touch-action:none;overscroll-behavior:none;-webkit-touch-callout:none}
	.surface{position:absolute;top:50%;left:50%;transform-origin:center;overflow:hidden}
	.pad{position:absolute;inset:0 0 44px;display:grid;grid-template-columns:minmax(0,1fr) clamp(48px,7%,64px) minmax(0,1fr);padding:8px;gap:8px;box-sizing:border-box}.disabled{opacity:.4}
	.hand.menu{grid-template-rows:none;grid-auto-rows:1fr}.action:disabled{opacity:.4;cursor:default}.hand{display:grid;grid-template-rows:2fr 1fr 1fr;gap:8px;min-width:0;min-height:0}.left{grid-column:1}.hand.left:not(.menu){grid-template-rows:1fr}.right{grid-column:3}
	.action{width:100%;height:100%;min-height:0;border:4px solid var(--ui-line);background:#193946;color:var(--ui-text);font:inherit;font-size:clamp(20px,5dvh,36px);font-weight:bold;touch-action:none;-webkit-tap-highlight-color:transparent;cursor:pointer}
	.action.primary{font-size:clamp(28px,7dvh,48px)}.action.missile{border-color:var(--ui-gold);background:#564a2a;color:#ffe9a3}.action.flare{border-color:var(--ui-teal);background:#1c514f;color:#b5fff1}
	.action.pressed{background:var(--ui-gold);color:var(--ui-ink);border-color:#fff4d8;box-shadow:inset 0 0 0 6px var(--ui-ink)}
	.rail{grid-column:2;grid-row:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px}.utility{width:100%;min-height:48px;background:var(--ui-panel);color:var(--ui-text);border:2px solid var(--ui-line);font:inherit;font-size:24px;touch-action:none;cursor:pointer}
	.utility.front{min-height:72px;font-size:14px;line-height:1.4;word-break:normal;white-space:normal;padding:4px 2px}
	.nose{position:absolute;top:12px;color:var(--ui-teal);font-size:22px}.ready-light{position:absolute;bottom:16px;width:10px;height:10px;background:var(--ui-teal)}
	.sensitivity{position:absolute;bottom:0;left:0;right:0;height:44px;display:flex;align-items:center;justify-content:center;background:var(--ui-ink)}.sensitivity input{width:88%;height:32px;accent-color:var(--ui-teal);touch-action:none;cursor:pointer}.utility.return{font-size:12px;overflow-wrap:anywhere}
	.setup{position:absolute;inset:0 0 44px;background:#10232ce8;display:grid;place-items:center;padding:12px;box-sizing:border-box;overflow:auto}
	.setup-panel{padding:16px;display:grid;gap:12px;width:min(440px,85%);max-height:100%;overflow:auto;box-sizing:border-box}.setup h1{margin:0;font-size:18px;color:var(--ui-gold)}.setup p{margin:0;font-size:13px;overflow-wrap:anywhere}
</style>
