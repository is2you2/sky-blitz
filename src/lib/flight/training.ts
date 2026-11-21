import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { bindFlightInput } from './input';

const models = ['player', 'fighter', 'carrier', 'cruiser', 'aegis', 'gatling', 'missile'] as const;
type Model = (typeof models)[number];
type Target = { object: THREE.Object3D; radius: number; flightPhase?: number };
type Shot = { mesh: THREE.Mesh; direction: THREE.Vector3; life: number };
export type FlightStatus = {
	speed: number;
	altitude: number;
	remaining: number;
	gamepad: boolean;
	state: 'ready' | 'flying' | 'complete' | 'crashed';
};

const forward = new THREE.Vector3(0, 0, -1);
const tick = 1 / 60;
const islands = [
	{ x: -117, z: -288, radius: 98 },
	{ x: 180, z: -475, radius: 112 },
	{ x: -220, z: -700, radius: 130 }
];

function terrainHeight(x: number, z: number, seed: number) {
	let height = -3;
	for (const island of islands) {
		const distance = Math.hypot(x - island.x, z - island.z) / island.radius;
		const profile = Math.max(0, 1 - distance);
		height = Math.max(height, -3 + profile * (32 + 9 * Math.sin(x * 0.047 + z * 0.031 + seed)));
	}
	return height;
}

function createTerrain(seed: number) {
	const geometry = new THREE.PlaneGeometry(2200, 1900, 160, 140);
	geometry.rotateX(-Math.PI / 2);
	geometry.translate(0, 0, -450);
	const positions = geometry.getAttribute('position');
	const colors: number[] = [];
	const color = new THREE.Color();
	for (let index = 0; index < positions.count; index++) {
		const x = positions.getX(index);
		const z = positions.getZ(index);
		const height = terrainHeight(x, z, seed);
		positions.setY(index, height);
		color.setHex(height < 1 ? 0xb9a779 : height < 8 ? 0x8a976c : 0x577458);
		color.multiplyScalar(0.95 + 0.05 * Math.sin(x * 0.61 + z * 0.39 + seed));
		colors.push(color.r, color.g, color.b);
	}
	geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
	geometry.computeVertexNormals();
	return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true }));
}

