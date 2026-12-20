function deadZone(value = 0) {
	const threshold = 0.16;
	return Math.sign(value) * Math.max(0, (Math.abs(value) - threshold) / (1 - threshold));
}

export type FlightBindings = {
	keys: Record<string, string>;
	pads: Record<string, number>;
	axes: Record<string, number>;
	padIndex: number;
};

const flightButtons = ['up', 'down', 'left', 'right', 'r1', 'l1', 'l2', 'r2', 'b', 'a', 'start'];

function connectedGamepads(index: number, allowNonstandard: boolean) {
	if (!document.hasFocus() || document.hidden) return [];
	try {
		return Array.from(navigator.getGamepads?.() ?? []).filter(
			(pad): pad is Gamepad => Boolean(pad?.connected && (index < 0 || pad.index === index)
				&& (allowNonstandard || pad.mapping === 'standard'))
		);
	} catch {
		return [];
	}
}

export function bindFlightInput(restart: () => void) {
	const keys = new Set<string>();
	const bindings = new Set([
		'KeyW', 'KeyS', 'ArrowUp', 'ArrowDown', 'KeyA', 'KeyD', 'ArrowLeft', 'ArrowRight',
		'KeyR', 'KeyZ', 'KeyX', 'KeyC', 'KeyV'
	]);
	let restartPressed = false;
	let configuration: FlightBindings | undefined;
	let suspended = false;
	const idle = { pitch: 0, yaw: 0, roll: 0, throttle: 0, missile: false, torpedo: false, switchUnit: false, flare: false, gamepad: false };

	function menuKey() {
		return configuration ? configuration.keys.start : 'KeyR';
	}

	function keyDown(event: KeyboardEvent) {
		if (suspended || document.hidden || event.defaultPrevented || event.isComposing) return;
		if (event.target instanceof HTMLElement && event.target.closest('button, input, textarea, select, [contenteditable]')) return;
		const mapped = configuration ? flightButtons.some((id) => configuration?.keys[id] === event.code) : bindings.has(event.code);
		if (!mapped) return;
		event.preventDefault();
		keys.add(event.code);
		if (event.code === menuKey() && !event.repeat) restart();
	}

	function keyUp(event: KeyboardEvent) {
		keys.delete(event.code);
	}

	function clear() {
		keys.clear();
	}

	window.addEventListener('keydown', keyDown);
	window.addEventListener('keyup', keyUp);
	window.addEventListener('blur', clear);
	document.addEventListener('visibilitychange', clear);

	return {
		read() {
			if (suspended) return idle;
			const pads = connectedGamepads(configuration?.padIndex ?? -1, Boolean(configuration));
			if (!configuration) pads.splice(1);
			const button = (index: number | undefined) =>
				index === undefined ? 0 : Math.max(0, ...pads.map((pad) => pad.buttons[index]?.value ?? 0));
			const mappedButton = (id: string, fallback: number) => button(configuration ? configuration.pads[id] : fallback);
			const mappedAxis = (id: string, fallback: number) => {
				const index = configuration ? configuration.axes[id] : fallback;
				if (index === undefined) return 0;
				let strongest = 0;
				for (const pad of pads) {
					const value = pad.axes[index] ?? 0;
					if (Math.abs(value) > Math.abs(strongest)) strongest = value;
				}
				return deadZone(strongest);
			};
			const key = (id: string, fallback: string) => keys.has(configuration ? configuration.keys[id] : fallback);
			const digital = (id: string, fallback: string) =>
				key(id, fallback) || Boolean(configuration && button(configuration.pads[id]) > 0.5);
			const pitchUp = digital('up', 'KeyW') || (!configuration && keys.has('ArrowUp'));
			const pitchDown = digital('down', 'KeyS') || (!configuration && keys.has('ArrowDown'));
			const wantsRestart = (configuration ? button(configuration.pads.start) : button(9)) > 0.5;
			if (wantsRestart && !restartPressed) restart();
			restartPressed = wantsRestart;

			return {
				pitch: (Number(pitchUp) - Number(pitchDown)) || -mappedAxis('leftY', 1),
				yaw: (Number(digital('left', 'ArrowLeft')) - Number(digital('right', 'ArrowRight'))) || -mappedAxis('leftX', 0),
				roll: 0,
				throttle: (Number(key('r1', 'KeyD')) - Number(key('l1', 'KeyA'))) || mappedButton('r1', 5) - mappedButton('l1', 4),
				missile: key('l2', 'KeyZ') || mappedButton('l2', 6) > 0.5,
				torpedo: key('r2', 'KeyX') || mappedButton('r2', 7) > 0.5,
				switchUnit: key('a', 'KeyV') || mappedButton('a', 0) > 0.5,
				flare: key('b', 'KeyC') || mappedButton('b', 1) > 0.5,
				gamepad: pads.length > 0
			};
		},
		reset: clear,
		configure(value: FlightBindings) { clear(); configuration = value; },
		suspend(value: boolean) { clear(); suspended = value; },
		dispose() {
			window.removeEventListener('keydown', keyDown);
			window.removeEventListener('keyup', keyUp);
			window.removeEventListener('blur', clear);
			document.removeEventListener('visibilitychange', clear);
		}
	};
}

export type FlightControls = ReturnType<ReturnType<typeof bindFlightInput>['read']> & { targetId?: number; attitude?: import('./attitude').Attitude; calibration?: number };
