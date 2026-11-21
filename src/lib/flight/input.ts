import { MathUtils } from 'three';

function deadZone(value = 0) {
	const threshold = 0.16;
	return Math.sign(value) * Math.max(0, (Math.abs(value) - threshold) / (1 - threshold));
}

export function bindFlightInput(canvas: HTMLCanvasElement, restart: () => void) {
	const keys = new Set<string>();
	const bindings = new Set([
		'KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE', 'ShiftLeft', 'ControlLeft',
		'Space', 'KeyR'
	]);
	let pointerX = 0;
	let pointerY = 0;
	let mouseFire = false;
	let restartPressed = false;

	function keyDown(event: KeyboardEvent) {
		if (event.target instanceof HTMLElement && event.target.closest('button, input')) return;
		if (!bindings.has(event.code)) return;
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
		mouseFire = false;
	}

	function move(event: PointerEvent) {
		if (event.pointerType !== 'mouse') return;
		const rect = canvas.getBoundingClientRect();
		pointerX = MathUtils.clamp((event.clientX - rect.left - rect.width / 2) / (rect.width * 0.26), -1, 1);
		pointerY = MathUtils.clamp((event.clientY - rect.top - rect.height / 2) / (rect.height * 0.26), -1, 1);
	}

	function press(event: PointerEvent) {
		canvas.focus({ preventScroll: true });
		mouseFire = event.pointerType === 'mouse' && event.button === 0;
	}

	function release(event: PointerEvent) {
		if (event.button === 0) mouseFire = false;
	}

	window.addEventListener('keydown', keyDown);
	window.addEventListener('keyup', keyUp);
	window.addEventListener('blur', clear);
	window.addEventListener('pointerup', release);
	document.addEventListener('visibilitychange', clear);
	canvas.addEventListener('pointermove', move);
	canvas.addEventListener('pointerleave', clearPointer);
	canvas.addEventListener('pointerdown', press);

	const axis = (positive: string, negative: string) => Number(keys.has(positive)) - Number(keys.has(negative));

	return {
		read() {
			const pad = document.hasFocus()
				? Array.from(navigator.getGamepads?.() ?? []).find((item) => item?.connected && item.mapping === 'standard')
				: undefined;
			const button = (index: number) => pad?.buttons[index]?.value ?? 0;
			const wantsRestart = button(9) > 0.5;
			if (wantsRestart && !restartPressed) restart();
			restartPressed = wantsRestart;

			return {
				pitch: axis('KeyW', 'KeyS') || -deadZone(pad?.axes[1]) || -deadZone(pointerY),
				yaw: axis('KeyA', 'KeyD') || -deadZone(pad?.axes[0]) || -deadZone(pointerX),
				roll: axis('KeyQ', 'KeyE') || -deadZone(pad?.axes[2]),
				throttle: axis('ShiftLeft', 'ControlLeft') || button(5) - button(4),
				fire: keys.has('Space') || mouseFire || button(7) > 0.5,
				gamepad: Boolean(pad)
			};
		},
		reset: clear,
		dispose() {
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