export function startTraining(canvas: HTMLCanvasElement, modelUrl: (kind: Model) => string, report: (status: FlightStatus) => void, fail: (error: unknown) => void) {
	const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
	renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
	const scene = new THREE.Scene();
	scene.background = new THREE.Color(0xaac9d2);
	scene.fog = new THREE.FogExp2(0xaac9d2, 0.0011);
	const camera = new THREE.PerspectiveCamera(64, 1, 0.3, 2500);
	const light = new THREE.DirectionalLight(0xffe3c0, 2.2);
	light.position.set(-90, 150, -80);
	scene.add(new THREE.HemisphereLight(0xd9efff, 0x475b54, 1.55), light);

	const seed = 581;
	const terrain = createTerrain(seed);
	const water = new THREE.Mesh(
		new THREE.PlaneGeometry(4800, 4800),
		new THREE.MeshStandardMaterial({ color: 0x39798a, roughness: 0.88 })
	);
	water.rotation.x = -Math.PI / 2;
	scene.add(terrain, water);

	const player = new THREE.Group();
	scene.add(player);
	const targetGroup = new THREE.Group();
	scene.add(targetGroup);
	const templates = new Map<Model, THREE.Object3D>();
	let targets: Target[] = [];
	const shots: Shot[] = [];
	const shotGeometry = new THREE.BoxGeometry(0.18, 0.18, 4);
	const shotMaterial = new THREE.MeshBasicMaterial({ color: 0xffd66a });
	const direction = new THREE.Vector3();
	const cameraOffset = new THREE.Vector3();
	const cameraGoal = new THREE.Vector3();
	const cameraLook = new THREE.Vector3();
	const segment = new THREE.Line3();
	const closest = new THREE.Vector3();
	const targetCenter = new THREE.Vector3();
	const rotation = new THREE.Euler(0, 0, 0, 'YXZ');
	const turn = new THREE.Quaternion();
	let state: FlightStatus['state'] = 'ready';
	let speed = 65;
	let time = 0;
	let cooldown = 0;
	let active = true;
	let frameId = 0;
	let lastFrame = 0;
	let accumulator = 0;
	let lastReport = 0;

	function place(kind: Exclude<Model, 'player'>, x: number, y: number, z: number, radius: number, flightPhase?: number) {
		const object = templates.get(kind)!.clone();
		object.position.set(x, y, z);
		targetGroup.add(object);
		targets.push({ object, radius, flightPhase });
	}

	function updateCamera(dt: number) {
		cameraOffset.set(0, 3.8, 12).applyQuaternion(player.quaternion);
		cameraGoal.copy(player.position).add(cameraOffset);
		camera.position.lerp(cameraGoal, 1 - Math.exp(-9 * dt));
		camera.up.set(0, 1, 0).applyQuaternion(player.quaternion);
		cameraLook.copy(player.position).addScaledVector(direction, 45);
		camera.lookAt(cameraLook);
	}

	function restart() {
		if (!templates.has('player')) return;
		targetGroup.clear();
		targets = [];
		for (const shot of shots) scene.remove(shot.mesh);
		shots.length = 0;
		player.position.set(0, 47, 0);
		player.quaternion.identity();
		direction.copy(forward);
		camera.position.copy(player.position).add(new THREE.Vector3(0, 3.8, 12));
		updateCamera(tick);
		speed = 65;
		time = 0;
		cooldown = 0;
		place('fighter', 0, 47, -175, 5, 0);
		place('fighter', 42, 62, -260, 5, 2);
		place('gatling', -117, terrainHeight(-117, -288, seed), -288, 6);
		place('missile', 180, terrainHeight(180, -475, seed), -475, 6);
		place('cruiser', 57, 0, -345, 16);
		place('aegis', -24, 0, -510, 16);
		place('carrier', 8, 0, -610, 25);
		state = 'ready';
		input.reset();
	}

	const input = bindFlightInput(canvas, restart);

	function step(dt: number, controls: ReturnType<typeof input.read>) {
		if (state === 'ready' && (controls.fire || controls.pitch || controls.yaw || controls.roll || controls.throttle)) {
			state = 'flying';
		}
		if (state !== 'flying') return;
		time += dt;
		speed = THREE.MathUtils.clamp(speed + controls.throttle * 36 * dt, 32, 120);
		rotation.set(controls.pitch * 1.15 * dt, controls.yaw * 1.15 * dt, controls.roll * 1.9 * dt);
		player.quaternion.multiply(turn.setFromEuler(rotation)).normalize();
		direction.copy(forward).applyQuaternion(player.quaternion);
		player.position.addScaledVector(direction, speed * dt);
		if (player.position.y < Math.max(0, terrainHeight(player.position.x, player.position.z, seed)) + 1.2) {
			state = 'crashed';
			return;
		}

		for (const target of targets) {
			if (target.flightPhase === undefined) continue;
			target.object.position.x += Math.sin(time * 0.8 + target.flightPhase) * 9 * dt;
			target.object.position.z -= 12 * dt;
		}

		cooldown -= dt;
		if (controls.fire && cooldown <= 0) {
			const mesh = new THREE.Mesh(shotGeometry, shotMaterial);
			mesh.position.copy(player.position).addScaledVector(direction, 5);
			mesh.quaternion.copy(player.quaternion);
			scene.add(mesh);
			shots.push({ mesh, direction: direction.clone(), life: 1.65 });
			cooldown = 0.13;
		}
		for (let index = shots.length - 1; index >= 0; index--) {
			const shot = shots[index];
			segment.start.copy(shot.mesh.position);
			shot.mesh.position.addScaledVector(shot.direction, 330 * dt);
			segment.end.copy(shot.mesh.position);
			shot.life -= dt;
			const hit = targets.findIndex(({ object, radius, flightPhase }) => {
				targetCenter.copy(object.position);
				if (flightPhase === undefined) targetCenter.y += 3;
				segment.closestPointToPoint(targetCenter, true, closest);
				return closest.distanceToSquared(targetCenter) < radius * radius;
			});
			if (hit >= 0) {
				targetGroup.remove(targets[hit].object);
				targets.splice(hit, 1);
			}
			if (hit >= 0 || shot.life <= 0 || shot.mesh.position.y < 0) {
				scene.remove(shot.mesh);
				shots.splice(index, 1);
			}
		}
		if (!targets.length) state = 'complete';
	}

	function resize() {
		const width = canvas.clientWidth;
		const height = canvas.clientHeight;
		if (width === 0 || height === 0) return;
		renderer.setSize(width, height, false);
		camera.aspect = width / height;
		camera.updateProjectionMatrix();
	}
	const observer = new ResizeObserver(resize);
	observer.observe(canvas);
	resize();

	function frame(now: number) {
		const dt = lastFrame ? Math.min((now - lastFrame) / 1000, 0.1) : tick;
		lastFrame = now;
		accumulator += dt;
		const controls = input.read();
		while (accumulator >= tick) {
			step(tick, controls);
			accumulator -= tick;
		}
		updateCamera(dt);
		renderer.render(scene, camera);
		if (now - lastReport >= 100) {
			report({ speed: Math.round(speed), altitude: Math.round(player.position.y), remaining: targets.length, gamepad: controls.gamepad, state });
			lastReport = now;
		}
		frameId = requestAnimationFrame(frame);
	}

	function disposeModel(model: THREE.Object3D) {
		model.traverse((object) => {
			if (!(object instanceof THREE.Mesh)) return;
			object.geometry.dispose();
			const materials = Array.isArray(object.material) ? object.material : [object.material];
			for (const material of materials) {
				for (const value of Object.values(material)) {
					if (value instanceof THREE.Texture) value.dispose();
				}
				material.dispose();
			}
		});
	}

	const loader = new GLTFLoader();
	void Promise.all(models.map(async (kind) => {
		const { scene: model } = await loader.loadAsync(modelUrl(kind));
		if (active) templates.set(kind, model);
		else disposeModel(model);
	})).then(() => {
		if (!active) return;
		player.add(templates.get('player')!);
		restart();
		frameId = requestAnimationFrame(frame);
	}).catch((error: unknown) => {
		if (active) fail(error);
	});

	return () => {
		active = false;
		cancelAnimationFrame(frameId);
		observer.disconnect();
		input.dispose();
		for (const model of templates.values()) disposeModel(model);
		disposeModel(terrain);
		disposeModel(water);
		shotGeometry.dispose();
		shotMaterial.dispose();
		renderer.dispose();
	};
}
