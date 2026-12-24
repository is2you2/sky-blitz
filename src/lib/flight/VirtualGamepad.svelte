<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import type { FlightControls } from './input';
	let { enabled = true, onchange }: { enabled?: boolean; onchange: (input: FlightControls) => void } = $props();
	let touch = $state(false);
	let x = $state(0), y = $state(0);
	let held = $state<string[]>([]);
	const pointers = new Map<number, string>();
	let stickPointer: number | undefined;
	const actions = [['flare', '플레어'], ['accelerate', '가속'], ['brake', '감속'], ['missile', '미사일'], ['torpedo', '어뢰'], ['switchUnit', '기체 전환']];
	function publish() {
		held = [...pointers.values()];
		onchange({ pitch: -y, yaw: -x, roll: 0, throttle: Number(held.includes('accelerate')) - Number(held.includes('brake')), missile: held.includes('missile'), torpedo: held.includes('torpedo'), flare: held.includes('flare'), switchUnit: held.includes('switchUnit'), gamepad: false });
	}
	function reset() { pointers.clear(); stickPointer = undefined; x = y = 0; publish(); }
	function press(event: PointerEvent, action: string) {
		if (!enabled || event.button !== 0) return;
		event.preventDefault();
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		pointers.set(event.pointerId, action); publish();
	}
	function release(event: PointerEvent) {
		pointers.delete(event.pointerId);
		if (stickPointer === event.pointerId) { stickPointer = undefined; x = y = 0; }
		publish();
	}
	function steer(event: PointerEvent) {
		if (!enabled) return;
		const element = event.currentTarget as HTMLElement;
		if (event.type === 'pointerdown') {
			if (stickPointer !== undefined || event.button !== 0) return;
			stickPointer = event.pointerId; element.setPointerCapture(event.pointerId);
		}
		if (stickPointer !== event.pointerId) return;
		event.preventDefault();
		const bounds = element.getBoundingClientRect();
		const dx = (event.clientX - bounds.left) / bounds.width * 2 - 1;
		const dy = (event.clientY - bounds.top) / bounds.height * 2 - 1;
		const length = Math.max(1, Math.hypot(dx, dy));
		x = dx / length; y = dy / length; publish();
	}
	$effect(() => { if (!enabled) untrack(reset); });
	onMount(() => {
		const media = matchMedia('(any-pointer: coarse)');
		const update = () => { touch = media.matches || navigator.maxTouchPoints > 0; };
		const hidden = () => { if (document.hidden) reset(); };
		update(); media.addEventListener('change', update);
		window.addEventListener('blur', reset); document.addEventListener('visibilitychange', hidden);
		return () => { media.removeEventListener('change', update); window.removeEventListener('blur', reset); document.removeEventListener('visibilitychange', hidden); reset(); };
	});
</script>

{#if touch && enabled}
	<div class="virtual-pad" aria-label="가상 게임 패드">
		<div class="left">
			<button class="stick" aria-label="방향 스틱: 위로 밀면 하강" onpointerdown={steer} onpointermove={steer} onpointerup={release} onpointercancel={release} onlostpointercapture={release}><span style:transform={`translate(${x * 30}px, ${y * 30}px)`}>✥</span></button>
			<div class="throttle">{#each actions.slice(0, 3) as [action, label]}<button class="pixel-button" class:held={held.includes(action)} onpointerdown={event => press(event, action)} onpointerup={release} onpointercancel={release} onlostpointercapture={release}>{label}</button>{/each}</div>
		</div>
		<div class="weapons">{#each actions.slice(3) as [action, label]}<button class="pixel-button" class:held={held.includes(action)} onpointerdown={event => press(event, action)} onpointerup={release} onpointercancel={release} onlostpointercapture={release}>{label}</button>{/each}</div>
	</div>
{/if}

<style>
	.virtual-pad{position:absolute;z-index:4;inset:auto max(10px,env(safe-area-inset-right)) max(72px,env(safe-area-inset-bottom)) max(10px,env(safe-area-inset-left));display:flex;justify-content:space-between;align-items:end;pointer-events:none;user-select:none}
	.left{display:flex;align-items:end;gap:8px}.throttle,.weapons{display:grid;gap:6px}
	button{pointer-events:auto;touch-action:none;min-height:44px;font-size:12px}.stick{width:112px;height:112px;border:3px solid var(--ui-teal);background:var(--ui-panel);color:var(--ui-teal);display:grid;place-items:center;padding:0}.stick span{font-size:32px;pointer-events:none}.held{background:var(--ui-teal);color:var(--ui-panel)}
	@media(max-width:420px){.left{gap:5px}.stick{width:92px;height:92px}button{padding:8px;font-size:11px}}
	@media(max-height:430px){.virtual-pad{bottom:max(12px,env(safe-area-inset-bottom))}.stick{width:96px;height:96px}}
</style>
