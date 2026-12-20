type Sample = Record<string, number>;

export function createFlightProfiler() {
	const enabled = new URLSearchParams(location.search).has('profile');
	const frames: Sample[] = [];
	const rtc: Sample[] = [];
	const limit = 1800;
	function record(collection: Sample[], sample: Sample) {
		if (!enabled) return;
		if (collection.length === limit) collection.shift();
		collection.push(sample);
	}
	const api = {
		frames,
		rtc,
		reset() { frames.length = 0; rtc.length = 0; },
		summary() {
			const result: Record<string, { median: number; p95: number; max: number }> = {};
			for (const key of new Set(frames.flatMap((frame) => Object.keys(frame)))) {
				const values = frames.map((frame) => frame[key]).filter(Number.isFinite).sort((a, b) => a - b);
				result[key] = {
					median: values[Math.floor(values.length / 2)],
					p95: values[Math.min(values.length - 1, Math.floor(values.length * 0.95))],
					max: values[values.length - 1]
				};
			}
			return result;
		}
	};
	if (enabled) (window as Window & { skyPerformance?: typeof api }).skyPerformance = api;
	return {
		enabled,
		frame(sample: Sample) { record(frames, sample); },
		dispose() {
			const target = window as Window & { skyPerformance?: typeof api };
			if (target.skyPerformance === api) delete target.skyPerformance;
		}
	};
}

export function recordMediaSample(sample: Sample) {
	const target = window as Window & { skyPerformance?: { rtc: Sample[] } };
	const samples = target.skyPerformance?.rtc;
	if (!samples) return;
	if (samples.length === 1800) samples.shift();
	samples.push(sample);
}
