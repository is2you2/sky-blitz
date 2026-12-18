import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { bindFlightInput, type FlightControls } from './input';
import { flare, gun, missile, slewDirection } from './weapons';

const models = ['player', 'fighter', 'carrier', 'cruiser', 'aegis', 'gatling', 'missile'] as const;
type Model = (typeof models)[number];
type ScreenPoint = { x: number; y: number };
type Target = {
	health: number;
	maxHealth: number;
	object: THREE.Object3D;
	radius: number;
	flightPhase?: number;
	weapon: 'gun' | 'missile';
	aim: THREE.Vector3;
	nextAttack: number;
};
type Shot = {
	mesh: THREE.Mesh;
	direction: THREE.Vector3;
	life: number;
	kind: 'gun' | 'missile' | 'flare';
	enemy: boolean;
	target?: Target;
	victim?: Pilot;
	guided?: boolean;
};
export type FlightStatus = {
	speed: number;
	altitude: number;
	remaining: number;
	gamepad: boolean;
	state: 'ready' | 'flying' | 'complete' | 'crashed' | 'destroyed';
	health: number;
	lock: 'searching' | 'acquiring' | 'locked';
	missileWait: number;
	flareWait: number;
	incoming: boolean;
	aim?: ScreenPoint;
	marker?: ScreenPoint;
	targetHealth?: number;
};

type Pilot = ReturnType<typeof createPilot>;
function createPilot(slot: number, controls?: () => FlightControls) {
	return {
		slot, controls, object: new THREE.Group(), airframe: new THREE.Group(), camera: new THREE.PerspectiveCamera(56, 1, 0.3, 550),
		direction: new THREE.Vector3(0, 0, -1), state: 'ready' as FlightStatus['state'],
		speed: 65, health: playerHealth, cooldown: 0, lockTarget: undefined as Target | undefined,
		lockTime: 0, nextMissile: 0, nextFlare: 0, flareUntil: 0,
		missileFired: false, flareFired: false,
		output: undefined as { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D; stream: MediaStream } | undefined
	};
}

const forward = new THREE.Vector3(0, 0, -1);
const worldUp = new THREE.Vector3(0, 1, 0);
const localRight = new THREE.Vector3(1, 0, 0);
const standardTurnRate = 1.15;
const quickTurnRate = 2.1;
const maxBank = Math.PI / 4;
const playerHealth = 100;
const enemyHealth: Record<Exclude<Model, 'player'>, number> = {
	fighter: 100, gatling: 130, missile: 130, cruiser: 180, aegis: 200, carrier: 260
};
const tick = 1 / 60;
const cameraOffset = new THREE.Vector3(0, 120, 100);
const cameraView = new THREE.Vector3(0, -135, -145);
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
	const terrain = new THREE.Group();
	const material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true });
	const color = new THREE.Color();

	// Separate island bounds let each camera cull terrain outside its view.
	for (const { x, z, radius } of islands) {
		const size = radius * 2;
		const subdivisions = Math.ceil(size / 10);
		const geometry = new THREE.PlaneGeometry(size, size, subdivisions, subdivisions);
		geometry.rotateX(-Math.PI / 2);
		geometry.translate(x, 0, z);
		const positions = geometry.getAttribute('position');
		const colors: number[] = [];
		for (let index = 0; index < positions.count; index++) {
			const worldX = positions.getX(index);
			const worldZ = positions.getZ(index);
			const height = terrainHeight(worldX, worldZ, seed);
			positions.setY(index, height);
			color.setHex(height < 1 ? 0xb9a779 : height < 8 ? 0x8a976c : 0x577458);
			color.multiplyScalar(0.95 + 0.05 * Math.sin(worldX * 0.61 + worldZ * 0.39 + seed));
			colors.push(color.r, color.g, color.b);
		}
		geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
		geometry.computeVertexNormals();
		terrain.add(new THREE.Mesh(geometry, material));
	}
	return { terrain, material };
}

