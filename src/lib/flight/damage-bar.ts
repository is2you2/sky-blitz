export type DamageBar = { at: number; from: number };

export const damageBarDuration = 1.4;

export function trailingHealth(bar: DamageBar, health: number, now: number) {
	const progress = Math.max(0, Math.min(1, (now - bar.at - 0.18) / 0.66));
	return bar.from + (health - bar.from) * progress;
}

export function recordDamage(previous: DamageBar | undefined, health: number, now: number): DamageBar {
	// Keep the portion of the last red trail that is still visible when another hit lands.
	const from = previous ? Math.max(health, trailingHealth(previous, health, now)) : health;
	return { at: now, from };
}
