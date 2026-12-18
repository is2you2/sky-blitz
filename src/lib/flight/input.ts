import { MathUtils } from 'three';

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

export function bindFlightInput(canvas: HTMLElement, restart: () => void) {
	const keys = new Set<string>();
	const bindings = new Set([
		'KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE', 'ShiftLeft', 'ControlLeft',
		'Space', 'KeyR', 'KeyF', 'KeyC'
	]);
	let pointerX = 0;
	let pointerY = 0;
	let mouseFire = false;
	let mouseMissile = false;
	let restartPressed = false;
	let configuration: FlightBindings | undefined;
	let suspended = false;
	const idle = { pitch: 0, yaw: 0, roll: 0, throttle: 0, fire: false, missile: false, flare: false, gamepad: false };

	function keyDown(event: KeyboardEvent) {
		if (event.target instanceof HTMLElement && event.target.closest('button, input')) return;
		if (suspended || !(event.code === 'KeyR' || (configuration ? Object.values(configuration.keys).includes(event.code) : bindings.has(event.code)))) return;
		event.preventDefault();
		keys.add(event.code);
		if (event.code === 'KeyR' && !event.repeat) restart();
	}

	function keyUp(event: KeyboardEvent) {
		keys.delete(event.code);
	}

	function clear() {
		keys.clear();
		clearPointer();
	}

	function clearPointer() {
		pointerX = pointerY = 0;
		mouseFire = mouseMissile = false;
	}

	function move(event: PointerEvent) {
		if (suspended || event.pointerType !== 'mouse') return;
		const rect = canvas.getBoundingClientRect();
		pointerX = MathUtils.clamp((event.clientX - rect.left - rect.width / 2) / (rect.width * 0.26), -1, 1);
		pointerY = MathUtils.clamp((event.clientY - rect.top - rect.height / 2) / (rect.height * 0.26), -1, 1);
	}

	function press(event: PointerEvent) {
		canvas.focus({ preventScroll: true });
		if (suspended || event.pointerType !== 'mouse') return;
		if (event.button === 0) mouseFire = true;
		if (event.button === 2) mouseMissile = true;
	}

	function release(event: PointerEvent) {
		if (event.button === 0) mouseFire = false;
		if (event.button === 2) mouseMissile = false;
	}

	const preventMenu = (event: MouseEvent) => event.preventDefault();
	canvas.addEventListener('contextmenu', preventMenu);
	window.addEventListener('keydown', keyDown);
	window.addEventListener('keyup', keyUp);
	window.addEventListener('blur', clear);
	window.addEventListener('pointerup', release);
	document.addEventListener('visibilitychange', clear);
	canvas.addEventListener('pointermove', move);
	canvas.addEventListener('pointerleave', clearPointer);
	canvas.addEventListener('pointerdown', press);


	return {
		read() {
			if (suspended) return idle;
			const pad = document.hasFocus()
				? Array.from(navigator.getGamepads?.() ?? []).find((item) => item?.connected && (configuration?.padIndex === undefined || configuration.padIndex < 0 ? item.mapping === 'standard' : item.index === configuration.padIndex))
				: undefined;
			const button = (index: number) => pad?.buttons[index]?.value ?? 0;
			const mappedButton = (id: string, fallback: number) => button(configuration?.pads[id] ?? fallback);
			const mappedAxis = (id: string, fallback: number) => deadZone(pad?.axes[configuration?.axes[id] ?? fallback]);
			const key = (id: string, fallback: string) => keys.has(configuration?.keys[id] ?? fallback);
			const digital = (id: string, fallback: string) =>
				key(id, fallback) || Boolean(configuration && (pad?.buttons[configuration.pads[id]]?.value ?? 0) > 0.5);
			const wantsRestart = button(9) > 0.5;
			if (wantsRestart && !restartPressed) restart();
			restartPressed = wantsRestart;

			return {
				pitch: (Number(digital('up', 'KeyW')) - Number(digital('down', 'KeyS'))) || -mappedAxis('leftY', 1) || -deadZone(pointerY),
				yaw: (Number(digital('left', 'KeyA')) - Number(digital('right', 'KeyD'))) || -mappedAxis('leftX', 0) || -deadZone(pointerX),
				roll: (Number(digital('x', 'KeyQ')) - Number(digital('y', 'KeyE'))) || -mappedAxis('rightX', 2),
				throttle: (Number(key('r1', 'ShiftLeft')) - Number(key('l1', 'ControlLeft'))) || mappedButton('r1', 5) - mappedButton('l1', 4),
				fire: key('r2', 'Space') || mouseFire || mappedButton('r2', 7) > 0.5,
				missile: key('l2', 'KeyF') || mouseMissile || mappedButton('l2', 6) > 0.5,
				flare: key('b', 'KeyC') || mappedButton('b', 1) > 0.5,
				gamepad: Boolean(pad)
			};
		},
		reset: clear,
		configure(value: FlightBindings) { clear(); configuration = value; },
		suspend(value: boolean) { clear(); suspended = value; },
		dispose() {
			canvas.removeEventListener('contextmenu', preventMenu);
			window.removeEventListener('keydown', keyDown);
			window.removeEventListener('keyup', keyUp);
			window.removeEventListener('blur', clear);
			window.removeEventListener('pointerup', release);
			document.removeEventListener('visibilitychange', clear);
			canvas.removeEventListener('pointermove', move);
			canvas.removeEventListener('pointerleave', clearPointer);
			canvas.removeEventListener('pointerdown', press);
		}
	};
}

export type FlightControls = ReturnType<ReturnType<typeof bindFlightInput>['read']>;
