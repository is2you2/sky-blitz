<script lang="ts">
	import type { FlightBindings } from './input';

	let { embedded, bindings, back }: {
		embedded: boolean;
		bindings?: FlightBindings;
		back: () => void;
	} = $props();

	const buttons = [
		{ id: 'up', label: '기수 내리기', key: 'W / ↑', pad: '왼쪽 스틱 위' },
		{ id: 'down', label: '기수 올리기', key: 'S / ↓', pad: '왼쪽 스틱 아래' },
		{ id: 'left', label: '왼쪽 급선회', key: 'A / Q', pad: '왼쪽·오른쪽 스틱 왼쪽' },
		{ id: 'right', label: '오른쪽 급선회', key: 'D / E', pad: '왼쪽·오른쪽 스틱 오른쪽' },
		{ id: 'r1', label: '가속', key: '왼쪽 Shift', pad: 'RB' },
		{ id: 'l1', label: '감속', key: '왼쪽 Ctrl', pad: 'LB' },
		{ id: 'l2', label: '미사일', key: 'F', pad: 'LT' },
		{ id: 'b', label: '플레어', key: 'C', pad: 'B / ○' },
		{ id: 'start', label: '메뉴 복귀', key: 'R', pad: 'START' }
	];
	const emberButtons = [
		...buttons.slice(0, 4),
		{ id: 'x', label: '왼쪽 급선회 (보조)' },
		{ id: 'y', label: '오른쪽 급선회 (보조)' },
		...buttons.slice(4)
	];
	const axes = [
		{ id: 'leftX', label: '좌우 급선회' },
		{ id: 'leftY', label: '기수 내리기·올리기' },
		{ id: 'rightX', label: '좌우 급선회 (보조)' }
	];

	function keyLabel(code: string | undefined) {
		const arrows: Record<string, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
		if (!code) return '—';
		return arrows[code] ?? code.replace(/^(Key|Digit)/, '');
	}
</script>

<section aria-labelledby="controls-title">
	<h2 id="controls-title">조작 정보</h2>
	{#if embedded}
		<p>키와 패드 배치는 Ember의 입력 설정에서 변경합니다.</p>
	{/if}
	{#if embedded && bindings}
		<table>
			<thead><tr><th scope="col">동작</th><th scope="col">키보드</th><th scope="col">게임패드</th></tr></thead>
			<tbody>
			{#each emberButtons as button}
				<tr><th scope="row">{button.label}</th><td>{keyLabel(bindings.keys[button.id])}</td>
					<td>{bindings.pads[button.id] === undefined ? '—' : `버튼 ${bindings.pads[button.id]}`}</td></tr>
			{/each}
			{#each axes as axis}
				<tr><th scope="row">{axis.label}</th><td>—</td><td>{bindings.axes[axis.id] === undefined ? '—' : `축 ${bindings.axes[axis.id]}`}</td></tr>
			{/each}
			</tbody>
		</table>
	{:else if embedded}
		<p role="status">Ember의 입력 설정을 불러오는 중입니다.</p>
	{:else}
		<table>
			<thead><tr><th scope="col">동작</th><th scope="col">키보드</th><th scope="col">게임패드</th></tr></thead>
			<tbody>
			{#each buttons as button}
				<tr><th scope="row">{button.label}</th><td>{button.key}</td><td>{button.pad}</td></tr>
			{/each}
			</tbody>
		</table>
	{/if}
	<button onclick={back}>메인 메뉴로</button>
</section>

<style>
	section { pointer-events: auto; width: min(29rem, calc(100vw - 2rem)); max-height: 86dvh; overflow: auto; box-sizing: border-box; padding: 1rem; background: #112b35f5; border: 1px solid #87b2b4; }
	h2 { margin: 0 0 .65rem; font-size: 1.35rem; }
	p { margin: .45rem 0; font-size: .83rem; color: #a7faed; }
	table { width: 100%; border-collapse: collapse; font-size: .78rem; text-align: left; }
	th, td { padding: .32rem .3rem; border-bottom: 1px solid #375661; }
	th { color: #ffdc9d; }
	tbody th { font-weight: 500; color: inherit; }
	button { margin-top: .85rem; padding: .5rem .9rem; background: #ffdc9d; border: 1px solid #ffedc9; color: #10232c; font: 700 .85rem system-ui; cursor: pointer; }
</style>
