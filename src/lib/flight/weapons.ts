import { Vector3 } from 'three';

export const gun = { speed: 330, lifetime: 1.65, spread: 0.009, interval: 0.13, autoRange: 320, autoDot: Math.cos(Math.PI / 30), damage: 12, enemyDamage: 9 };
export const missile = {
	speed: 235,
	lifetime: 4,
	turnRate: 2.7,
	lockRange: 585,
	lockDot: Math.cos(Math.PI / 10),
	lockTime: 0.35,
	interval: 1.4,
	damage: 55,
	enemyDamage: 36
};
export const flare = { activeTime: 0.85, interval: 5 };

export function slewDirection(current: Vector3, desired: Vector3, maxAngle: number, axis: Vector3) {
	const angle = current.angleTo(desired);
	if (angle <= maxAngle) {
		current.copy(desired);
		return;
	}
	axis.crossVectors(current, desired);
	if (axis.lengthSq() < 1e-12) {
		axis.set(Math.abs(current.x) < 0.9 ? 1 : 0, Math.abs(current.x) < 0.9 ? 0 : 1, 0)
			.cross(current);
	}
	current.applyAxisAngle(axis.normalize(), maxAngle).normalize();
}
