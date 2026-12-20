import { displayFps } from '../flight/display';
import { recordMediaSample } from '../flight/performance';
import type { FlightControls } from '../flight/input';
import { connectEmberModule, type ModuleEvent, type RemoteDescriptor } from './ember-sdk';

export const neutral: FlightControls = {
	pitch: 0, yaw: 0, roll: 0, throttle: 0, missile: false, torpedo: false, switchUnit: false, flare: false, gamepad: false
};

const descriptor: RemoteDescriptor = {
	version: 1, id: 'sky-blitz', title: 'Sky Blitz', layout: 'dual-stick', inputSettings: true, chat: true,
	display: { mode: 'adaptive', scaling: 'fit', pixelated: true },
	controls: [
		{ id: 'up', label: '기수 내리기' }, { id: 'down', label: '기수 올리기' },
		{ id: 'left', label: '왼쪽 급선회' }, { id: 'right', label: '오른쪽 급선회' },
		{ id: 'leftX', label: '좌우 급선회' }, { id: 'leftY', label: '기수 내리기·올리기' },
		{ id: 'r1', label: '가속' }, { id: 'l1', label: '감속' },
		{ id: 'l2', label: '미사일' }, { id: 'r2', label: '어뢰' }, { id: 'a', label: '아군 유닛 전환' }, { id: 'b', label: '플레어' }, { id: 'start', label: '호스트 메뉴 복귀' }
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
type PilotOutput = { stream: MediaStream; resize: (width: number, height: number) => void; close: () => void };
type HostRoom = {
	joinUrls: string[];
	context: { version: 1; serverOrigin: string; signalingPath: string };
	rtcConfiguration: RTCConfiguration;
};

type Peer = {
	id: string; pc: RTCPeerConnection; generation: number;
	slot: number; input: ReturnType<typeof readInput>; output?: PilotOutput; viewerReady: boolean; restartPending?: boolean; offering?: boolean; timer?: ReturnType<typeof setTimeout>;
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
	const buttons = new Map<string, string>();
	const axes = new Map<string, Map<string, number>>();
	function clear() { buttons.clear(); axes.clear(); }
	return {
		clear,
		receive(raw: unknown) {
			const data = parse(raw);
			if (!data) return;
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
		value(): FlightControls {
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

async function configureVideo(pc: RTCPeerConnection) {
	for (const sender of pc.getSenders()) {
		if (sender.track?.kind !== 'video') continue;
		const params = sender.getParameters();
		if (!params.encodings?.length) continue;
		params.degradationPreference = 'maintain-framerate';
		for (const encoding of params.encodings) {
			encoding.maxBitrate = 4_000_000;
			encoding.maxFramerate = displayFps;
			encoding.priority = 'high';
			encoding.networkPriority = 'high';
		}
		await sender.setParameters(params);
	}
}

export async function openSkyRoom(
	ember: EmberModule, addPilot: (slot: number, controls: () => FlightControls) => PilotOutput,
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
		if (!closed) send('*', { type: 'chat', ...record });
	}
	let sampling = false;
	const statsTimer = new URLSearchParams(location.search).has('profile') ? setInterval(async () => {
		if (sampling || closed) return;
		sampling = true;
		try {
			await Promise.all([...peers.values()].map(async (peer) => {
				try {
					const stats = await peer.pc.getStats();
					stats.forEach((row) => {
						if (row.type === 'outbound-rtp' && row.kind === 'video') recordMediaSample({
							at: performance.now(), slot: peer.slot, framesEncoded: row.framesEncoded ?? 0,
							totalEncodeTime: row.totalEncodeTime ?? 0, framesSent: row.framesSent ?? 0,
							bytesSent: row.bytesSent ?? 0, fps: row.framesPerSecond ?? 0,
							width: row.frameWidth ?? 0, height: row.frameHeight ?? 0,
							totalPacketSendDelaySeconds: row.totalPacketSendDelay ?? 0
						});
						if (row.type === 'candidate-pair' && row.state === 'succeeded' && row.nominated) recordMediaSample({
							at: performance.now(), slot: peer.slot, rttMs: (row.currentRoundTripTime ?? 0) * 1000
						});
					});
				} catch { /* A peer can close while a sample is pending. */ }
			}));
		} finally { sampling = false; }
	}, 1000) : undefined;

	function drop(id: string) {
		const peer = peers.get(id);
		if (!peer) return;
		peers.delete(id);
		handlers.delete(id);
		clearTimeout(peer.timer);
		peer.input.clear();
		chatTimes.delete(peer.slot);
		peer.pc.close();
		peer.output?.close();
	}

	async function join(id: string, data: Packet) {
		if (peers.has(id)) return;
		const slot = [1, 2, 3].find((value) => ![...peers.values()].some((peer) => peer.slot === value));
		if (slot === undefined) throw Error('플레이어 정원이 찼습니다.');
		const pc = new RTCPeerConnection(config);
		const input = readInput();
		const peer: Peer = { id, pc, input, generation: ++generation, slot, viewerReady: false };
		peers.set(id, peer);
		handlers.set(id, setSignalHandler(pc));
		peer.output = addPilot(slot, () => input.value());
		resizePilot(peer.output, parse(data.viewport));
		for (const track of peer.output.stream.getTracks()) {
			if (track.kind === 'video') track.contentHint = 'motion';
			pc.addTransceiver(track, { direction: 'sendonly', streams: [peer.output.stream] });
		}
		const channel = pc.createDataChannel('input', { ordered: false, maxRetransmits: 0 });
		peer.timer = setTimeout(() => {
			send(id, { type: 'error', message: 'WebRTC 연결 시간이 초과됐습니다.' });
			drop(id);
		}, 18000);
		channel.onopen = () => clearTimeout(peer.timer);
		channel.onmessage = ({ data }) => { if (peer.viewerReady) input.receive(data); };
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
				if (signal.type === 'answer') await configureVideo(peer.pc).catch((error) => console.warn('영상 송신 설정 적용 실패', error));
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
		clearInterval(statsTimer);
		for (const id of peers.keys()) drop(id);
		unsubscribe();
	}

	async function close() {
		if (closed) return;
		release();
		await ember.request('close');
	}

	return { inviteUrl: mobileUrl, serverOrigin: endpoint.origin, openChat: () => ember.chat.open(), close };
}
