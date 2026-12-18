import { MathUtils, Vector3, type Object3D } from 'three';
import { gun, slewDirection } from './weapons';

const nose = new Vector3(0, 0, -1);
const up = new Vector3(0, 1, 0);
const turnRate = 1.25;
const breakawayDistance = 235;
const minimumPassDistance = 80;

type Pursuit = { object: Object3D; direction: Vector3; speed: number };

export function createFighterManeuver(headOn: boolean, side: number) {
	let phase: 'flank' | 'lineup' | 'attack' | 'breakaway' = 'flank';
	let elapsed = 0;
	const heading = new Vector3();
	const lateral = new Vector3();
	const waypoint = new Vector3();
	const desired = new Vector3();
	const axis = new Vector3();
	const offset = new Vector3();
	const departure = new Vector3();

	return {
		aimAt(pilot: Pursuit, from: Vector3, result: Vector3) {
			const lead = Math.min(1.1, from.distanceTo(pilot.object.position) / gun.speed);
			return result.copy(pilot.object.position).addScaledVector(pilot.direction, lead * pilot.speed).sub(from).normalize();
		},
		update(dt: number, object: Object3D, velocity: Vector3, speed: number, pilot: Pursuit, ground: number, pursuingWingman = false) {
			elapsed += dt;
			heading.copy(pilot.direction).setY(0);
			if (heading.lengthSq() < 0.001) heading.copy(nose);
			heading.normalize();
			lateral.crossVectors(heading, up);
			offset.copy(object.position).sub(pilot.object.position);
			const along = offset.dot(heading);
			const across = offset.dot(lateral);
			const range = Math.hypot(along, across);
			const linedUp = headOn ? along > 0 : along < -25;
			const readyToAttack = headOn ? along >= 125 : along <= -55 && range <= 245;
			if (phase === 'attack' && (elapsed > 4.5 || range < minimumPassDistance || (headOn && along < 0))) {
				// Keep the exit direction through the pass instead of steering back at a nearby target.
				departure.copy(headOn ? velocity : offset).setY(0).normalize();
				if (departure.lengthSq() < 0.001) departure.copy(heading).negate();
				departure.addScaledVector(lateral, side * 0.85).normalize();
				phase = 'breakaway';
				elapsed = 0;
			}
			if (phase === 'breakaway' && ((elapsed >= 3 && range >= breakawayDistance) || elapsed >= 7)) {
				phase = 'flank';
				elapsed = 0;
			}

			const ahead = headOn ? 285 : -165;
			waypoint.copy(pilot.object.position).addScaledVector(heading, ahead);
			const cruiseAltitude = headOn ? 88 : 68;
			waypoint.y = cruiseAltitude;
			if (phase === 'flank') {
				waypoint.addScaledVector(lateral, side * 245);
				if (elapsed > 5.5 || object.position.distanceTo(waypoint) < 65) {
					phase = 'lineup';
					elapsed = 0;
				}
			} else if (phase === 'lineup') {
				if (readyToAttack && range >= minimumPassDistance && Math.abs(across) < (headOn ? 160 : 90)) {
					phase = 'attack';
					elapsed = 0;
				} else if (elapsed > 5) {
					phase = 'flank';
					elapsed = 0;
				}
			}
			if (phase === 'attack') {
				const lead = Math.min(1.1, offset.length() / gun.speed);
				waypoint.copy(pilot.object.position).addScaledVector(pilot.direction, lead * pilot.speed);
				if (pursuingWingman) waypoint.y = MathUtils.clamp(waypoint.y, cruiseAltitude - 16, cruiseAltitude + 24);
			} else if (phase === 'breakaway') {
				waypoint.copy(object.position).addScaledVector(departure, 160);
				waypoint.y = cruiseAltitude;
			}
			waypoint.y = Math.max(ground + 13, waypoint.y);
			desired.copy(waypoint).sub(object.position);
			const pitchLimit = Math.max(6, Math.hypot(desired.x, desired.z) * (pursuingWingman ? 0.32 : 0.65));
			desired.y = MathUtils.clamp(desired.y, -pitchLimit, pitchLimit);
			desired.normalize();
			if (desired.lengthSq() < 0.001) desired.copy(nose);
			if (velocity.lengthSq() < 0.001) velocity.copy(nose).applyQuaternion(object.quaternion);
			const repositioning = (phase === 'flank' || phase === 'lineup') && along < ahead;
			// Close the gap on a straight-flying opponent before returning to the normal pass speed.
			const goalSpeed = repositioning ? Math.max(speed, pilot.speed * 1.45) : speed;
			const nextSpeed = MathUtils.damp(velocity.length(), goalSpeed, 3, dt);
			velocity.normalize();
			const yaw = Math.atan2(velocity.z * desired.x - velocity.x * desired.z, velocity.x * desired.x + velocity.z * desired.z);
			slewDirection(velocity, desired, turnRate * dt, axis);
			velocity.multiplyScalar(nextSpeed);
			object.position.addScaledVector(velocity, dt);
			object.rotation.set(
				Math.atan2(velocity.y, Math.hypot(velocity.x, velocity.z)),
				Math.atan2(-velocity.x, -velocity.z),
				MathUtils.clamp(yaw, -0.62, 0.62),
				'YXZ'
			);
			return phase === 'attack' && linedUp;
		}
	};
}
