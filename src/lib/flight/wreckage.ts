import { Box3, Mesh, Vector3, type Group, type Object3D, type Scene } from 'three';

import { cloneFlightModel, restoreFlightParts } from './model-batching';

const gravity = 18;
const up = new Vector3(0, 1, 0);

export function createWreckage() {
	const parts = new Set<Mesh>();
	const debris: { mesh: Mesh; velocity: Vector3; axis: Vector3; spin: number; settled: boolean; submerged: number }[] = [];
	const bounds = new Box3();
	const point = new Vector3();
	const center = new Vector3();
	let intact: Group | undefined;

	function prepareParts() {
		if (!intact) return;
		const root = intact;
		intact = undefined;
		restoreFlightParts(root);
		capture(root);
	}

	function detach(scene: Scene, part: Mesh, origin: Vector3, momentum: Vector3, impact: boolean) {
		parts.delete(part);
		scene.attach(part);
		const velocity = momentum.clone().multiplyScalar(impact ? 0.28 : 0.75);
		const outward = part.position.clone().sub(origin);
		outward.y = 0;
		if (outward.lengthSq() < 0.01) outward.set(Math.random() - 0.5, 0, Math.random() - 0.5);
		velocity.addScaledVector(outward.normalize(), 4 + Math.random() * 7);
		velocity.y = impact ? 3 + Math.random() * 5 : momentum.y + 3;
		const axis = new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
		debris.push({ mesh: part, velocity, axis, spin: 2 + Math.random() * 4, settled: false, submerged: 0 });
	}

	function capture(airframe: Group) {
		intact = undefined;
		restoreFlightParts(airframe);
		parts.clear();
		const roots = [...airframe.children];
		airframe.traverse((child) => {
			if (child instanceof Mesh) {
				if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
				parts.add(child);
			}
		});
		for (const part of parts) {
			if (part.parent !== airframe) airframe.attach(part);
		}
		for (const root of roots) {
			if (!(root instanceof Mesh)) root.removeFromParent();
		}
	}

	return {
		capture,
		reset(airframe: Group, model: Object3D) {
			airframe.clear();
			parts.clear();
			airframe.add(cloneFlightModel(model));
			intact = airframe;
		},
		hit(scene: Scene, position: Vector3, origin: Vector3, momentum: Vector3) {
			prepareParts();
			// Keep one part visible until impact, including single-mesh replacement models.
			if (parts.size <= 1) return;
			let closest: Mesh | undefined;
			let distance = Infinity;
			let centerDistance = Infinity;
			for (const part of parts) {
				part.worldToLocal(point.copy(position));
				const box = part.geometry.boundingBox!;
				const separation = box.distanceToPoint(point);
				const fromCenter = box.getCenter(center).distanceToSquared(point);
				if (separation < distance || (separation === distance && fromCenter < centerDistance)) {
					closest = part;
					distance = separation;
					centerDistance = fromCenter;
				}
			}
			if (closest) detach(scene, closest, origin, momentum, false);
		},
		impact(scene: Scene, origin: Vector3, momentum: Vector3) {
			prepareParts();
			for (const part of parts) detach(scene, part, origin, momentum, true);
		},
		step(dt: number, terrainAt: (x: number, z: number) => number, splash?: (x: number, z: number, size: number) => void) {
			for (const part of debris) {
				if (part.settled) continue;
				const { mesh, velocity } = part;
				if (part.submerged > 0) {
					part.submerged += dt;
					mesh.position.addScaledVector(velocity, dt);
					if (part.submerged >= 0.8) {
						mesh.removeFromParent();
						part.settled = true;
					}
					continue;
				}
				velocity.y -= gravity * dt;
				mesh.position.addScaledVector(velocity, dt);
				mesh.rotateOnWorldAxis(part.axis.lengthSq() ? part.axis : up, part.spin * dt);
				mesh.updateMatrixWorld(true);
				bounds.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld);
				const terrain = terrainAt(mesh.position.x, mesh.position.z);
				const ground = Math.max(0, terrain);
				if (bounds.min.y >= ground) continue;
				if (terrain <= 0 && splash) {
					splash(mesh.position.x, mesh.position.z, 0.7);
					part.submerged = dt;
					velocity.multiplyScalar(0.24);
					velocity.y = -Math.max(3, Math.abs(velocity.y));
					continue;
				}

				mesh.position.y += ground - bounds.min.y;
				velocity.x *= 0.64;
				velocity.z *= 0.64;
				velocity.y = Math.max(0, -velocity.y * 0.27);
				part.spin *= 0.65;
				part.settled = velocity.lengthSq() < 1 && part.spin < 0.75;
			}
		},
		clear() {
			for (const part of debris) part.mesh.removeFromParent();
			debris.length = 0;
			parts.clear();
			intact = undefined;
		}
	};
}
