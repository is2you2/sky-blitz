import { DynamicDrawUsage, IcosahedronGeometry, InstancedMesh, MeshBasicMaterial, Object3D, Vector3, type Scene } from 'three';

const capacity = 256;
const lifetime = 0.85;

export function createMissileSmoke(scene: Scene) {
	const geometry = new IcosahedronGeometry(1);
	const material = new MeshBasicMaterial({ color: 0xe1e9e6, transparent: true, opacity: 0.55, depthWrite: false });
	const mesh = new InstancedMesh(geometry, material, capacity);
	const puffs: { position: Vector3; age: number }[] = [];
	const transform = new Object3D();
	mesh.count = 0;
	mesh.frustumCulled = false;
	mesh.instanceMatrix.setUsage(DynamicDrawUsage);
	scene.add(mesh);

	return {
		emit(position: Vector3, direction: Vector3) {
			if (puffs.length === capacity) puffs.shift();
			puffs.push({ position: position.clone().addScaledVector(direction, -2), age: 0 });
		},
		step(dt: number) {
			if (!puffs.length) return;
			for (const puff of puffs) puff.age += dt;
			while (puffs[0]?.age >= lifetime) puffs.shift();
			for (const [index, puff] of puffs.entries()) {
				const progress = puff.age / lifetime;
				const size = (1.35 + progress * 3) * Math.min(1, (1 - progress) * 4);
				transform.position.copy(puff.position);
				transform.position.y += progress * 2.5;
				transform.scale.setScalar(size);
				transform.updateMatrix();
				mesh.setMatrixAt(index, transform.matrix);
			}
			mesh.count = puffs.length;
			mesh.instanceMatrix.needsUpdate = true;
		},
		clear() {
			puffs.length = 0;
			mesh.count = 0;
		},
		dispose() {
			scene.remove(mesh);
			geometry.dispose();
			material.dispose();
			mesh.dispose();
		}
	};
}
