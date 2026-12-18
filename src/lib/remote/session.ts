import type { FlightControls } from '../flight/input';
import { connectEmberModule, type ModuleEvent, type RemoteDescriptor } from './ember-sdk';

export const neutral: FlightControls = {
	pitch: 0, yaw: 0, roll: 0, throttle: 0, missile: false, torpedo: false, flare: false, gamepad: false
};

const descriptor: RemoteDescriptor = {
	version: 1, id: 'sky-blitz', title: 'Sky Blitz', layout: 'dual-stick', inputSettings: true,
	display: { mode: 'adaptive', scaling: 'fit', pixelated: true },
	controls: [
		{ id: 'up', label: '기수 내리기' }, { id: 'down', label: '기수 올리기' },
		{ id: 'left', label: '왼쪽 급선회' }, { id: 'right', label: '오른쪽 급선회' },
		{ id: 'x', label: '왼쪽 급선회' }, { id: 'y', label: '오른쪽 급선회' },
		{ id: 'leftX', label: '좌우 급선회' }, { id: 'leftY', label: '기수 내리기·올리기' }, { id: 'rightX', label: '급선회' },
		{ id: 'r1', label: '가속' }, { id: 'l1', label: '감속' },
		{ id: 'l2', label: '미사일' }, { id: 'r2', label: '어뢰' }, { id: 'b', label: '플레어' }, { id: 'start', label: '호스트 메뉴 복귀' }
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
type Viewport = { width: number; height: number; pixelRatio: number };
type PilotOutput = { stream: MediaStream; resize: (width: number, height: number) => void; close: () => void };
type HostRoom = {
	joinUrls: string[];
	context: { version: 1; serverOrigin: string; signalingPath: string };
	rtcConfiguration: RTCConfiguration;
};

type Peer = {
	id: string; pc: RTCPeerConnection; generation: number; role: 'player' | 'controller';
	slot: number; input: ReturnType<typeof readInput>; output?: PilotOutput; custom: boolean; viewerReady: boolean; restartPending?: boolean; offering?: boolean; timer?: ReturnType<typeof setTimeout>;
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
	let refreshed = 0;
	const buttons = new Map<string, string>();
	const axes = new Map<string, Map<string, number>>();
	function clear() { snapshot = undefined; refreshed = 0; buttons.clear(); axes.clear(); }
	return {
		clear,
		receive(raw: unknown, custom: boolean) {
			const data = parse(raw);
			if (!data) return;
			if (custom) {
				if (data.type !== 'state') return;
				snapshot = {
					...neutral, pitch: axis(data.pitch), yaw: axis(data.yaw), roll: axis(data.roll),
					throttle: axis(data.throttle), missile: data.missile === true, torpedo: data.torpedo === true, flare: data.flare === true
				};
				refreshed = performance.now();
				return;
			}
			if (data.type === 'releaseAll') clear();
			const source = typeof data.source === 'string' ? data.source.slice(0, 80) : '';
			if (typeof data.button === 'string' && buttonIds.has(data.button)) {
				const key = source + ':' + data.button;
				if (data.type === 'press' && buttons.size < 48) buttons.set(key, data.button);
				if (data.type === 'release') buttons.delete(key);
			}
			if (data.type === 'axis' && typeof data.axis === 'string' && ['leftX', 'leftY', 'rightX'].includes(data.axis)) {
				const sources = axes.get(data.axis) ?? new Map<string, number>();
				const value = axis(data.value);
				if (value === 0) sources.delete(source);
				else if (sources.has(source) || sources.size < 48) sources.set(source, value);
				axes.set(data.axis, sources);
			}
		},
		value(): FlightControls {
			if (snapshot) return performance.now() - refreshed < 500 ? snapshot : neutral;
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
				roll: pair('x', 'y') || -stick('rightX'), throttle: pair('r1', 'l1'),
				missile: down('l2'), torpedo: down('r2'), flare: down('b')
			};
		}
	};
}

function combined(a: FlightControls, b: FlightControls): FlightControls {
	return {
		...a, pitch: b.pitch || a.pitch, yaw: b.yaw || a.yaw, roll: b.roll || a.roll,
		throttle: b.throttle || a.throttle, missile: a.missile || b.missile, torpedo: a.torpedo || b.torpedo, flare: a.flare || b.flare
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

function link(base: string, mode: string, server: string, path: string, room: string, pair?: string) {
	const url = new URL(base);
	url.search = '';
	url.hash = '';
	url.searchParams.set('play', mode);
	url.searchParams.set('server', server);
	url.searchParams.set('room', room);
	url.searchParams.set('signal', path);
	if (pair) url.hash = pair;
	return url.href;
}

function emberOrigin(value: string) {
	const url = new URL(value);
	if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
		throw Error('유효한 Ember 서버 주소가 아닙니다.');
	}
	return url.origin;
}

export async function openSkyRoom(
	ember: EmberModule, base: string, addPilot: (slot: number, controls: () => FlightControls) => PilotOutput,
	onClose: (reason: string) => void
) {
	const roomId = randomCode(6);
	let mobileUrl: string;
	const queuedEvents: ModuleEvent[] = [];
	let dispatch = (event: ModuleEvent) => { queuedEvents.push(event); };
	const unsubscribe = ember.onEvent((event) => dispatch(event));
	let endpoint: { origin: string; path: string };
	let config: RTCConfiguration;
	try {
		const info = await ember.request<HostRoom>('open', { roomId, descriptor });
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
	const controllers = new Map<number, Peer>();
	const codes = new Map<number, { code: string; expires: number }>();
	const handlers = new Map<string, ReturnType<typeof setSignalHandler>>();
	let generation = 0;
	let closed = false;
	const send = (id: string, data: unknown) => ember.send(id, data);

	function drop(id: string) {
		const peer = peers.get(id);
		if (!peer) return;
		peers.delete(id);
		handlers.delete(id);
		clearTimeout(peer.timer);
		peer.input.clear();
		peer.pc.close();
		peer.output?.close();
		if (peer.role === 'controller') {
			if (controllers.get(peer.slot) === peer) controllers.delete(peer.slot);
		} else {
			codes.delete(peer.slot);
			const controller = controllers.get(peer.slot);
			if (controller) {
				send(controller.id, { type: 'room-closed', message: '연결된 PC가 나갔습니다.' });
				drop(controller.id);
			}
		}
	}

	function pairLink(slot: number) {
		const code = randomCode(16);
		codes.set(slot, { code, expires: Date.now() + 120000 });
		return link(base, 'controller', endpoint.origin, endpoint.path, roomId, code);
	}

	async function join(id: string, data: Packet) {
		if (peers.has(id)) return;
		const role = data.role === 'controller' ? 'controller' : 'player';
		const custom = data.client === 'sky-blitz';
		let slot: number | undefined;
		if (role === 'controller') {
			for (const [number, entry] of codes) {
				if (entry.code === data.code && entry.expires >= Date.now()) { slot = number; break; }
			}
			if (slot === undefined) throw Error('페어링 링크가 만료되었거나 이미 사용됐습니다.');
			codes.delete(slot);
			const previous = controllers.get(slot);
			if (previous) {
				send(previous.id, { type: 'room-closed', message: '새 컨트롤러가 연결됐습니다.' });
				drop(previous.id);
			}
		} else {
			slot = [1, 2, 3].find((value) => ![...peers.values()].some((peer) => peer.role === 'player' && peer.slot === value));
			if (slot === undefined) throw Error('플레이어 정원이 찼습니다.');
		}
		const pc = new RTCPeerConnection(config);
		const input = readInput();
		const playerSlot = slot;
		const peer: Peer = { id, pc, input, generation: ++generation, role, slot, custom, viewerReady: custom };
		peers.set(id, peer);
		handlers.set(id, setSignalHandler(pc));
		if (role === 'controller') controllers.set(slot, peer);
		else {
			peer.output = addPilot(slot, () => combined(input.value(), controllers.get(playerSlot)?.input.value() ?? neutral));
			resizePilot(peer.output, parse(data.viewport));
			for (const track of peer.output.stream.getTracks()) pc.addTransceiver(track, { direction: 'sendonly', streams: [peer.output.stream] });
		}
		const channel = pc.createDataChannel('input', custom ? { ordered: true } : { ordered: false, maxRetransmits: 0 });
		peer.timer = setTimeout(() => {
			send(id, { type: 'error', message: 'WebRTC 연결 시간이 초과됐습니다.' });
			drop(id);
		}, 18000);
		channel.onopen = () => clearTimeout(peer.timer);
		channel.onmessage = ({ data }) => { if (peer.viewerReady) input.receive(data, custom); };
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
		send(id, { type: 'joined', playerId: slot, generation: peer.generation, rtcConfiguration: config });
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
		if (data.type === 'remote-control') {
			const control = parse(data.control);
			if (control?.type === 'viewer-ready') peer.viewerReady = true;
			if (control?.type === 'viewport') resizePilot(peer.output, control);
		}
		if (data.type === 'signal' && data.generation === peer.generation) {
			const signal = parse(data.signal);
			if (signal) void handlers.get(id)?.(signal).then(() => restartIce(peer)).catch(() => drop(id));
		}
		if (data.type === 'pair-request' && peer.role === 'player' && peer.custom) {
			send(id, { type: 'pair-link', url: pairLink(peer.slot) });
		}
	}

	dispatch = receive;
	for (const event of queuedEvents.splice(0)) receive(event);
	if (closed) throw Error('Ember 방이 열리는 동안 연결이 종료됐습니다.');
	function release() {
		if (closed) return;
		closed = true;
		for (const id of peers.keys()) drop(id);
		codes.clear();
		unsubscribe();
	}

	async function close() {
		if (closed) return;
		release();
		await ember.request('close');
	}

	return {
		mobileUrl, serverOrigin: endpoint.origin, pcUrl: link(base, 'pc', endpoint.origin, endpoint.path, roomId),
		pairLink: () => pairLink(0), localControls: () => controllers.get(0)?.input.value() ?? neutral, close
	};
}

export function joinSkyRoom(options: {
	server: string; signalPath: string; room: string; role: 'pc' | 'controller'; code: string;
	read: () => FlightControls; status: (message: string, connected?: boolean) => void;
	stream: (stream: MediaStream) => void; pair: (url: string) => void;
}) {
	const server = emberOrigin(options.server);
	if (options.signalPath !== signalingPath || !/^[a-f0-9]{12}$/.test(options.room)) {
		throw Error('유효한 Ember Remote Play v1 초대가 아닙니다.');
	}
	const endpoint = new URL(options.signalPath, server);
	if (location.protocol === 'https:' && endpoint.protocol !== 'https:') {
		throw Error('HTTPS로 열린 Sky Blitz에서는 HTTPS Ember 서버 주소가 필요합니다.');
	}
	endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
	const ws = new WebSocket(endpoint);
	const pc = new RTCPeerConnection();
	const handleSignal = setSignalHandler(pc);
	let host = '';
	let viewport: Viewport | undefined;
	let generation = 0;
	let closed = false;
	let channel: RTCDataChannel | undefined;
	const send = (data: unknown) => {
		if (host && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'rp:data', to: host, data }));
	};
	const signal = (value: unknown) => send({ type: 'signal', generation, signal: value });
	const timer = window.setTimeout(() => failed('호스트 연결 시간이 초과됐습니다.'), 18000);
	const inputTimer = window.setInterval(() => {
		if (!closed && channel?.readyState === 'open' && channel.bufferedAmount < 4096) {
			channel.send(JSON.stringify({ type: 'state', ...(document.hidden ? neutral : options.read()) }));
		}
	}, 33);
	function close() {
		if (closed) return;
		closed = true;
		clearTimeout(timer);
		clearInterval(inputTimer);
		pc.close();
		if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'rp:leave' }));
		ws.close();
	}
	function failed(message: string) { if (!closed) options.status(message); close(); }
	ws.onopen = () => ws.send(JSON.stringify({ type: 'rp:join', roomId: options.room }));
	ws.onerror = () => failed('Ember에 연결할 수 없습니다. 주소와 HTTP/HTTPS 구성을 확인해 주세요.');
	ws.onclose = () => failed('Ember 연결이 종료됐습니다.');
	ws.onmessage = ({ data }) => {
		const event = parse(data);
		if (!event) return;
		if (event.type === 'rp:joined' && typeof event.hostId === 'string') {
			host = event.hostId;
			send({ type: 'join', client: 'sky-blitz', role: options.role === 'controller' ? 'controller' : 'player', code: options.code, viewport });
		}
		if (event.type === 'rp:error' || event.type === 'rp:closed') failed(String(event.message ?? '호스트 방이 닫혔습니다.'));
		if (event.type !== 'rp:data' || event.from !== host) return;
		const packet = parse(event.data);
		if (!packet) return;
		if (packet.type === 'joined' && typeof packet.generation === 'number') generation = packet.generation;
		if (packet.rtcConfiguration) {
			try { pc.setConfiguration(packet.rtcConfiguration as RTCConfiguration); }
			catch { failed('Ember ICE 설정이 유효하지 않습니다.'); return; }
		}
		if (packet.type === 'signal' && packet.generation === generation) {
			const value = parse(packet.signal);
			if (value) void handleSignal(value, signal).catch(() => failed('WebRTC 연결에 실패했습니다.'));
		}
		if (packet.type === 'pair-link' && typeof packet.url === 'string') options.pair(packet.url);
		if (packet.type === 'error' || packet.type === 'room-closed') failed(String(packet.message ?? '호스트 연결이 종료됐습니다.'));
	};
	pc.ontrack = (event) => options.stream(event.streams[0] ?? new MediaStream([event.track]));
	pc.onicecandidate = ({ candidate }) => { if (candidate) signal({ type: 'ice', candidate: candidate.toJSON() }); };
	pc.ondatachannel = (event) => {
		channel = event.channel;
		channel.onopen = () => { clearTimeout(timer); options.status('연결됨', true); };
		channel.onclose = () => failed('입력 연결이 종료됐습니다.');
	};
	pc.onconnectionstatechange = () => {
		if (pc.connectionState === 'failed') failed('WebRTC 연결이 끊겼습니다.');
	};
	return {
		setViewport(next: Viewport) {
			if (closed || options.role !== 'pc') return;
			if (viewport?.width === next.width && viewport.height === next.height && viewport.pixelRatio === next.pixelRatio) return;
			viewport = next;
			send({ type: 'remote-control', control: { type: 'viewport', ...next } });
		},
		requestPair: () => send({ type: 'pair-request' }),
		close
	};
}
