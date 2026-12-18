import { MathUtils, Vector3, type Object3D } from 'three';

export function createTurret(model: Object3D) {
	const yaw = model.getObjectByName('TurretYaw');
	const pitch = yaw?.getObjectByName('TurretPitch');
	const muzzle = pitch?.getObjectByName('TurretMuzzle');
	if (!yaw?.parent || !pitch || !muzzle) return;

	const platform = yaw.parent;
	const alternate = pitch.getObjectByName('TurretMuzzleB');
	const rotors = [pitch.getObjectByName('GatlingRotorL'), pitch.getObjectByName('GatlingRotorR')];
	const localTarget = new Vector3();
	const pivot = new Vector3();
	let useAlternate = false;
	let spinTime = 0;
	let spinSpeed = 0;

	function nextMuzzle() {
		return useAlternate && alternate ? alternate : muzzle!;
	}

	return {
		aim(worldPoint: Vector3, dt: number) {
			pitch.getWorldPosition(pivot);
			platform.worldToLocal(pivot);
			platform.worldToLocal(localTarget.copy(worldPoint)).sub(pivot);
			const yawTarget = Math.atan2(-localTarget.x, -localTarget.z);
			const yawDelta = yawTarget - yaw.rotation.y;
			const wrappedYaw = Math.atan2(Math.sin(yawDelta), Math.cos(yawDelta));
			yaw.rotation.y += MathUtils.clamp(wrappedYaw, -2.15 * dt, 2.15 * dt);
			const pitchTarget = MathUtils.clamp(
				Math.atan2(localTarget.y, Math.hypot(localTarget.x, localTarget.z)),
				-Math.PI / 5, Math.PI / 2
			);
			pitch.rotation.x += MathUtils.clamp(pitchTarget - pitch.rotation.x, -1.65 * dt, 1.65 * dt);
		},
		sight(origin: Vector3, direction: Vector3) {
			const selected = nextMuzzle();
			selected.getWorldPosition(origin);
			selected.getWorldDirection(direction).negate();
		},
		fired() {
			useAlternate = !useAlternate;
			spinTime = 0.18;
		},
		step(dt: number) {
			spinTime = Math.max(0, spinTime - dt);
			spinSpeed = MathUtils.damp(spinSpeed, spinTime > 0 ? 42 : 0, 15, dt);
			rotors.forEach((rotor, index) => {
				if (rotor) rotor.rotation.z = (rotor.rotation.z + (index ? -1 : 1) * spinSpeed * dt) % (2 * Math.PI);
			});
		}
	};
}