export function startTraining(canvas: HTMLCanvasElement, modelUrl: (kind: Model) => string, skyUrl: string, report: (status: FlightStatus) => void, fail: (error: unknown) => void) {
	const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
	renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
	const scene = new THREE.Scene();
	scene.background = new THREE.Color(0xaac9d2);
	let active = true;
	const sky = new THREE.TextureLoader().load(skyUrl, (texture) => {
		if (!active) return;
		texture.colorSpace = THREE.SRGBColorSpace;
		texture.mapping = THREE.EquirectangularReflectionMapping;
		scene.background = texture;
	}, undefined, () => {
		// Keep the solid-color background if the optional texture is unavailable.
	});
	scene.fog = new THREE.FogExp2(0xaac9d2, 0.0011);
	const local = createPilot(0);
	const { camera } = local;
	const pilots = new Set([local]);
	let remoteRenderer: THREE.WebGLRenderer | undefined;
	let nextRemoteFrame = 0;
	let localAssist: (() => FlightControls) | undefined;
	const light = new THREE.DirectionalLight(0xffe3c0, 2.2);
	light.position.set(-90, 150, -80);
	scene.add(new THREE.HemisphereLight(0xd9efff, 0x475b54, 1.55), light);

	const seed = 581;
	const { terrain, material: terrainMaterial } = createTerrain(seed);
	const water = new THREE.Mesh(
		new THREE.PlaneGeometry(4800, 4800),
		new THREE.MeshStandardMaterial({ color: 0x39798a, roughness: 0.88 })
	);
	water.rotation.x = -Math.PI / 2;
	scene.add(terrain, water);

	scene.add(local.object);
	const targetGroup = new THREE.Group();
	scene.add(targetGroup);
	const templates = new Map<Model, THREE.Object3D>();
	let targets: Target[] = [];
	const shots: Shot[] = [];
	const shotGeometry = new THREE.BoxGeometry(0.18, 0.18, 4);
	const shotMaterial = new THREE.MeshBasicMaterial({ color: 0xffd66a });
	const enemyGunMaterial = new THREE.MeshBasicMaterial({ color: 0xff6d68 });
	const missileGeometry = new THREE.ConeGeometry(0.37, 3.8, 5).rotateX(-Math.PI / 2);
	const missileMaterial = new THREE.MeshBasicMaterial({ color: 0x8ce7ff });
	const enemyMissileMaterial = new THREE.MeshBasicMaterial({ color: 0xff6047 });
	const flareGeometry = new THREE.SphereGeometry(0.68, 7, 5);
	const flareMaterial = new THREE.MeshBasicMaterial({ color: 0xffd391 });
	const desired = new THREE.Vector3();
	const slewAxis = new THREE.Vector3();
	const launchDirection = new THREE.Vector3();
	const cameraGoal = new THREE.Vector3();
	const cameraLook = new THREE.Vector3();
	const aimPoint = new THREE.Vector3();
	const segment = new THREE.Line3();
	const closest = new THREE.Vector3();
	const targetCenter = new THREE.Vector3();
	const turn = new THREE.Quaternion();
	let time = 0;
	let frameId = 0;
	let lastFrame = 0;
	let accumulator = 0;
	let lastReport = 0;

	function place(kind: Exclude<Model, 'player'>, x: number, y: number, z: number, radius: number, flightPhase?: number) {
		const object = templates.get(kind)!.clone();
		object.position.set(x, y, z);
		targetGroup.add(object);
		const weapon = kind === 'missile' || kind === 'aegis' ? 'missile' : 'gun';
		const health = enemyHealth[kind];
		targets.push({ object, radius, flightPhase, weapon, aim: forward.clone(), nextAttack: 0.8, health, maxHealth: health });
	}

	function updateCamera(pilot: Pilot, dt: number) {
		cameraGoal.copy(pilot.object.position).add(cameraOffset);
		pilot.camera.position.lerp(cameraGoal, 1 - Math.exp(-9 * dt));
		pilot.camera.lookAt(cameraLook.copy(pilot.camera.position).add(cameraView));
	}

	function resetPilot(pilot: Pilot) {
		pilot.object.position.set(pilot.slot === 0 ? 0 : (pilot.slot - 2) * 26, 47 + pilot.slot * 5, pilot.slot * 11);
		pilot.object.quaternion.identity();
		pilot.airframe.rotation.z = 0;
		pilot.direction.copy(forward);
		pilot.camera.position.copy(pilot.object.position).add(cameraOffset);
		Object.assign(pilot, {
			state: 'ready', speed: 65, health: playerHealth, cooldown: 0, lockTarget: undefined,
			lockTime: 0, nextMissile: 0, nextFlare: 0, flareUntil: 0,
			missileFired: false, flareFired: false
		});
		updateCamera(pilot, tick);
	}

	function restart() {
		if (!templates.has('player')) return;
		targetGroup.clear();
		targets = [];
		for (const shot of shots) scene.remove(shot.mesh);
		shots.length = 0;
		time = 0;
		for (const pilot of pilots) resetPilot(pilot);
		place('fighter', 0, 47, -175, 5, 0);
		place('fighter', 42, 62, -260, 5, 2);
		place('gatling', -117, terrainHeight(-117, -288, seed), -288, 6);
		place('missile', 180, terrainHeight(180, -475, seed), -475, 6);
		place('cruiser', 57, 0, -345, 16);
		place('aegis', -24, 0, -510, 16);
		place('carrier', 8, 0, -610, 25);
		input.reset();
	}

	const input = bindFlightInput(restart);

	function centerOf(target: Target, result: THREE.Vector3) {
		result.copy(target.object.position);
		if (target.flightPhase === undefined) result.y += 3;
		return result;
	}

	function findForwardTarget(pilot: Pilot, range: number, minAlignment: number) {
		let candidate: Target | undefined;
		let bestAlignment = minAlignment;
		for (const target of targets) {
			centerOf(target, desired).sub(pilot.object.position);
			const distance = desired.length();
			if (distance > range || distance <= target.radius) continue;
			const alignment = desired.dot(pilot.direction) / distance;
			if (alignment > bestAlignment) {
				bestAlignment = alignment;
				candidate = target;
			}
		}
		return candidate;
	}

	function updateLock(pilot: Pilot, dt: number) {
		const candidate = findForwardTarget(pilot, missile.lockRange, missile.lockDot);
		if (candidate !== pilot.lockTarget) pilot.lockTime = 0;
		pilot.lockTarget = candidate;
		if (pilot.lockTarget) pilot.lockTime += dt;
	}

	function spawnShot(kind: Shot['kind'], origin: THREE.Vector3, aim: THREE.Vector3, enemy = false, target?: Target, victim?: Pilot) {
		const isGun = kind === 'gun';
		const isMissile = kind === 'missile';
		const geometry = isGun ? shotGeometry : isMissile ? missileGeometry : flareGeometry;
		const material = isGun ? (enemy ? enemyGunMaterial : shotMaterial)
			: isMissile ? (enemy ? enemyMissileMaterial : missileMaterial) : flareMaterial;
		const mesh = new THREE.Mesh(geometry, material);
		const heading = aim.clone();
		if (isGun) {
			heading.x += THREE.MathUtils.randFloatSpread(gun.spread * 2);
			heading.y += THREE.MathUtils.randFloatSpread(gun.spread * 2);
			heading.z += THREE.MathUtils.randFloatSpread(gun.spread * 2);
			heading.normalize();
		}
		mesh.position.copy(origin);
		mesh.quaternion.setFromUnitVectors(forward, heading);
		scene.add(mesh);
		shots.push({
			mesh, direction: heading, kind, enemy, target, victim, guided: isMissile,
			life: isGun ? gun.lifetime : isMissile ? missile.lifetime : flare.activeTime
		});
	}

	function updateEnemyAttack(target: Target, dt: number) {
		centerOf(target, targetCenter);
		let victim: Pilot | undefined;
		let nearest = Infinity;
		for (const pilot of pilots) {
			if (pilot.state !== 'flying') continue;
			const distance = pilot.object.position.distanceToSquared(targetCenter);
			if (distance < nearest) {
				victim = pilot;
				nearest = distance;
			}
		}
		if (!victim) return;
		desired.copy(victim.object.position).sub(targetCenter);
		const range = desired.length();
		desired.normalize();
		slewDirection(target.aim, desired, 1.6 * dt, slewAxis);
		if (time < target.nextAttack || range < target.radius || target.aim.dot(desired) < 0.997) return;
		if (target.weapon === 'missile') {
			if (range > 570 || time < victim.flareUntil) return;
			target.nextAttack = time + 6;
		} else {
			if (range > 300) return;
			target.nextAttack = time + 0.52;
		}
		spawnShot(target.weapon, targetCenter, target.aim, true, undefined, victim);
	}

	function removeTarget(target: Target) {
		targetGroup.remove(target.object);
		targets.splice(targets.indexOf(target), 1);
		for (const pilot of pilots) {
			if (pilot.lockTarget !== target) continue;
			pilot.lockTarget = undefined;
			pilot.lockTime = 0;
		}
	}

	function intersects(center: THREE.Vector3, radius: number) {
		segment.closestPointToPoint(center, true, closest);
		return closest.distanceToSquared(center) < radius * radius;
	}

	function updateShots(dt: number) {
		for (let index = shots.length - 1; index >= 0; index--) {
			const shot = shots[index];
			shot.life -= dt;
			if (shot.kind === 'missile' && shot.guided) {
				if (shot.enemy
					? !shot.victim || shot.victim.state !== 'flying' || time < shot.victim.flareUntil
					: !targets.includes(shot.target!)) {
					shot.guided = false;
				} else {
					if (shot.enemy) desired.copy(shot.victim!.object.position);
					else centerOf(shot.target!, desired);
					desired.sub(shot.mesh.position).normalize();
					slewDirection(shot.direction, desired, missile.turnRate * dt, slewAxis);
					shot.mesh.quaternion.setFromUnitVectors(forward, shot.direction);
				}
			}

			const velocity = shot.kind === 'gun' ? gun.speed : shot.kind === 'missile' ? missile.speed : 32;
			segment.start.copy(shot.mesh.position);
			shot.mesh.position.addScaledVector(shot.direction, velocity * dt);
			segment.end.copy(shot.mesh.position);
			let hit = false;
			if (shot.life > 0 && (shot.kind === 'gun' || shot.guided)) {
				if (shot.enemy) {
					const victim = shot.kind === 'missile' ? shot.victim : [...pilots].find(
						(pilot) => pilot.state === 'flying' && intersects(pilot.object.position, 2.3)
					);
					if (victim?.state === 'flying' && intersects(victim.object.position, 2.3)) {
						hit = true;
						victim.health = Math.max(0, victim.health - (shot.kind === 'gun' ? gun.enemyDamage : missile.enemyDamage));
						if (victim.health === 0) victim.state = 'destroyed';
					}
				} else {
					const victim = targets.find((target) =>
						(shot.kind === 'gun' || shot.target === target) && intersects(centerOf(target, targetCenter), target.radius)
					);
					if (victim) {
						victim.health = Math.max(0, victim.health - (shot.kind === 'gun' ? gun.damage : missile.damage));
						if (victim.health === 0) removeTarget(victim);
						hit = true;
					}
				}
			}
			if (hit || shot.life <= 0 || shot.mesh.position.y < 0) {
				scene.remove(shot.mesh);
				shots.splice(index, 1);
			}
		}
	}

	function stepPilot(pilot: Pilot, dt: number, controls: FlightControls) {
		if (pilot.state === 'ready' && (controls.missile || controls.flare || controls.pitch || controls.yaw || controls.roll || controls.throttle)) {
			pilot.state = 'flying';
		}
		if (pilot.state !== 'flying') return;
		pilot.speed = THREE.MathUtils.clamp(pilot.speed + controls.throttle * 36 * dt, 32, 120);
		const yaw = THREE.MathUtils.clamp(
			controls.yaw * standardTurnRate + controls.roll * quickTurnRate, -quickTurnRate, quickTurnRate
		);
		pilot.object.quaternion.premultiply(turn.setFromAxisAngle(worldUp, yaw * dt));
		pilot.object.quaternion.multiply(turn.setFromAxisAngle(localRight, controls.pitch * standardTurnRate * dt)).normalize();
		pilot.airframe.rotation.z = THREE.MathUtils.damp(
			pilot.airframe.rotation.z, maxBank * yaw / quickTurnRate, 9, dt
		);
		pilot.direction.copy(forward).applyQuaternion(pilot.object.quaternion);
		pilot.object.position.addScaledVector(pilot.direction, pilot.speed * dt);
		if (pilot.object.position.y < Math.max(0, terrainHeight(pilot.object.position.x, pilot.object.position.z, seed)) + 1.2) {
			pilot.state = 'crashed';
			return;
		}

		updateLock(pilot, dt);
		pilot.cooldown -= dt;
		if (pilot.cooldown <= 0 && findForwardTarget(pilot, gun.autoRange, gun.autoDot)) {
			spawnShot('gun', launchDirection.copy(pilot.object.position).addScaledVector(pilot.direction, 5), pilot.direction);
			pilot.cooldown = gun.interval;
		}
		if (!controls.missile) pilot.missileFired = false;
		if (controls.missile && !pilot.missileFired && pilot.lockTarget && pilot.lockTime >= missile.lockTime && time >= pilot.nextMissile) {
			spawnShot('missile', launchDirection.copy(pilot.object.position).addScaledVector(pilot.direction, 5), pilot.direction, false, pilot.lockTarget);
			pilot.nextMissile = time + missile.interval;
			pilot.missileFired = true;
		}
		if (!controls.flare) pilot.flareFired = false;
		if (controls.flare && !pilot.flareFired && time >= pilot.nextFlare) {
			pilot.nextFlare = time + flare.interval;
			pilot.flareUntil = time + flare.activeTime;
			pilot.flareFired = true;
			for (const side of [-1, 1]) {
				launchDirection.set(side * 0.55, -0.28, 1).normalize().applyQuaternion(pilot.object.quaternion);
				spawnShot('flare', pilot.object.position, launchDirection);
			}
		}
	}

	function step(dt: number, controls: FlightControls) {
		if (!targets.length) return;
		const assist = localAssist?.();
		stepPilot(local, dt, assist ? {
			...controls, pitch: assist.pitch || controls.pitch, yaw: assist.yaw || controls.yaw,
			roll: assist.roll || controls.roll, throttle: assist.throttle || controls.throttle,
			missile: assist.missile || controls.missile,
			flare: assist.flare || controls.flare
		} : controls);
		for (const pilot of pilots) if (pilot.controls) stepPilot(pilot, dt, pilot.controls());
		if (![...pilots].some((pilot) => pilot.state === 'flying')) return;
		time += dt;
		for (const target of targets) {
			if (target.flightPhase === undefined) continue;
			target.object.position.x += Math.sin(time * 0.8 + target.flightPhase) * 9 * dt;
			target.object.position.z -= 12 * dt;
		}

		for (const target of targets) updateEnemyAttack(target, dt);
		updateShots(dt);
		if (!targets.length) {
			for (const pilot of pilots) if (pilot.state === 'flying' || pilot.state === 'ready') pilot.state = 'complete';
		}
	}

	function screenPoint(point: THREE.Vector3, camera: THREE.Camera): ScreenPoint | undefined {
		point.project(camera);
		if (Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || Math.abs(point.z) > 1) return;
		return { x: (point.x + 1) * 50, y: (1 - point.y) * 50 };
	}

	function statusFor(pilot: Pilot, gamepad = false): FlightStatus {
		const target = pilot.state === 'flying' ? pilot.lockTarget : undefined;
		const lock = !target ? 'searching' : pilot.lockTime >= missile.lockTime ? 'locked' : 'acquiring';
		const aim = pilot.state === 'ready' || pilot.state === 'flying'
			? screenPoint(aimPoint.copy(pilot.object.position).addScaledVector(pilot.direction, 70), pilot.camera)
			: undefined;
		return {
			speed: Math.round(pilot.speed), altitude: Math.round(pilot.object.position.y), remaining: targets.length,
			gamepad, state: pilot.state, health: pilot.health, lock,
			missileWait: Math.max(0, pilot.nextMissile - time), flareWait: Math.max(0, pilot.nextFlare - time),
			incoming: shots.some((shot) => shot.victim === pilot && shot.kind === 'missile' && shot.guided),
			aim,
			marker: target ? screenPoint(centerOf(target, targetCenter), pilot.camera) : undefined,
			targetHealth: target ? Math.ceil(100 * target.health / target.maxHealth) : undefined
		};
	}

	function renderRemote(pilot: Pilot) {
		const output = pilot.output;
		if (!remoteRenderer || !output) return;
		remoteRenderer.render(scene, pilot.camera);
		const { context, canvas: surface } = output;
		const { width, height } = surface;
		context.drawImage(remoteRenderer.domElement, 0, 0);
		const status = statusFor(pilot);
		context.fillStyle = '#12282fdd';
		context.fillRect(0, 0, width, 35);
		context.fillStyle = '#fff4d8';
		context.font = 'bold 17px system-ui';
		context.fillText(`P${pilot.slot + 1}   |   기체 ${status.health}%   |   표적 ${status.remaining}   |   ${status.lock === 'locked' ? '락온 완료' : '표적 탐색'}`, 12, 24);
		context.fillText(`미사일 ${status.missileWait.toFixed(1)}초   플레어 ${status.flareWait.toFixed(1)}초`, 12, height - 14);
		context.strokeStyle = '#fff4d8';
		if (status.aim) {
			context.beginPath();
			context.arc(width * status.aim.x / 100, height * status.aim.y / 100, 10, 0, Math.PI * 2);
			context.stroke();
		}
		if (status.marker) {
			const x = width * status.marker.x / 100;
			const y = height * status.marker.y / 100;
			context.strokeRect(x - 12, y - 12, 24, 24);
			context.fillText(`${status.targetHealth}%`, x + 17, y + 6);
		}
		if (status.incoming) {
			context.fillStyle = '#ff826e';
			context.fillText('적 미사일 접근', width / 2 - 57, 65);
		}
		if (status.state === 'crashed' || status.state === 'destroyed' || status.state === 'complete') {
			context.fillText(status.state === 'complete' ? '표적 전부 격파' : '기체 상실 · 호스트 재시작 대기', width / 2 - 110, height * 0.36);
		}
	}

	function joinPilot(slot: number, controls: () => FlightControls) {
		const model = templates.get('player');
		if (!model || pilots.size >= 4) throw Error('플레이어 슬롯을 열 수 없습니다.');
		const surface = document.createElement('canvas');
		surface.width = 640;
		surface.height = 360;
		const context = surface.getContext('2d');
		if (!context) throw Error('원격 출력 캔버스를 열 수 없습니다.');
		if (!remoteRenderer) {
			remoteRenderer = new THREE.WebGLRenderer({ antialias: false });
			remoteRenderer.setSize(surface.width, surface.height, false);
		}
		const pilot = createPilot(slot, controls);
		pilot.camera.aspect = surface.width / surface.height;
		pilot.camera.updateProjectionMatrix();
		pilot.airframe.add(model.clone());
		pilot.object.add(pilot.airframe);
		resetPilot(pilot);
		if (!targets.length) pilot.state = 'complete';
		const stream = surface.captureStream(30);
		pilot.output = { canvas: surface, context, stream };
		pilots.add(pilot);
		scene.add(pilot.object);
		return { stream, close: () => {
			pilots.delete(pilot);
			scene.remove(pilot.object);
			stream.getTracks().forEach((track) => track.stop());
		} };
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
		for (const pilot of pilots) updateCamera(pilot, dt);
		renderer.render(scene, camera);
		if (now >= nextRemoteFrame) {
			nextRemoteFrame = now + 1000 / 30;
			for (const pilot of pilots) if (pilot.output) renderRemote(pilot);
		}
		if (now - lastReport >= 100) {
			report(statusFor(local, controls.gamepad));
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
		local.airframe.add(templates.get('player')!);
		local.object.add(local.airframe);
		restart();
		frameId = requestAnimationFrame(frame);
	}).catch((error: unknown) => {
		if (active) fail(error);
	});

	return { joinPilot, configureInput: input.configure, suspendInput: input.suspend, setLocalAssist: (read?: () => FlightControls) => { localAssist = read; }, dispose() {
		active = false;
		cancelAnimationFrame(frameId);
		observer.disconnect();
		input.dispose();
		for (const model of templates.values()) disposeModel(model);
		for (const island of terrain.children) (island as THREE.Mesh).geometry.dispose();
		terrainMaterial.dispose();
		disposeModel(water);
		for (const geometry of [shotGeometry, missileGeometry, flareGeometry]) geometry.dispose();
		for (const material of [shotMaterial, enemyGunMaterial, missileMaterial, enemyMissileMaterial, flareMaterial]) {
			material.dispose();
		}
		sky.dispose();
		for (const pilot of pilots) pilot.output?.stream.getTracks().forEach((track) => track.stop());
		remoteRenderer?.dispose();
		renderer.dispose();
	} };
}
