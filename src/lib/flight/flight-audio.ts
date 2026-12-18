import type { Vector3 } from 'three';

type Effect = 'gun' | 'missile' | 'warning' | 'lockConfirmed' | 'lowAltitude' | 'flare' | 'missileHit' | 'waterImpact' | 'groundImpact';
const durationByEffect: Record<Effect, number> = {
	gun: 0.095, missile: 0.55, warning: 0.625, lockConfirmed: 0.18, lowAltitude: 0.14,
	flare: 0.24, missileHit: 0.38, waterImpact: 0.72, groundImpact: 0.49
};
const volumeByEffect: Record<Effect, number> = {
	gun: 0.11, missile: 0.32, warning: 0.13, lockConfirmed: 0.1, lowAltitude: 0.2,
	flare: 0.22, missileHit: 0.34, waterImpact: 0.4, groundImpact: 0.44
};
const lowAltitudeFrequency = 440; // A4
const warningRate = 8;
const warningFrequency = 440 * 2 ** (14 / 12); // B5
const lockFrequency = 440 * 2 ** (13 / 12); // A♯5
const lockPulseLength = 0.06;
const lockPulseSpacing = 0.09;
type Listener = { position: Vector3; output: AudioNode };

export function createFlightAudio(localPosition: Vector3) {
	let context: AudioContext | undefined;
	const listeners = new Map<number, Listener>();
	const samples = new Map<Effect, AudioBuffer>();

	function getContext() {
		if (!context && typeof AudioContext !== 'undefined') {
			try {
				context = new AudioContext();
				listeners.set(0, { position: localPosition, output: context.destination });
			} catch { return undefined; }
		}
		return context;
	}

	function sample(ctx: AudioContext, effect: Effect) {
		const existing = samples.get(effect);
		if (existing) return existing;
		const duration = durationByEffect[effect];
		const wave = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * duration), ctx.sampleRate);
		const data = wave.getChannelData(0);
		let noise = 0;
		for (let index = 0; index < data.length; index++) {
			const t = index / ctx.sampleRate;
			const envelope = (1 - t / duration) ** 2;
			const white = Math.random() * 2 - 1;
			noise = noise * 0.88 + white * 0.12;
			if (effect === 'gun') {
				data[index] = (white * 0.52 + Math.sin(t * Math.PI * 2 * 83) * 0.35) * envelope;
			} else if (effect === 'missile') {
				data[index] = (noise * 1.25 + Math.sin(Math.PI * 2 * (t * 180 + t * t * 125)) * 0.24) * envelope;
			} else if (effect === 'flare') {
				data[index] = (white * 0.34 + noise * 0.4 + Math.sin(Math.PI * 2 * (t * 930 - t * t * 920)) * 0.15) * envelope;
			} else if (effect === 'missileHit') {
				data[index] = (noise * 1.6 + Math.sin(Math.PI * 2 * (t * 96 - t * t * 90)) * 0.55) * envelope;
			} else if (effect === 'waterImpact') {
				const spray = Math.exp(-4 * t) * Math.min(t * 27, 1);
				data[index] = (white * 0.4 + noise * 0.8) * spray * envelope
					+ Math.sin(Math.PI * 2 * (54 * t - 17 * t * t)) * Math.exp(-14 * t) * 0.38;
			} else if (effect === 'groundImpact') {
				const thud = Math.sin(Math.PI * 2 * (68 * t - 35 * t * t)) * Math.exp(-12 * t);
				const scrape = noise * 1.2 * envelope * (0.74 + 0.26 * Math.sin(t * 66));
				data[index] = thud * 0.75 + scrape + white * Math.exp(-45 * t) * 0.25;
			} else if (effect === 'lockConfirmed') {
				const pulse = t < lockPulseSpacing ? t : t - lockPulseSpacing;
				const gate = Math.max(0, Math.min(1, pulse / 0.004, (lockPulseLength - pulse) / 0.01));
				data[index] = Math.sin(2 * Math.PI * lockFrequency * pulse) * gate;
			} else if (effect === 'lowAltitude') {
				const gate = Math.max(0, Math.min(1, t / 0.008, (duration - t) / 0.025));
				data[index] = Math.sin(2 * Math.PI * lowAltitudeFrequency * t) * gate;
			} else {
				const pulse = t % (1 / warningRate);
				const gate = Math.min(1, pulse / 0.007) * Math.max(0, Math.min(1, (0.042 - pulse) / 0.018));
				data[index] = (2 / Math.PI) * Math.asin(Math.sin(pulse * Math.PI * 2 * warningFrequency)) * gate * 0.58;
			}
		}
		samples.set(effect, wave);
		return wave;
	}

	function play(effect: Effect, position?: Vector3, slot?: number, intensity = 1) {
		const ctx = context;
		if (ctx?.state !== 'running') return;
		const routes = [...listeners].flatMap(([id, listener]) => {
			if (slot !== undefined && slot !== id) return [];
			const distance = position ? listener.position.distanceTo(position) : 0;
			const volume = Math.max(0, 1 - distance / 420) * volumeByEffect[effect] * intensity;
			return volume > 0 ? [{ listener, volume }] : [];
		});
		if (!routes.length) return;
		const source = ctx.createBufferSource();
		source.buffer = sample(ctx, effect);
		const gains = routes.map(({ listener, volume }) => {
			const gain = ctx.createGain();
			gain.gain.value = volume;
			source.connect(gain);
			gain.connect(listener.output);
			return gain;
		});
		source.onended = () => {
			source.disconnect();
			for (const gain of gains) gain.disconnect();
		};
		source.start();
	}

	return {
		unlock() { void getContext()?.resume().catch(() => {}); },
		play,
		addRemote(slot: number, position: Vector3, stream: MediaStream) {
			const destination = getContext()?.createMediaStreamDestination();
			if (!destination) return;
			listeners.set(slot, { position, output: destination });
			for (const track of destination.stream.getAudioTracks()) stream.addTrack(track);
		},
		setPosition(slot: number, position: Vector3) {
			const listener = listeners.get(slot);
			if (listener) listener.position = position;
		},
		removeRemote(slot: number) { listeners.delete(slot); },
		dispose() { listeners.clear(); void context?.close().catch(() => {}); }
	};
}
