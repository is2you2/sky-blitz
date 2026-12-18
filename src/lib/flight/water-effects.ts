import { BufferAttribute, BufferGeometry, Mesh, MeshBasicMaterial, Points, PointsMaterial, RingGeometry, Scene } from 'three';

export function createWaterEffects(scene: Scene) {
	const ringGeometry = new RingGeometry(0.77, 1, 18).rotateX(-Math.PI / 2);
	const splashes: {
		ring: Mesh<RingGeometry, MeshBasicMaterial>;
		spray: Points<BufferGeometry, PointsMaterial>;
		age: number;
		size: number;
	}[] = [];
	const drops = 12;

	function remove(index: number) {
		const { ring, spray } = splashes[index];
		scene.remove(ring, spray);
		ring.material.dispose();
		spray.material.dispose();
		spray.geometry.dispose();
		splashes.splice(index, 1);
	}

	return {
		splash(x: number, z: number, size: number) {
			if (splashes.length >= 32) remove(0);
			const ring = new Mesh(ringGeometry, new MeshBasicMaterial({
				color: 0xd7f7ff, transparent: true, depthWrite: false, opacity: 0.75
			}));
			ring.position.set(x, 0.08, z);
			ring.scale.setScalar(size);
			const geometry = new BufferGeometry();
			geometry.setAttribute('position', new BufferAttribute(new Float32Array(drops * 3), 3));
			const spray = new Points(geometry, new PointsMaterial({
				color: 0xf0fbff, transparent: true, depthWrite: false, size: size * 0.65, opacity: 0.9
			}));
			spray.frustumCulled = false;
			spray.position.set(x, 0.12, z);
			scene.add(ring, spray);
			splashes.push({ ring, spray, age: 0, size });
		},
		step(dt: number) {
			for (let index = splashes.length - 1; index >= 0; index--) {
				const splash = splashes[index];
				splash.age += dt;
				const progress = splash.age / 0.95;
				if (progress >= 1) {
					remove(index);
					continue;
				}
				splash.ring.scale.setScalar(splash.size * (1 + progress * 4));
				splash.ring.material.opacity = 0.75 * (1 - progress);
				splash.spray.material.opacity = 0.9 * (1 - progress);
				const positions = splash.spray.geometry.getAttribute('position');
				for (let drop = 0; drop < drops; drop++) {
					const angle = drop * Math.PI * 2 / drops;
					const distance = splash.size * progress * (2 + drop % 3);
					const height = splash.size * (3 + drop % 4) * progress * (1 - progress);
					positions.setXYZ(drop, Math.cos(angle) * distance, height, Math.sin(angle) * distance);
				}
				positions.needsUpdate = true;
			}
		},
		clear() {
			while (splashes.length) remove(splashes.length - 1);
		},
		dispose() {
			this.clear();
			ringGeometry.dispose();
		}
	};
}
