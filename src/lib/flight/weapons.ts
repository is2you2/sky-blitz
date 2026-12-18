import { Vector3 } from 'three';

export const gun = {
	speed: 195,
	lifetime: 2.8,
	spread: 0.009,
	interval: 1 / 8,
	autoRange: 320,
	autoDot: Math.cos(Math.PI / 30),
	damage: 2
};
export const missile = {
	speed: 170,
	smokeInterval: 1 / 30,
	lifetime: 4,
	turnRate: 2.7,
	lockRange: 585,
	lockDot: Math.cos(Math.PI / 10),
	lockTime: 0.35,
	capacity: 2,
	reloadTime: 2.8,
	damage: 50,
	hitSmokeDuration: 2.5
};
export const torpedo = {
	speed: 29, dropSpeed: 65, waterline: 0.7, lifetime: 24, capacity: 2,
	reloadTime: missile.reloadTime, damage: missile.damage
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
