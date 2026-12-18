import { MathUtils, Vector3, type Object3D } from 'three';
import { gun, slewDirection } from './weapons';

const nose = new Vector3(0, 0, -1);
const up = new Vector3(0, 1, 0);

type Pursuit = { object: Object3D; direction: Vector3; speed: number };

export function createFighterManeuver(headOn: boolean, side: number) {
	let phase: 'flank' | 'lineup' | 'attack' = 'flank';
	let elapsed = 0;
	const heading = new Vector3();
	const lateral = new Vector3();
	const waypoint = new Vector3();
	const desired = new Vector3();
	const axis = new Vector3();
	const offset = new Vector3();

	return {
		aimAt(pilot: Pursuit, from: Vector3, result: Vector3) {
			const lead = Math.min(1.1, from.distanceTo(pilot.object.position) / gun.speed);
			return result.copy(pilot.object.position).addScaledVector(pilot.direction, lead * pilot.speed).sub(from).normalize();
		},
		update(dt: number, object: Object3D, velocity: Vector3, speed: number, pilot: Pursuit, ground: number) {
			elapsed += dt;
			heading.copy(pilot.direction).setY(0);
			if (heading.lengthSq() < 0.001) heading.copy(nose);
			heading.normalize();
			lateral.crossVectors(heading, up);
			offset.copy(object.position).sub(pilot.object.position);
			const along = offset.dot(heading);
			const linedUp = headOn ? along > 0 : along < -25;
			const ahead = headOn ? 220 : -105;
			waypoint.copy(pilot.object.position).addScaledVector(heading, ahead);
			if (phase === 'flank') {
				waypoint.addScaledVector(lateral, side * 175);
				if (elapsed > (headOn ? 2.2 : 3.5) || object.position.distanceTo(waypoint) < 65) {
					phase = 'lineup';
					elapsed = 0;
				}
			} else if (phase === 'lineup') {
				if ((linedUp && Math.abs(offset.dot(lateral)) < (headOn ? 185 : 65)) || elapsed > 4) {
					phase = 'attack';
					elapsed = 0;
				}
			} else if (elapsed > 4.5 || (headOn && along < -25)) {
				phase = 'flank';
				elapsed = 0;
			}
			if (phase === 'attack') {
				const lead = Math.min(1.1, offset.length() / gun.speed);
				waypoint.copy(pilot.object.position).addScaledVector(pilot.direction, lead * pilot.speed);
			}
			waypoint.y = Math.max(ground + 13, waypoint.y);
			desired.copy(waypoint).sub(object.position).normalize();
			if (desired.lengthSq() < 0.001) desired.copy(nose);
			if (velocity.lengthSq() < 0.001) velocity.copy(nose).applyQuaternion(object.quaternion);
			velocity.normalize();
			const yaw = Math.atan2(velocity.z * desired.x - velocity.x * desired.z, velocity.x * desired.x + velocity.z * desired.z);
			slewDirection(velocity, desired, 1.25 * dt, axis);
			velocity.multiplyScalar(speed);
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
