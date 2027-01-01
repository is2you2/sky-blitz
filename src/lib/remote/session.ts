import type { HitKind } from './haptics';
import { readControllerMenu, type ControllerMenu, type ControllerCommand } from './controller-menu';
import { validAttitude, anchoredAttitude, horizontalAttitude, type Attitude } from '../flight/attitude';
import { mergeControls } from './controls';
import type { WorldState, SoundEvent } from './state-protocol';
import type { FlightControls } from '../flight/input';
import { connectEmberModule, type ModuleEvent, type RemoteDescriptor } from './ember-sdk';

export const neutral: FlightControls = {
	pitch: 0, yaw: 0, roll: 0, throttle: 0, missile: false, torpedo: false, switchUnit: false, flare: false, gamepad: false
};

const descriptor: RemoteDescriptor = {
	version: 1, id: 'sky-blitz', title: 'Sky Blitz', layout: 'dual-stick', inputSettings: true, chat: true,
	inputDefaults: {
		keys: { a: 'KeyV', b: 'KeyC', l2: 'KeyZ', r2: 'KeyX' }
	},
	display: { mode: 'adaptive', scaling: 'fit', pixelated: true },
	controls: [
		{ id: 'up', label: '기수 내리기' }, { id: 'down', label: '기수 올리기' },
		{ id: 'left', label: '왼쪽 급선회' }, { id: 'right', label: '오른쪽 급선회' },
		{ id: 'leftX', label: '좌우 급선회' }, { id: 'leftY', label: '기수 내리기·올리기' },
		{ id: 'l2', label: '미사일' }, { id: 'r2', label: '어뢰' }, { id: 'a', label: '아군 유닛 전환' }, { id: 'b', label: '플레어' }, { id: 'start', label: '메뉴' }
	]
};

type Packet = Record<string, unknown>;
type EmberModule = Awaited<ReturnType<typeof connectEmberModule>>;
const signalingPath = '/remote-play';
const buttonIds = new Set(descriptor.controls.map(({ id }) => id).filter((id) => id !== 'start'));

export async function prepareEmberModule(onEvent: (event: ModuleEvent) => void) {
	const ember = await connectEmberModule();
	let configurationUpdates = 0;
	ember.onEvent((event) => {
		if (event.type === 'input-configuration' && event.config) configurationUpdates++;
		onEvent(event);
	});
	try {
		await ember.request('describe', { descriptor });
		const previousUpdates = configurationUpdates;
		const { config } = await ember.input.get();
		if (previousUpdates === configurationUpdates) onEvent({ type: 'input-configuration', config });
		return ember;
	} catch (error) {
		ember.dispose();
		throw error;
	}
}
type CraftAttitude = {id:number;q:Attitude};
type PilotOutput = { attitude: () => CraftAttitude; snapshot: () => WorldState; resize: (width: number, height: number) => void; close: () => void };
type HostRoom = {
	joinUrls: string[];
	context: { version: 1; serverOrigin: string; signalingPath: string };
	rtcConfiguration: RTCConfiguration;
};

type Peer = {
	id: string; pc: RTCPeerConnection; generation: number;
	slot: number; controller: boolean; menu?: ControllerMenu; statusPacket?: string; anchor?: CraftAttitude; calibration?: number; controllerSequence?: number; controllerSentAt?: number; controllerForwarded?: string; pairingToken?: string; state?: RTCDataChannel; events?: RTCDataChannel; input: ReturnType<typeof readInput>; output?: PilotOutput; viewerReady: boolean; restartPending?: boolean; offering?: boolean; timer?: ReturnType<typeof setTimeout>;
};

function randomCode(bytes: number) {
	return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (v) => v.toString(16).padStart(2, '0')).join('');
}

function parse(data: unknown): Packet | undefined {
	try {
		const value = typeof data === 'string' ? JSON.parse(data) : data;
		return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
	} catch { return undefined; }
}

function resizePilot(output: PilotOutput | undefined, viewport: Packet | undefined) {
	if (!output || !viewport) return;
	const { width, height } = viewport;
	if (typeof width !== 'number' || typeof height !== 'number') return;
	if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1 || width > 32768 || height > 32768) return;
	output.resize(width, height);
}

function axis(value: unknown) {
	return typeof value === 'number' && Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
}

