<script lang="ts">
	let { back }: { back: () => void } = $props();

	const buttons = [
		{ id: 'up', label: '기수 내리기', key: 'W / ↑', pad: '왼쪽 스틱 위' },
		{ id: 'down', label: '기수 올리기', key: 'S / ↓', pad: '왼쪽 스틱 아래' },
		{ id: 'left', label: '왼쪽 급선회', key: 'A', pad: '왼쪽 스틱 왼쪽' },
		{ id: 'right', label: '오른쪽 급선회', key: 'D', pad: '왼쪽 스틱 오른쪽' },
		{ id: 'r1', label: '가속', key: '왼쪽 Shift', pad: 'RB' },
		{ id: 'l1', label: '감속', key: '왼쪽 Ctrl', pad: 'LB' },
		{ id: 'l2', label: '미사일', key: 'F', pad: 'LT' },
		{ id: 'r2', label: '어뢰', key: 'G', pad: 'RT' },
		{ id: 'b', label: '플레어', key: 'C', pad: 'B / ○' },
		{ id: 'a', label: '아군 유닛 전환', key: 'V', pad: 'A / ×' },
		{ id: 'start', label: '메뉴 복귀', key: 'R', pad: 'START' }
	];
</script>

<section class="pixel-panel" aria-labelledby="controls-title">
	<h2 class="pixel-heading" id="controls-title">조작 정보</h2>
	<table>
		<thead><tr><th scope="col">동작</th><th scope="col">키보드</th><th scope="col">게임패드</th></tr></thead>
		<tbody>
		{#each buttons as button}
			<tr><th scope="row">{button.label}</th><td><kbd>{button.key}</kbd></td><td>{button.pad}</td></tr>
		{/each}
		</tbody>
	</table>
	<button class="pixel-button" onclick={back}>메인 메뉴로</button>
</section>

<style>
	section {
		pointer-events: auto;
		width: min(33rem, calc(100vw - 2rem));
		max-height: 86dvh;
		overflow: auto;
		padding: clamp(.65rem, 3vw, 1.15rem);
	}
	table { width: 100%; border-collapse: collapse; margin: .7rem 0 1rem; font-size: clamp(.74rem, 3.25vw, .87rem); text-align: left; }
	th, td { padding: .48rem .35rem; border-bottom: 1px solid var(--ui-line); word-break: keep-all; }
	thead { background: var(--ui-ink); color: var(--ui-teal); }
	tbody tr:nth-child(odd) { background: var(--ui-raised); }
	tbody th { font-weight: 500; }
	kbd { font: inherit; color: var(--ui-gold); }
</style>
