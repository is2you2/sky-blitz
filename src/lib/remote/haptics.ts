import type { connectEmberModule } from './ember-sdk';
export type HitKind = 'gun' | 'missile';
export function vibrateHit(kind: HitKind, bridge?: Awaited<ReturnType<typeof connectEmberModule>>) {
	const pattern = kind === 'missile' ? [100, 45, 140] : 35;
	if (bridge) void bridge.request('vibrate', { pattern }).catch(() => {});
	else if (typeof navigator !== 'undefined') navigator.vibrate?.(pattern);
}