function readInput() {
	let snapshot: FlightControls | undefined;
	let lastSequence = -1;
	let receivedAt = 0;
	let actions = {missile:false,torpedo:false,flare:false,switchUnit:false};
	const pulses = new Set<keyof typeof actions>();
	const buttons = new Map<string, string>();
	const axes = new Map<string, Map<string, number>>();
	function clear() { snapshot = undefined; buttons.clear(); axes.clear(); pulses.clear(); actions={missile:false,torpedo:false,flare:false,switchUnit:false}; }
	return {
		clear,
		receive(raw: unknown) {
			const data = parse(raw);
			if (!data) return;
			if (data.type === 'actions') {
				const next = parse(data.controls);
				if (!next) return;
				for (const key of Object.keys(actions) as (keyof typeof actions)[]) {
					const pressed = next[key] === true;
					if (pressed && !actions[key]) pulses.add(key);
					actions[key] = pressed;
				}
				return;
			}
			if (data.type === 'input' && typeof data.sequence === 'number' && Number.isSafeInteger(data.sequence)) {
				const controls = parse(data.controls);
				if (!controls || data.sequence <= lastSequence) return;
				lastSequence = data.sequence;
				receivedAt = performance.now();
				snapshot = { ...neutral, pitch: axis(controls.pitch), yaw: axis(controls.yaw), roll: axis(controls.roll),
					throttle: axis(controls.throttle), attitude: validAttitude(controls.attitude), calibration: Number.isSafeInteger(controls.calibration) && Number(controls.calibration)>=0 ? Number(controls.calibration) : undefined, targetId: Number.isSafeInteger(controls.targetId) && Number(controls.targetId) >= 0 ? Number(controls.targetId) : undefined, missile: controls.missile === true, torpedo: controls.torpedo === true,
					flare: controls.flare === true, switchUnit: controls.switchUnit === true };
				return;
			}
			if (data.type === 'releaseAll') clear();
			const source = typeof data.source === 'string' ? data.source.slice(0, 80) : '';
			if (typeof data.button === 'string' && buttonIds.has(data.button)) {
				const key = source + ':' + data.button;
				if (data.type === 'press' && buttons.size < 48) buttons.set(key, data.button);
				if (data.type === 'release') buttons.delete(key);
			}
			if (data.type === 'axis' && typeof data.axis === 'string' && ['leftX', 'leftY'].includes(data.axis)) {
				const sources = axes.get(data.axis) ?? new Map<string, number>();
				const value = axis(data.value);
				if (value === 0) sources.delete(source);
				else if (sources.has(source) || sources.size < 48) sources.set(source, value);
				axes.set(data.axis, sources);
			}
		},
		value(consume = true): FlightControls {
			if (snapshot) {
				if (performance.now() - receivedAt >= 500) return neutral;
				const current = {...snapshot, ...actions};
				for (const action of pulses) current[action] = true;
				if(consume)pulses.clear();
				return current;
			}
			const down = (id: string) => [...buttons.values()].includes(id);
			const stick = (id: string) => {
				let strongest = 0;
				for (const value of axes.get(id)?.values() ?? []) {
					if (Math.abs(value) > Math.abs(strongest)) strongest = value;
				}
				return strongest;
			};
			const pair = (positive: string, negative: string) => Number(down(positive)) - Number(down(negative));
			return {
				...neutral, pitch: pair('up', 'down') || -stick('leftY'),
				yaw: pair('left', 'right') || -stick('leftX'),
				roll: 0, throttle: pair('r1', 'l1'),
				missile: down('l2'), torpedo: down('r2'), switchUnit: down('a'), flare: down('b')
			};
		}
	};
}

function setSignalHandler(pc: RTCPeerConnection) {
	const pending: RTCIceCandidateInit[] = [];
	let queue = Promise.resolve();
	return (signal: Packet, answer?: (sdp: RTCSessionDescriptionInit) => void) => {
		queue = queue.then(async () => {
			if (pc.signalingState === 'closed') return;
			if (signal.type === 'ice' && signal.candidate) {
				const candidate = signal.candidate as RTCIceCandidateInit;
				const remoteSdp = pc.remoteDescription?.sdp;
				const matches = !candidate.usernameFragment || remoteSdp?.split(/\r?\n/).includes('a=ice-ufrag:' + candidate.usernameFragment);
				if (remoteSdp && matches && pc.signalingState !== 'have-local-offer') await pc.addIceCandidate(candidate);
				else pending.push(candidate);
			} else if ((signal.type === 'offer' || signal.type === 'answer') && typeof signal.sdp === 'string') {
				await pc.setRemoteDescription({ type: signal.type, sdp: signal.sdp });
				const remoteLines = signal.sdp.split(/\r?\n/);
				for (const candidate of pending.splice(0)) {
					if (!candidate.usernameFragment || remoteLines.includes('a=ice-ufrag:' + candidate.usernameFragment)) {
						await pc.addIceCandidate(candidate);
					}
				}
				if (signal.type === 'offer' && answer) {
					await pc.setLocalDescription(await pc.createAnswer());
					answer(pc.localDescription!.toJSON());
				}
			}
		});
		return queue;
	};
}

function emberOrigin(value: string) {
	const url = new URL(value);
	if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
		throw Error('유효한 Ember 서버 주소가 아닙니다.');
	}
	return url.origin;
}

export async function openSkyRoom(
	ember: EmberModule, addPilot: (slot: number, controls: () => FlightControls) => PilotOutput,
	onClose: (reason: string) => void,
	subscribeSound: (listener: (event: SoundEvent) => void) => () => void,
	setController: (read: () => FlightControls) => void,
	localAttitude: () => CraftAttitude,
	getControllerMenu: () => ControllerMenu,
	controllerCommand: (action: ControllerCommand) => void,
	subscribeHit: (listener: (kind: HitKind, slot: number) => void) => () => void
) {
	const roomId = randomCode(6);
	let mobileUrl: string;
	const queuedEvents: ModuleEvent[] = [];
	let dispatch = (event: ModuleEvent) => { queuedEvents.push(event); };
	const unsubscribe = ember.onEvent((event) => dispatch(event));
	let endpoint: { origin: string; path: string };
	let config: RTCConfiguration;
	try {
		const participant = new URL(location.href);
		participant.search = '';
		participant.searchParams.set('play', 'participant');
		const info = await ember.request<HostRoom>('open-local', { roomId, descriptor, url: participant.href });
		const context = info?.context;
		if (context?.version !== 1 || context.signalingPath !== signalingPath || !info.joinUrls?.[0]) {
			throw Error('Ember Remote Play v1 서버 정보를 확인할 수 없습니다.');
		}
		mobileUrl = info.joinUrls[0];
		emberOrigin(mobileUrl);
		endpoint = {
			origin: emberOrigin(new URL(mobileUrl).searchParams.get('server') ?? context.serverOrigin),
			path: context.signalingPath
		};
		if (!Array.isArray(info.rtcConfiguration?.iceServers)) throw Error('Ember ICE 설정을 확인할 수 없습니다.');
		config = info.rtcConfiguration;
	} catch (error) {
		unsubscribe();
		await ember.request('close').catch(() => {});
		throw error;
	}

	const peers = new Map<string, Peer>();
	const hostPairingToken = randomCode(16);
	const controllerFor = (slot: number) => [...peers.values()].find(peer=>peer.controller && peer.slot===slot);
	function controllerValue(slot:number,consume=true): FlightControls {
		const controller=controllerFor(slot);
		if(!controller)return neutral;
		const controls=controller.input.value(consume);
		if(!controls.attitude)return controls;
		const craft=slot===0?localAttitude():[...peers.values()].find(peer=>!peer.controller&&peer.slot===slot)?.output?.attitude();
		if(!craft)return neutral;
		if(!controller.anchor||controller.anchor.id!==craft.id||controller.calibration!==controls.calibration) {
			controller.anchor={id:craft.id,q:horizontalAttitude(craft.q)};controller.calibration=controls.calibration;
		}
		return {...controls,attitude:anchoredAttitude(controller.anchor.q,controls.attitude)};
	}
	setController(()=>controllerValue(0));
	function controllerUrl(token: string) {
		const invite=new URL(mobileUrl);
		const page=new URL(invite.searchParams.get('participant')!);
		page.searchParams.set('play','controller');
		page.searchParams.set('pair',token);
		invite.searchParams.set('participant',page.href);
		return invite.href;
	}
	const handlers = new Map<string, ReturnType<typeof setSignalHandler>>();
	let generation = 0;
	let closed = false;
	const send = (id: string, data: unknown) => ember.send(id, data);
	const chatTimes = new Map<number, number[]>();
	async function publishChat(slot: number, text: unknown, name?: unknown) {
		if (typeof text !== 'string' || !text.trim() || text.length > 1000) return;
		const now = Date.now();
		const recent = (chatTimes.get(slot) ?? []).filter((at) => now - at < 10000);
		if (recent.length >= 5) return;
		recent.push(now);
		chatTimes.set(slot, recent);
		const record = { from: slot, text: text.trim(), timestamp: new Date(now).toISOString(),
			...(typeof name === 'string' && name.trim() ? { name: name.trim().slice(0, 80) } : {}) };
		await ember.chat.publish(record);
		if (!closed) for (const peer of peers.values()) {
			if (peer.events?.readyState === 'open') peer.events.send(JSON.stringify({type:'chat', ...record}));
		}
	}
	const stateTimer = setInterval(() => {
		for (const peer of peers.values()) {
			if(peer.controller) {
				const owner=[...peers.values()].find(owner=>!owner.controller&&owner.slot===peer.slot);
				const menu=peer.slot===0?getControllerMenu():owner?.menu;
				const packet=JSON.stringify({type:'controller-status',slot:peer.slot,menu});
				if(peer.events?.readyState==='open' && peer.events.bufferedAmount<8192 && (peer.statusPacket!==packet || performance.now()-(peer.controllerSentAt??0)>1000)) {
					peer.events.send(packet);peer.controllerSentAt=performance.now();peer.statusPacket=packet;
				}
				continue;
			}
			const controller=controllerFor(peer.slot);
			if((controller || peer.controllerForwarded) && peer.state?.readyState==='open' && peer.state.bufferedAmount<4096) {
				const controls=controllerValue(peer.slot,false);
				const encoded=JSON.stringify(controls);
				if(encoded!==peer.controllerForwarded || performance.now()-(peer.controllerSentAt??0)>=100) {
					peer.controllerSequence=(peer.controllerSequence??0)+1;
					peer.state.send(JSON.stringify({type:'controller-input',sequence:peer.controllerSequence,controls}));
					peer.controllerForwarded=controller?encoded:undefined;peer.controllerSentAt=performance.now();
				}
			}
			if (!peer.viewerReady || peer.state?.readyState !== 'open' || peer.state.bufferedAmount > 32768) continue;
			const snapshot = peer.output?.snapshot();
			if (snapshot) peer.state.send(JSON.stringify(snapshot));
		}
	}, 50);
	const detachHit = subscribeHit((kind,slot) => {
		for (const peer of peers.values()) if (peer.slot === slot && peer.events?.readyState === 'open' && peer.events.bufferedAmount < 8192) peer.events.send(JSON.stringify({type:'hit',kind}));
	});
	const detachSound = subscribeSound((event) => {
		for (const peer of peers.values()) {
			if (!peer.controller && peer.events?.readyState === 'open' && peer.events.bufferedAmount < 65536) peer.events.send(JSON.stringify(event));
		}
	});

	function drop(id: string) {
		const peer = peers.get(id);
		if (!peer) return;
		peers.delete(id);
		handlers.delete(id);
		clearTimeout(peer.timer);
		peer.input.clear();
		if (!peer.controller) {
			chatTimes.delete(peer.slot);
			for(const other of peers.values()) if(other.controller && other.slot===peer.slot) drop(other.id);
		}
		peer.pc.close();
		peer.output?.close();
	}

	async function join(id: string, data: Packet) {
		if (peers.has(id)) return;
		const controller = data.client === 'sky-controller';
		if (!controller && data.client !== 'sky-state') throw Error('Sky Blitz의 플레이어 초대 링크로 접속해 주세요.');
		let slot: number | undefined;
		if(controller) {
			if(data.pair===hostPairingToken) slot=0;
			else slot=[...peers.values()].find(peer=>!peer.controller && peer.pairingToken===data.pair)?.slot;
			if(slot===undefined)throw Error('컨트롤러 연결 링크가 만료되었거나 잘못되었습니다.');
			if(controllerFor(slot))throw Error('이미 휴대폰 컨트롤러가 연결되어 있습니다.');
		} else slot = [1, 2, 3].find(value=>![...peers.values()].some(peer=>!peer.controller && peer.slot===value));
		if (slot === undefined) throw Error('플레이어 정원이 찼습니다.');
		const pc = new RTCPeerConnection(config);
		const input = readInput();
		const peer: Peer = { id, pc, input, generation: ++generation, slot, controller, pairingToken: controller ? undefined : randomCode(16), viewerReady: false };
		peers.set(id, peer);
		handlers.set(id, setSignalHandler(pc));
		if(!controller) peer.output = addPilot(slot, () => mergeControls(input.value(),controllerValue(peer.slot)));
		resizePilot(peer.output, parse(data.viewport));
		const channel = pc.createDataChannel('state', { ordered: false, maxRetransmits: 0 });
		const events = pc.createDataChannel('events', { ordered: true });
		peer.state = channel;
		peer.events = events;
		events.onmessage = ({ data: raw }) => {
			if (typeof raw !== 'string' || raw.length > 4096) return;
			const message = parse(raw);
			if (message?.type === 'actions') input.receive(raw);
			if (message?.type === 'controller-menu' && !peer.controller) peer.menu=readControllerMenu(message.menu);
			if (message?.type === 'controller-command' && peer.controller) {
				const owner=[...peers.values()].find(owner=>!owner.controller&&owner.slot===peer.slot);
				const menu=peer.slot===0?getControllerMenu():owner?.menu;
				const action=menu?.actions.find(action=>action.id===message.action&&!action.disabled);
				if(action){
					if(peer.slot===0)controllerCommand(action.id);
					else if(owner?.events?.readyState==='open')owner.events.send(JSON.stringify({type:'controller-command',action:action.id}));
				}
			}
			if (message?.type === 'chat') void publishChat(peer.slot, message.text, message.name).catch(() => {});
		};
		peer.timer = setTimeout(() => {
			send(id, { type: 'error', message: 'WebRTC 연결 시간이 초과됐습니다.' });
			drop(id);
		}, 18000);
		channel.onopen = () => clearTimeout(peer.timer);
		channel.onmessage = ({ data }) => { if (peer.viewerReady && typeof data === 'string' && data.length <= 2048) input.receive(data); };
		channel.onclose = () => drop(id);
		pc.onconnectionstatechange = () => {
			if (pc.connectionState === 'disconnected') {
				clearTimeout(peer.timer);
				input.clear();
				peer.timer = setTimeout(() => drop(id), 5000);
			}
			if (pc.connectionState === 'connected' && channel.readyState === 'open') clearTimeout(peer.timer);
			if (pc.connectionState === 'failed' || pc.connectionState === 'closed') drop(id);
		};
		const signal = (message: unknown) => send(id, { type: 'signal', generation: peer.generation, signal: message });
		pc.onicecandidate = ({ candidate }) => { if (candidate) signal({ type: 'ice', candidate: candidate.toJSON() }); };
		send(id, { type: 'joined', playerId: slot, generation: peer.generation, rtcConfiguration: config, controllerUrl: peer.pairingToken ? controllerUrl(peer.pairingToken) : undefined });
		peer.offering = true;
		try {
			await pc.setLocalDescription(await pc.createOffer());
			signal(pc.localDescription!.toJSON());
		} finally { peer.offering = false; }
	}

	async function restartIce(peer: Peer) {
		if (!peer.restartPending || peer.offering || peer.pc.signalingState !== 'stable') return;
		peer.restartPending = false;
		peer.offering = true;
		try {
			peer.pc.setConfiguration(config);
			send(peer.id, { type: 'rtc-settings', rtcConfiguration: config });
			await peer.pc.setLocalDescription(await peer.pc.createOffer({ iceRestart: true }));
			send(peer.id, { type: 'signal', generation: peer.generation, signal: peer.pc.localDescription!.toJSON() });
		} catch {
			send(peer.id, { type: 'error', message: 'Ember ICE 설정 변경을 적용하지 못했습니다.' });
			drop(peer.id);
		} finally {
			peer.offering = false;
		}
	}

	function receive(event: ModuleEvent) {
		if (closed) return;
		if (event.type === 'chat-send') void publishChat(0, event.text, event.name).catch(() => {});
		if (event.type === 'configuration' && event.rtcConfiguration) {
			config = event.rtcConfiguration;
			for (const peer of peers.values()) {
				peer.restartPending = true;
				void restartIce(peer);
			}
		}
		if (event.type === 'rp:closed') { release(); onClose(event.reason ?? 'Ember 방이 닫혔습니다.'); }
		if (event.type === 'rp:peer-left' && event.peerId) drop(event.peerId);
		const id = event.from;
		const data = parse(event.data);
		if (event.type !== 'rp:data' || !id || !data) return;
		if (data.type === 'join') void join(id, data).catch((error) => {
			drop(id);
			send(id, { type: 'error', message: error instanceof Error ? error.message : String(error) });
		});
		const peer = peers.get(id);
		if (!peer) return;
		if (data.type === 'chat') void publishChat(peer.slot, data.text, data.name).catch(() => {});
		if (data.type === 'remote-control') {
			const control = parse(data.control);
			if (control?.type === 'viewer-ready') peer.viewerReady = true;
			if (control?.type === 'viewport') resizePilot(peer.output, control);
		}
		if (data.type === 'signal' && data.generation === peer.generation) {
			const signal = parse(data.signal);
			if (signal) void handlers.get(id)?.(signal).then(async () => {
				await restartIce(peer);
			}).catch(() => drop(id));
		}

	}

	dispatch = receive;
	for (const event of queuedEvents.splice(0)) receive(event);
	if (closed) throw Error('Ember 방이 열리는 동안 연결이 종료됐습니다.');
	function release() {
		if (closed) return;
		closed = true;
		clearInterval(stateTimer);
		detachSound();detachHit();
		setController(()=>neutral);
		for (const id of peers.keys()) drop(id);
		unsubscribe();
	}

	async function close() {
		if (closed) return;
		release();
		await ember.request('close');
	}

	return { inviteUrl: mobileUrl, controllerUrl: controllerUrl(hostPairingToken), serverOrigin: endpoint.origin, openChat: () => ember.chat.open(), close };
}

export async function joinStateRoom(ember: EmberModule, options: {
	controllerToken?: string;
	menu?: () => ControllerMenu;
	onMenu?: (menu: ControllerMenu) => void;
	onCommand?: (action: ControllerCommand) => void;
	paired?: (url: string) => void;
	controllerInput?: (controls: FlightControls) => void;
	read: () => FlightControls;
	world: (state: WorldState) => void;
	sound: (event: SoundEvent, slot: number) => void;
	hit?: (kind: HitKind) => void;
	status: (text: string, connected: boolean) => void;
	chat: (message: {from: number; text: string; timestamp: string; name?: string}) => void;
}) {
	const pc = new RTCPeerConnection();
	const signalHandler = setSignalHandler(pc);
	let host = '', generation = 0, slot = 0, inputSequence = 0, controllerSequence = -1;
	let state: RTCDataChannel | undefined, events: RTCDataChannel | undefined;
	let closed = false, lastWorldAt = performance.now();
	let lastMenu='',lastMenuAt=0;
	let lastActions = '';
	let lastInput = '', lastInputAt = 0;
	const send = (data: unknown) => {
		if (host && !closed) ember.send(host,data);
	};
	const viewport = () => ({width:innerWidth,height:innerHeight,pixelRatio:devicePixelRatio});
	const signal = (value: unknown) => send({type:'signal',generation,signal:value});
	const timer = setInterval(() => {
		if (closed) return;
if(options.menu && events?.readyState==='open' && events.bufferedAmount<8192){
			const encoded=JSON.stringify(options.menu());
			if(encoded!==lastMenu||performance.now()-lastMenuAt>1000){events.send(JSON.stringify({type:'controller-menu',menu:JSON.parse(encoded)}));lastMenu=encoded;lastMenuAt=performance.now();}
		}
		const controls = document.hidden ? neutral : options.read();
		const encoded = JSON.stringify(controls);
		const now = performance.now();
		if (state?.readyState === 'open' && state.bufferedAmount < 4096 && (encoded !== lastInput || now - lastInputAt >= 100)) {
			state.send(JSON.stringify({type:'input',sequence:++inputSequence,controls}));
			lastInput = encoded;
			lastInputAt = now;
		}
		const actions = JSON.stringify([controls.missile,controls.torpedo,controls.flare,controls.switchUnit]);
		if (events?.readyState === 'open' && actions !== lastActions) {
			events.send(JSON.stringify({type:'actions',controls}));
			lastActions = actions;
		}
		if (performance.now() - lastWorldAt > 5000) options.status('호스트 상태 수신 대기 중', false);
	}, 1000 / 60);
	const resize = () => send({type:'remote-control',control:{type:'viewport',...viewport()}});
	window.addEventListener('resize',resize);
	function receive(message: ModuleEvent) {
		if (closed) return;
		if (message.type === 'chat-send') {
			if (events?.readyState === 'open') events.send(JSON.stringify({type:'chat',text:message.text,name:message.name}));
			return;
		}
		if (message.type === 'rp:closed' || message.type === 'rp:error') {
			fail(String(message.reason ?? message.message ?? '방이 닫혔습니다.'));
			return;
		}
		if (message.type !== 'rp:data' || message.from !== host) return;
		const packet = parse(message.data);
		if (!packet) return;
		if (packet.type === 'error' || packet.type === 'room-closed') {
			options.status(String(packet.message ?? '연결이 종료됐습니다.'),false);
			close();
			return;
		}
		if (packet.type === 'joined') {
			if(typeof packet.controllerUrl==='string') options.paired?.(packet.controllerUrl);
			generation = Number(packet.generation);
			slot = Number(packet.playerId);
		}
		if (packet.rtcConfiguration) pc.setConfiguration(packet.rtcConfiguration as RTCConfiguration);
		if (packet.type === 'signal' && packet.generation === generation) {
			const value = parse(packet.signal);
			if (value) void signalHandler(value,signal).catch(() => fail('데이터 연결에 실패했습니다.'));
		}
	}
	pc.onicecandidate = ({candidate}) => { if (candidate) signal({type:'ice',candidate:candidate.toJSON()}); };
	pc.ondatachannel = ({channel}) => {
		if (channel.label === 'state') state = channel;
		if (channel.label === 'events') events = channel;
		channel.onopen = () => {
			if (state?.readyState === 'open' && events?.readyState === 'open') {
				send({type:'remote-control',control:{type:'viewer-ready'}});
				resize();
			}
		};
		channel.onmessage = ({data}) => {
			const packet = parse(data);
			if (!packet) return;
			if (packet.type === 'world' && packet.version === 1 && Array.isArray(packet.visuals)) {
				lastWorldAt = performance.now();
				options.world(packet as unknown as WorldState);
				options.status('연결됨',true);
			}
			if (packet.type === 'controller-status' && options.controllerToken) {
				lastWorldAt=performance.now();options.status('PC 컨트롤러 연결됨',true);
				const menu=readControllerMenu(packet.menu);if(menu)options.onMenu?.(menu);
			}
			if(packet.type==='controller-command'){const action=options.menu?.().actions.find(action=>action.id===packet.action&&!action.disabled);if(action)options.onCommand?.(action.id);}
			if (packet.type === 'controller-input' && Number.isSafeInteger(packet.sequence) && Number(packet.sequence)>controllerSequence) {
				controllerSequence=Number(packet.sequence);
				const controls=parse(packet.controls);
				options.controllerInput?.({...neutral,...controls,attitude:validAttitude(controls?.attitude)} as FlightControls);
			}
			if (packet.type === 'hit' && (packet.kind === 'gun' || packet.kind === 'missile')) options.hit?.(packet.kind);
			if (packet.type === 'sound') options.sound(packet as unknown as SoundEvent,slot);
			if (packet.type === 'chat') options.chat(packet as unknown as {from:number;text:string;timestamp:string});
		};
		channel.onclose = () => { if (!closed) fail('데이터 연결이 종료됐습니다.'); };
	};
	pc.onconnectionstatechange = () => {
		if (pc.connectionState === 'failed') fail('연결이 끊어졌습니다.');
	};
	function fail(text: string) { options.status(text,false); close(); }
	function close() {
		if (closed) return;
		closed = true;
		clearInterval(timer);
		window.removeEventListener('resize',resize);
		pc.close();
		detach();
		void ember.request('close').catch(() => {});
	}
	// Subscribe before join: the parent can forward room events before the request resolves.
	const queued: ModuleEvent[] = [];
	const detach = ember.onEvent(event => { if (!host) queued.push(event); else receive(event); });
	try {
		const joined = await ember.request<{hostId:string;rtcConfiguration:RTCConfiguration}>('join');
		if (!joined.hostId || !Array.isArray(joined.rtcConfiguration?.iceServers)) throw Error('Ember 참가 정보를 확인할 수 없습니다.');
		host = joined.hostId;
		pc.setConfiguration(joined.rtcConfiguration);
		send({type:'join',client:options.controllerToken?'sky-controller':'sky-state',pair:options.controllerToken,viewport:viewport()});
		for (const event of queued.splice(0)) receive(event);
		if (closed) throw Error('Ember 방 연결이 종료됐습니다.');
	} catch (error) { close(); throw error; }
	return { close, command(action: ControllerCommand) { if(events?.readyState==='open' && events.bufferedAmount<8192)events.send(JSON.stringify({type:'controller-command',action})); } };
}
