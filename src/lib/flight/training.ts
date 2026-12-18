import { damageBarDuration, recordDamage, trailingHealth, type DamageBar } from './damage-bar';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { bindFlightInput, type FlightControls } from './input';
import { flare, gun, missile, slewDirection } from './weapons';
import { rasterWidth, rasterHeight } from './display';
import { createWreckage } from './wreckage';
import { createWaterEffects } from './water-effects';
import { createMissileSmoke } from './missile-smoke';
import { createTerrain } from './terrain';
import { createFighterManeuver } from './fighter-ai';
import { createFlightAudio } from './flight-audio';
import { createTurret } from './turret';

const models = ['player', 'fighter', 'carrier', 'cruiser', 'aegis', 'gatling', 'missile'] as const;
type Model = (typeof models)[number];
type ScreenPoint = { x: number; y: number };
type RadarMark = ScreenPoint & { kind: 'enemy' | 'ally' };
type EdgeMarker = ScreenPoint & { angle: number };
type Radar = { heading: number; contacts: RadarMark[]; islands: (ScreenPoint & { radius: number })[] };
type EnemyModel = Exclude<Model, 'player'>;
type Target = {
	kind: EnemyModel;
	patrol: 'air' | 'sea' | 'tower';
	homeX: number;
	homeZ: number;
	patrolAngle: number;
	heading: number;
	carrier?: Target;
	cruiseAltitude?: number;
	nextLaunch?: number;
	patrolSpeed: number;
	phase: number;
	velocity: THREE.Vector3;
	health: number;
	maxHealth: number;
	damageBar?: DamageBar;
	object: THREE.Group;
	radius: number;
	weapon: 'gun' | 'missile' | 'none';
	aim: THREE.Vector3;
	nextAttack: number;
	maneuver?: ReturnType<typeof createFighterManeuver>;
	turret?: ReturnType<typeof createTurret>;
	attackPass: boolean;
	lockVictim?: Pilot;
	lockSince: number;
};
type EnemyWreck = {
	target: Target;
	age: number;
	wreckage?: ReturnType<typeof createWreckage>;
	falling: boolean;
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
	smokeDelay: number;
};
export type FlightStatus = {
	state: 'ready' | 'returning' | 'flying' | 'complete' | 'falling' | 'crashed';
	canStart: boolean;
	text: FlightText;
};

type FlightText = {
	altitude?: string;
	weapons?: string;
	warning?: string;
	message?: string;
};

type FlightHud = {
	lock: 'searching' | 'acquiring' | 'locked';
	aim?: ScreenPoint;
	marker?: ScreenPoint;
	radar: Radar;
	edges: EdgeMarker[];
};

type Pilot = ReturnType<typeof createPilot>;
function createPilot(slot: number, controls?: () => FlightControls) {
	return {
		slot, controls, object: new THREE.Group(), airframe: new THREE.Group(), camera: new THREE.PerspectiveCamera(38, 1, 0.3, 550),
		cameraHeading: 0, wreckage: createWreckage(), returnFrom: new THREE.Vector3(), returnView: undefined as THREE.Vector3 | undefined, fallVelocity: new THREE.Vector3(),
		direction: new THREE.Vector3(0, 0, -1), state: 'ready' as FlightStatus['state'],
		speed: cruiseSpeed, health: playerHealth, damageBar: undefined as DamageBar | undefined, cooldown: 0, lockTarget: undefined as Target | undefined,
		lockTime: 0, nextMissile: 0, nextFlare: 0, flareUntil: 0,
		missileFired: false, flareFired: false,
		output: undefined as { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D; stream: MediaStream } | undefined
	};
}

const forward = new THREE.Vector3(0, 0, -1);
const worldUp = new THREE.Vector3(0, 1, 0);
const localRight = new THREE.Vector3(1, 0, 0);
const pitchRate = 1.15;
const quickTurnRate = 2.1;
const maxBank = Math.PI / 4;
const playerHealth = 100;
const cruiseSpeed = 65;
const fighterSpeedRatio = 0.8;
const carrierLaunchInterval = 12;
const carrierFighterLimit = 2;
const enemyHealth: Record<Exclude<Model, 'player'>, number> = {
	fighter: 100, gatling: 130, missile: 130, cruiser: 180, aegis: 200, carrier: 260
};
const tick = 1 / 60;
const returnDuration = 4.7;
const flyInTime = 2.2;
const returnSpeed = 188;
const radarRange = 750;
const cameraOffset = new THREE.Vector3(0, 120, 100);
const cameraView = new THREE.Vector3(0, -135, -145);
export function startTraining(canvas: HTMLCanvasElement, modelUrl: (kind: Model) => string, skyUrl: string, report: (status: FlightStatus) => void, fail: (error: unknown) => void) {
	const localOutput = canvas.getContext('2d');
	if (!localOutput) throw Error('전투 출력 캔버스를 열 수 없습니다.');
	const renderer = new THREE.WebGLRenderer({ antialias: false });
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
	const audio = createFlightAudio(local.object.position);
	let remoteRenderer: THREE.WebGLRenderer | undefined;
	let nextRemoteFrame = 0;
	let localAssist: (() => FlightControls) | undefined;
	const light = new THREE.DirectionalLight(0xffe3c0, 2.2);
	light.position.set(-90, 150, -80);
	scene.add(new THREE.HemisphereLight(0xd9efff, 0x475b54, 1.55), light);

	const seed = 581;
	const terrain = createTerrain(seed);
	const terrainAt = terrain.heightAt;
	const groundAt = (x: number, z: number) => Math.max(0, terrainAt(x, z));
	const waterEffects = createWaterEffects(scene);
	const missileSmoke = createMissileSmoke(scene);
	const damagedAircraft = new Map<THREE.Object3D, { remaining: number; delay: number }>();
	const smokeDirection = new THREE.Vector3();
	const water = new THREE.Mesh(
		new THREE.PlaneGeometry(4800, 4800),
		new THREE.MeshStandardMaterial({ color: 0x39798a, roughness: 0.88 })
	);
	water.rotation.x = -Math.PI / 2;
	scene.add(terrain.group, water);

	scene.add(local.object);
	const targetGroup = new THREE.Group();
	scene.add(targetGroup);
	const templates = new Map<Model, THREE.Object3D>();
	let targets: Target[] = [];
	const enemyWrecks: EnemyWreck[] = [];
	let battleStarted = false;
	let returnFlight: { origin: THREE.Vector3; elapsed: number; aircraftEntered: boolean } | undefined;
	const returnCenter = new THREE.Vector3();
	const formationPosition = new THREE.Vector3();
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
	const patrolOffset = new THREE.Vector3();
	const cameraLook = new THREE.Vector3();
	const aimPoint = new THREE.Vector3();
	const viewPoint = new THREE.Vector3();
	const segment = new THREE.Line3();
	const closest = new THREE.Vector3();
	const targetCenter = new THREE.Vector3();
	const spawnFrustum = new THREE.Frustum();
	const spawnMatrix = new THREE.Matrix4();
	const spawnBounds = new THREE.Sphere();
	const spawnCandidate = new THREE.Vector3();
	const gunAim = new THREE.Vector3();
	const turretOrigin = new THREE.Vector3();
	const turretTarget = new THREE.Vector3();
	const turn = new THREE.Quaternion();
	let time = 0;
	let hudTime = 0;
	let frameId = 0;
	let lastFrame = 0;
	let accumulator = 0;
	let lastReport = 0;

	function place(
		kind: EnemyModel, x: number, y: number, z: number, radius: number, phase = 0, carrier?: Target
	) {
		const object = new THREE.Group();
		object.add(templates.get(kind)!.clone());
		object.position.set(x, y, z);
		object.rotation.order = 'YXZ';
		const heading = carrier?.object.rotation.y ?? 0;
		object.rotation.y = heading;
		targetGroup.add(object);
		const weapon = kind === 'carrier' ? 'none'
			: kind === 'missile' || kind === 'aegis' ? 'missile' : 'gun';
		const patrol = kind === 'fighter' ? 'air' : kind === 'gatling' || kind === 'missile' ? 'tower' : 'sea';
		const health = enemyHealth[kind];
		targets.push({
			kind, patrol, object, radius, phase, homeX: x, homeZ: z,
			carrier, heading, cruiseAltitude: carrier ? 47 : undefined,
			nextLaunch: kind === 'carrier' ? time + 8 : undefined,
			patrolAngle: 0, patrolSpeed: patrol === 'air' ? cruiseSpeed * fighterSpeedRatio : 2.88,
			weapon, aim: forward.clone().applyAxisAngle(worldUp, heading), velocity: new THREE.Vector3(),
			nextAttack: 0.8, health, maxHealth: health, damageBar: undefined,
			maneuver: patrol === 'air' ? createFighterManeuver(phase % 2 !== 0, phase % 2 === 0 ? -1 : 1) : undefined,
			turret: createTurret(object), attackPass: false, lockSince: 0
		});
	}

	function updateCamera(pilot: Pilot, dt: number) {
		const { direction } = pilot;
		const horizontal = Math.hypot(direction.x, direction.z);
		const desiredHeading = pilot.returnView || pilot.state === 'ready'
			? 0 : horizontal > 0.1 ? Math.atan2(-direction.x, -direction.z) : pilot.cameraHeading;
		const delta = desiredHeading - pilot.cameraHeading;
		pilot.cameraHeading += Math.atan2(Math.sin(delta), Math.cos(delta)) * (1 - Math.exp(-2.05 * dt));
		cameraGoal.copy(cameraOffset).applyAxisAngle(worldUp, pilot.cameraHeading)
			.add(pilot.returnView ?? pilot.object.position);
		pilot.camera.position.lerp(cameraGoal, 1 - Math.exp(-7 * dt));
		cameraLook.copy(cameraView).applyAxisAngle(worldUp, pilot.cameraHeading).add(pilot.camera.position);
		pilot.camera.lookAt(cameraLook);
	}

	function formationAt(pilot: Pilot, origin: THREE.Vector3, result: THREE.Vector3) {
		return result.set(origin.x + (pilot.slot === 0 ? 0 : (pilot.slot - 2) * 26), 55 + pilot.slot * 5, origin.z + pilot.slot * 11);
	}

	function resetPilot(pilot: Pilot, model: THREE.Object3D, origin: THREE.Vector3) {
		pilot.wreckage.clear();
		pilot.wreckage.reset(pilot.airframe, model);
		pilot.fallVelocity.set(0, 0, 0);
		formationAt(pilot, origin, pilot.object.position);
		pilot.object.quaternion.identity();
		pilot.airframe.rotation.z = 0;
		pilot.direction.copy(forward);
		if (!pilot.returnView) {
			pilot.cameraHeading = 0;
			pilot.camera.position.copy(pilot.object.position).add(cameraOffset);
		}
		Object.assign(pilot, {
			state: 'ready', speed: cruiseSpeed, health: playerHealth, damageBar: undefined, cooldown: 0, lockTarget: undefined,
			lockTime: 0, nextMissile: 0, nextFlare: 0, flareUntil: 0,
			missileFired: false, flareFired: false
		});
		updateCamera(pilot, tick);
	}

	function restart() {
		if (!battleStarted || returnFlight || local.state === 'falling') return;
		battleStarted = false;
		returnFlight = { origin: local.object.position.clone(), elapsed: 0, aircraftEntered: false };
		for (const pilot of pilots) prepareReturn(pilot);
		input.reset();
	}

	function prepareReturn(pilot: Pilot) {
		pilot.returnFrom.copy(pilot.object.position);
		pilot.returnView = pilot.returnFrom.clone();
		pilot.state = 'returning';
	}

	function stepReturn(dt: number) {
		const flight = returnFlight;
		if (!flight) return;
		flight.elapsed = Math.min(flight.elapsed + dt, returnDuration);
		const progress = flight.elapsed / returnDuration;
		const regroup = THREE.MathUtils.smoothstep(progress, 0, 0.76);
		returnCenter.copy(flight.origin);
		for (const pilot of pilots) {
			formationAt(pilot, returnCenter, formationPosition);
			pilot.returnView!.copy(pilot.returnFrom).lerp(formationPosition, regroup)
				.addScaledVector(forward, flight.elapsed * returnSpeed);
		}
		if (flight.elapsed >= flyInTime) {
			if (!flight.aircraftEntered) {
				flight.aircraftEntered = true;
				const model = templates.get('player')!;
				for (const pilot of pilots) {
					resetPilot(pilot, model, returnCenter);
					pilot.state = 'returning';
				}
			}

			const flyIn = (flight.elapsed - flyInTime) / (returnDuration - flyInTime);
			for (const pilot of pilots) {
				pilot.object.position.copy(pilot.returnView!);
				pilot.object.position.z += 255 * (1 - flyIn) ** 2;
			}
		}
		if (flight.elapsed < returnDuration) return;
		for (const pilot of pilots) {
			pilot.returnView = undefined;
			pilot.state = 'ready';
		}
		returnFlight = undefined;
	}

	function sweepOldEncounter(dt: number) {
		if (!targets.length && !shots.length) return;
		time += dt;
		for (let index = targets.length - 1; index >= 0; index--) {
			const enemy = targets[index];
			patrolTarget(enemy, dt);
			updateEnemyAttack(enemy, dt);
			const { x, y, z } = enemy.object.position;
			const distant = [...pilots].every((pilot) => {
				const view = pilot.returnView ?? pilot.object.position;
				return Math.hypot(view.x - x, view.z - z) > 560;
			});
			if (distant && outsidePlayerViews(x, y, z, enemy.radius + 12)) {
				enemy.object.removeFromParent();
				targets.splice(index, 1);
			}
		}
		updateShots(dt);
	}

	function outsidePlayerViews(x: number, y: number, z: number, radius: number) {
		spawnBounds.center.set(x, y, z);
		spawnBounds.radius = radius;
		for (const { camera } of pilots) {
			camera.updateMatrixWorld(true);
			spawnMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
			spawnFrustum.setFromProjectionMatrix(spawnMatrix);
			if (spawnFrustum.intersectsSphere(spawnBounds)) return false;
		}
		return true;
	}

	function encounterPoint(x: number, y: number, z: number, radius: number, sea = false) {
		for (let distance = 0; distance <= 1250; distance += 55) {
			for (let side = 0; side < 8; side++) {
				const angle = side * Math.PI / 4;
				const px = x + distance * Math.cos(angle);
				const pz = z + distance * Math.sin(angle);
				const point = sea ? terrain.openWaterNear(px, pz) : { x: px, z: pz };
				spawnCandidate.set(point.x, y, point.z);
				if (!outsidePlayerViews(point.x, y, point.z, radius)) continue;
				if (targets.some(({ object }) => object.position.distanceToSquared(spawnCandidate) < (radius + 25) ** 2)) continue;
				return point;
			}
		}
	}

	function startEncounter() {
		if (battleStarted || returnFlight || targets.length || !templates.has('player') || local.state !== 'ready') return;
		time = 0;
		for (const shot of shots) shot.mesh.removeFromParent();
		shots.length = 0;
		audio.unlock();
		const origin = local.object.position;
		for (const [index, side] of [-1, 1].entries()) {
			const altitude = origin.y + index * 11;
			const point = encounterPoint(origin.x + side * 170, altitude, origin.z - (index === 0 ? 140 : 440), 12);
			if (point) place('fighter', point.x, altitude, point.z, 5, index);
		}
		for (const [kind, side] of [['gatling', -1], ['missile', 1]] as const) {
			const island = terrain.nearestIsland(origin.x + side * 225, origin.z - 300, ({ x, z }) =>
				outsidePlayerViews(x, terrainAt(x, z) + 5, z, 18)
				&& !targets.some(({ homeX, homeZ }) => homeX === x && homeZ === z)
			);
			if (island) place(kind, island.x, terrainAt(island.x, island.z), island.z, 6);
		}
		for (const [kind, x, z, radius] of [
			['cruiser', 140, -305, 16], ['aegis', -150, -410, 16], ['carrier', 100, -510, 25]
		] as const) {
			const point = encounterPoint(origin.x + x, 5, origin.z + z, radius + 18, true);
			if (point) place(kind, point.x, 0, point.z, radius);
		}
		battleStarted = true;
		for (const pilot of pilots) pilot.state = 'flying';
		input.reset();
	}

	const input = bindFlightInput(restart);

	function centerOf(target: Target, result: THREE.Vector3) {
		result.copy(target.object.position);
		if (target.patrol !== 'air') result.y += 3;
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
		if (kind !== 'flare') audio.play(kind, origin);
		shots.push({
			mesh, direction: heading, kind, enemy, target, victim, guided: isMissile, smokeDelay: 0,
			life: isGun ? gun.lifetime : isMissile ? missile.lifetime : flare.activeTime
		});
	}

	function nearestFlyingPilot(position: THREE.Vector3) {
		let victim: Pilot | undefined;
		let nearest = Infinity;
		for (const pilot of pilots) {
			if (pilot.state !== 'flying') continue;
			const distance = pilot.object.position.distanceToSquared(position);
			if (distance < nearest) {
				victim = pilot;
				nearest = distance;
			}
		}
		return victim;
	}

	function updateEnemyAttack(target: Target, dt: number, victim?: Pilot) {
		target.turret?.step(dt);
		if (target.weapon === 'none' || (target.cruiseAltitude !== undefined && target.object.position.y < target.cruiseAltitude)) return;
		centerOf(target, targetCenter);
		if (!victim) {
			target.lockVictim = undefined;
			if (target.patrol === 'tower') {
				desired.set(Math.sin(time * 0.45 + target.phase), 0, -Math.cos(time * 0.45 + target.phase));
				if (target.turret) {
					turretTarget.copy(targetCenter).addScaledVector(desired, 100);
					target.turret.aim(turretTarget, dt);
				} else {
					slewDirection(target.aim, desired, 1.6 * dt, slewAxis);
					target.object.rotation.y = Math.atan2(-target.aim.x, -target.aim.z);
				}
			}
			return;
		}
		const range = victim.object.position.distanceTo(targetCenter);
		desired.copy(victim.object.position).sub(targetCenter).normalize();
		let aligned = false;
		if (target.maneuver) {
			target.maneuver.aimAt(victim, targetCenter, gunAim);
			target.aim.copy(target.velocity).normalize();
			aligned = target.attackPass && target.aim.dot(gunAim) >= 0.985;
		} else if (target.turret) {
			target.turret.aim(victim.object.position, dt);
			target.turret.sight(turretOrigin, target.aim);
			desired.copy(victim.object.position).sub(turretOrigin).normalize();
			aligned = target.aim.dot(desired) >= 0.997;
		} else {
			slewDirection(target.aim, desired, 1.6 * dt, slewAxis);
			if (target.patrol === 'tower') target.object.rotation.y = Math.atan2(-target.aim.x, -target.aim.z);
			aligned = target.aim.dot(desired) >= 0.997;
		}
		if (target.weapon === 'missile') {
			if (!aligned || time < target.nextAttack || range > 570 || range < target.radius || time < victim.flareUntil) {
				target.lockVictim = undefined;
				return;
			}
			if (target.lockVictim !== victim) {
				target.lockVictim = victim;
				target.lockSince = time;
				audio.play('warning', undefined, victim.slot);
				return;
			}
			if (time - target.lockSince < 0.6) return;
			target.lockVictim = undefined;
			target.nextAttack = time + 6;
		} else {
			if (!aligned || time < target.nextAttack || range < target.radius || range > 300) return;
			target.nextAttack = Math.max(time - dt, target.nextAttack) + gun.interval;
		}
		spawnShot(target.weapon, target.turret ? turretOrigin : targetCenter, target.aim, true, undefined, victim);
		target.turret?.fired();
	}

	function removeTarget(target: Target) {
		const wreck: EnemyWreck = { target, age: 0, falling: target.patrol === 'air' };
		enemyWrecks.push(wreck);
		if (target.patrol === 'sea') {
			waterEffects.splash(target.object.position.x, target.object.position.z, target.radius * 0.22);
		} else {
			const wreckage = createWreckage();
			wreck.wreckage = wreckage;
			wreckage.capture(target.object);
			if (wreck.falling) {
				beginDescent(target.velocity);
				wreckage.hit(scene, closest, target.object.position, target.velocity);
			} else {
				wreckage.impact(scene, target.object.position, target.velocity);
			}
		}
		targets.splice(targets.indexOf(target), 1);
		for (const pilot of pilots) {
			if (pilot.lockTarget !== target) continue;
			pilot.lockTarget = undefined;
			pilot.lockTime = 0;
		}
	}

	function clearEnemyWrecks() {
		for (const wreck of enemyWrecks) {
			wreck.wreckage?.clear();
			wreck.target.object.removeFromParent();
		}
		enemyWrecks.length = 0;
	}

	function launchCarrierFighter(carrier: Target) {
		if (carrier.nextLaunch === undefined || time < carrier.nextLaunch) return;
		const airborne = targets.filter((target) => target.carrier === carrier).length;
		if (airborne >= carrierFighterLimit) return;

		const position = carrier.object.localToWorld(patrolOffset.set(0, 4.2, -12));
		if (!outsidePlayerViews(position.x, position.y, position.z, 12)) return;
		carrier.nextLaunch = time + carrierLaunchInterval;
		place('fighter', position.x, position.y, position.z, 5, airborne, carrier);
	}

	function patrolTarget(target: Target, dt: number, pursuit?: Pilot) {
		if (target.patrol === 'tower') return;
		if (target.maneuver) {
			if (pursuit) target.patrolSpeed = pursuit.speed * fighterSpeedRatio;
			const altitude = target.cruiseAltitude;
			const climbing = altitude !== undefined && target.object.position.y < altitude;
			if (pursuit && !climbing) {
				const ahead = patrolOffset.copy(target.object.position).addScaledVector(target.velocity, 1);
				target.attackPass = target.maneuver.update(
					dt, target.object, target.velocity, target.patrolSpeed, pursuit, groundAt(ahead.x, ahead.z)
				);
				return;
			}
			target.attackPass = false;
			const climb = climbing ? Math.min(16, (altitude - target.object.position.y) / dt) : 0;
			if (!climbing) target.object.rotateOnWorldAxis(worldUp, 0.24 * dt);
			target.velocity.set(0, 0, -target.patrolSpeed).applyAxisAngle(worldUp, target.object.rotation.y);
			target.velocity.y = climb;
			target.object.position.addScaledVector(target.velocity, dt);
			target.object.rotation.x = Math.atan2(climb, target.patrolSpeed);
			return;
		}
		const radius = 15;
		const side = target.phase === 0 ? 1 : -1;
		target.patrolAngle += target.patrolSpeed / radius * dt;
		const angle = target.patrolAngle;
		patrolOffset.set(side * radius * (1 - Math.cos(angle)), 0, -radius * Math.sin(angle));
		patrolOffset.applyAxisAngle(worldUp, target.heading);
		target.object.position.x = target.homeX + patrolOffset.x;
		target.object.position.z = target.homeZ + patrolOffset.z;
		target.velocity.set(side * target.patrolSpeed * Math.sin(angle), 0, -target.patrolSpeed * Math.cos(angle))
			.applyAxisAngle(worldUp, target.heading);
		target.object.rotation.y = Math.atan2(-target.velocity.x, -target.velocity.z);
	}

	function beginDescent(velocity: THREE.Vector3) {
		velocity.multiplyScalar(0.48);
		velocity.y = Math.min(-5, velocity.y);
	}

	function descend(object: THREE.Object3D, velocity: THREE.Vector3, dt: number) {
		object.rotateOnWorldAxis(worldUp, 0.65 * dt);
		velocity.y -= 15 * dt;
		const drag = Math.exp(-0.55 * dt);
		velocity.x *= drag;
		velocity.z *= drag;
		object.position.addScaledVector(velocity, dt);
		const ground = groundAt(object.position.x, object.position.z) + 1.2;
		if (object.position.y > ground) return false;
		object.position.y = ground;
		return true;
	}

	function playCrashImpact(position: THREE.Vector3) {
		const waterImpact = terrainAt(position.x, position.z) <= 0;
		audio.play(waterImpact ? 'waterImpact' : 'groundImpact', position);
		if (waterImpact) waterEffects.splash(position.x, position.z, 4);
	}

	function stepEnemyWrecks(dt: number) {
		for (let index = enemyWrecks.length - 1; index >= 0; index--) {
			const wreck = enemyWrecks[index];
			const { target, wreckage } = wreck;
			const { object, velocity } = target;
			wreck.age += dt;
			if (wreckage) {
				if (wreck.falling && descend(object, velocity, dt)) {
					wreck.falling = false;
					playCrashImpact(object.position);
					wreckage.impact(scene, object.position, velocity);
				}
				wreckage.step(dt, terrainAt, waterEffects.splash);
				if (!wreck.falling && wreck.age > 8 && ![...pilots].some((pilot) =>
					Math.hypot(pilot.object.position.x - object.position.x, pilot.object.position.z - object.position.z) <= 900
				)) {
					wreckage.clear();
					object.removeFromParent();
					enemyWrecks.splice(index, 1);
				}
				continue;
			}
			object.rotateZ(0.12 * dt);
			object.rotateX(-0.065 * dt);
			object.position.y -= (1.2 + wreck.age * 1.15) * dt;
			if (wreck.age >= 8) {
				object.removeFromParent();
				enemyWrecks.splice(index, 1);
			}
		}
	}

	function intersects(center: THREE.Vector3, radius: number) {
		segment.closestPointToPoint(center, true, closest);
		return closest.distanceToSquared(center) < radius * radius;
	}

	function canBeHit(pilot: Pilot) {
		return pilot.state === 'flying' || pilot.state === 'falling';
	}

	function hitPilot(pilot: Pilot, shot: Shot, point: THREE.Vector3) {
		if (shot.kind === 'missile') {
			startHitSmoke(pilot.object);
			audio.play('missileHit', point);
		}
		pilot.damageBar = recordDamage(pilot.damageBar, pilot.health, hudTime);
		pilot.health = Math.max(0, pilot.health - (shot.kind === 'gun' ? gun.damage : missile.damage));
		if (pilot.health > 0) return;
		if (pilot.state === 'flying') {
			pilot.state = 'falling';
			beginDescent(pilot.fallVelocity.copy(pilot.direction).multiplyScalar(pilot.speed));
		}
		pilot.wreckage.hit(scene, point, pilot.object.position, pilot.fallVelocity);
	}

	function impact(pilot: Pilot, momentum: THREE.Vector3) {
		pilot.object.position.y = groundAt(pilot.object.position.x, pilot.object.position.z) + 1.2;
		pilot.state = 'crashed';
		pilot.health = 0;
		pilot.speed = 0;
		playCrashImpact(pilot.object.position);
		pilot.wreckage.impact(scene, pilot.object.position, momentum);
	}

	function stepWreck(pilot: Pilot, dt: number) {
		if (pilot.state === 'falling') {
			if (descend(pilot.object, pilot.fallVelocity, dt)) impact(pilot, pilot.fallVelocity);
			else pilot.speed = pilot.fallVelocity.length();
		}
		pilot.wreckage.step(dt, terrainAt, waterEffects.splash);
	}

	function startHitSmoke(aircraft: THREE.Object3D) {
		damagedAircraft.set(aircraft, { remaining: missile.hitSmokeDuration, delay: 0 });
	}

	function stepHitSmoke(dt: number) {
		for (const [aircraft, smoke] of damagedAircraft) {
			smoke.remaining -= dt;
			if (smoke.remaining <= 0 || !aircraft.parent) {
				damagedAircraft.delete(aircraft);
				continue;
			}
			smoke.delay -= dt;
			if (smoke.delay > 0) continue;
			smokeDirection.copy(forward).applyQuaternion(aircraft.quaternion);
			missileSmoke.emit(aircraft.position, smokeDirection);
			smoke.delay += 0.09;
		}
	}

	function updateShots(dt: number) {
		for (let index = shots.length - 1; index >= 0; index--) {
			const shot = shots[index];
			shot.life -= dt;
			if (shot.kind === 'missile' && shot.life > 0) {
				shot.smokeDelay -= dt;
				if (shot.smokeDelay <= 0) {
					missileSmoke.emit(shot.mesh.position, shot.direction);
					shot.smokeDelay += missile.smokeInterval;
				}
			}
			if (shot.kind === 'missile' && shot.guided) {
				if (shot.enemy
					? !shot.victim || !canBeHit(shot.victim) || time < shot.victim.flareUntil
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
						(pilot) => canBeHit(pilot) && intersects(pilot.object.position, 2.3)
					);
					if (victim && canBeHit(victim) && intersects(victim.object.position, 2.3)) {
						hit = true;
						hitPilot(victim, shot, closest);
					}
				} else {
					const victim = targets.find((target) =>
						(shot.kind === 'gun' || shot.target === target) && intersects(centerOf(target, targetCenter), target.radius)
					);
					if (victim) {
						if (shot.kind === 'missile') {
							audio.play('missileHit', closest);
							if (victim.patrol === 'air') startHitSmoke(victim.object);
						}
						victim.damageBar = recordDamage(victim.damageBar, victim.health, hudTime);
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
		if (pilot.state !== 'flying') return;
		pilot.speed = THREE.MathUtils.clamp(pilot.speed + controls.throttle * 36 * dt, 32, 120);
		const yaw = THREE.MathUtils.clamp(
			(controls.yaw + controls.roll) * quickTurnRate, -quickTurnRate, quickTurnRate
		);
		pilot.object.quaternion.premultiply(turn.setFromAxisAngle(worldUp, yaw * dt));
		pilot.object.quaternion.multiply(turn.setFromAxisAngle(localRight, -controls.pitch * pitchRate * dt)).normalize();
		pilot.airframe.rotation.z = THREE.MathUtils.damp(
			pilot.airframe.rotation.z, maxBank * yaw / quickTurnRate, 9, dt
		);
		pilot.direction.copy(forward).applyQuaternion(pilot.object.quaternion);
		pilot.object.position.addScaledVector(pilot.direction, pilot.speed * dt);
		if (pilot.object.position.y <= groundAt(pilot.object.position.x, pilot.object.position.z) + 1.2) {
			impact(pilot, pilot.fallVelocity.copy(pilot.direction).multiplyScalar(pilot.speed));
			return;
		}

		updateLock(pilot, dt);
		pilot.cooldown -= dt;
		if (pilot.cooldown <= 0 && findForwardTarget(pilot, gun.autoRange, gun.autoDot)) {
			spawnShot('gun', launchDirection.copy(pilot.object.position).addScaledVector(pilot.direction, 5), pilot.direction);
			pilot.cooldown = Math.max(-dt, pilot.cooldown) + gun.interval;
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
			audio.play('flare', pilot.object.position);
			for (const side of [-1, 1]) {
				launchDirection.set(side * 0.55, -0.28, 1).normalize().applyQuaternion(pilot.object.quaternion);
				spawnShot('flare', pilot.object.position, launchDirection);
			}
		}
	}

	function step(dt: number, controls: FlightControls) {
		hudTime += dt;
		for (const pilot of pilots) stepWreck(pilot, dt);
		stepEnemyWrecks(dt);
		stepHitSmoke(dt);
		waterEffects.step(dt);
		missileSmoke.step(dt);
		if (!battleStarted) {
			if (returnFlight) stepReturn(dt);
			else for (const pilot of pilots) pilot.object.position.addScaledVector(forward, cruiseSpeed * dt);
			sweepOldEncounter(dt);
			return;
		}
		if (!targets.length) {
			updateShots(dt);
			return;
		}
		const assist = localAssist?.();
		stepPilot(local, dt, assist ? {
			...controls, pitch: assist.pitch || controls.pitch, yaw: assist.yaw || controls.yaw,
			roll: assist.roll || controls.roll, throttle: assist.throttle || controls.throttle,
			missile: assist.missile || controls.missile,
			flare: assist.flare || controls.flare
		} : controls);
		for (const pilot of pilots) if (pilot.controls) stepPilot(pilot, dt, pilot.controls());
		time += dt;
		for (const target of targets) {
			const pursuit = nearestFlyingPilot(target.object.position);
			patrolTarget(target, dt, pursuit);
			updateEnemyAttack(target, dt, pursuit);
			launchCarrierFighter(target);
		}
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

	function navigationFor(pilot: Pilot) {
		const { camera, object } = pilot;
		const origin = object.position;
		const contacts: RadarMark[] = [];
		const edges: EdgeMarker[] = [];
		const radarPoint = (x: number, z: number) => ({
			x: 50 + (x - origin.x) * 50 / radarRange, y: 50 + (z - origin.z) * 50 / radarRange
		});
		const addContact = (position: THREE.Vector3, kind: RadarMark['kind']) => {
			if (Math.hypot(position.x - origin.x, position.z - origin.z) < radarRange) {
				contacts.push({ ...radarPoint(position.x, position.z), kind });
			}
		};

		for (const target of targets) {
			const center = centerOf(target, targetCenter);
			addContact(center, 'enemy');
			viewPoint.copy(center).applyMatrix4(camera.matrixWorldInverse);
			if (screenPoint(center, camera)) continue;
			// Use camera space so off-screen bearings rotate with the view.
			const dx = viewPoint.x / camera.aspect;
			const dy = viewPoint.z >= 0 ? Math.max(1, viewPoint.z) : -viewPoint.y;
			const limit = Math.max(Math.abs(dx) / 47, Math.abs(dy) / 35);
			if (limit <= 0) continue;
			edges.push({ x: 50 + dx / limit, y: 50 + dy / limit, angle: Math.atan2(dy, dx * camera.aspect) });
		}
		for (const ally of pilots) {
			if (ally !== pilot && ally.state !== 'crashed') addContact(ally.object.position, 'ally');
		}
		const radar: Radar = {
			heading: Math.atan2(pilot.direction.x, -pilot.direction.z),
			contacts,
			islands: terrain.islands()
				.filter(({ x, z, radius }) => Math.hypot(x - origin.x, z - origin.z) < radarRange + radius)
				.map(({ x, z, radius }) => ({ ...radarPoint(x, z), radius: radius * 50 / radarRange }))
		};
		return { radar, edges };
	}

	function drawNavigation(context: CanvasRenderingContext2D, status: FlightHud, width: number, height: number) {
		const size = Math.min(93, Math.min(width, height) * 0.27);
		const left = 12;
		const top = 12;
		const midpoint = size / 2;
		context.save();
		context.translate(left, top);
		context.beginPath();
		context.arc(midpoint, midpoint, midpoint - 1, 0, Math.PI * 2);
		context.fillStyle = '#10232ce8';
		context.fill();
		context.strokeStyle = '#87b2b4';
		context.stroke();
		context.clip();
		context.fillStyle = '#52766b';
		for (const island of status.radar.islands) {
			context.beginPath();
			context.arc(island.x * size / 100, island.y * size / 100, island.radius * size / 100, 0, Math.PI * 2);
			context.fill();
		}
		for (const contact of status.radar.contacts) {
			context.fillStyle = contact.kind === 'enemy' ? '#ff9a75' : '#a7faed';
			context.fillRect(contact.x * size / 100 - 2, contact.y * size / 100 - 2, 4, 4);
		}
		context.translate(midpoint, midpoint);
		context.rotate(status.radar.heading - Math.PI / 2);
		drawTriangle(context, '#fff4d8');
		context.restore();

		for (const marker of status.edges) {
			context.save();
			context.translate(marker.x * width / 100, marker.y * height / 100);
			context.rotate(marker.angle);
			drawTriangle(context, '#ff9a75');
			context.restore();
		}
	}

	function drawTriangle(context: CanvasRenderingContext2D, color: string) {
		context.beginPath();
		context.moveTo(7, 0);
		context.lineTo(-5, -5);
		context.lineTo(-5, 5);
		context.closePath();
		context.fillStyle = color;
		context.fill();
	}

	function hudFor(pilot: Pilot): FlightHud {
		const target = pilot.state === 'flying' ? pilot.lockTarget : undefined;
		const lock = !target ? 'searching' : pilot.lockTime >= missile.lockTime ? 'locked' : 'acquiring';
		const aim = pilot.state === 'ready' || pilot.state === 'flying'
			? screenPoint(aimPoint.copy(pilot.object.position).addScaledVector(pilot.direction, 70), pilot.camera)
			: undefined;
		return {
			lock,
			...navigationFor(pilot),
			aim,
			marker: target ? screenPoint(centerOf(target, targetCenter), pilot.camera) : undefined
		};
	}

	function textFor(pilot: Pilot): FlightText {
		if (pilot.state === 'ready' || pilot.state === 'returning') {
			return { message: pilot.slot === 0 ? undefined : '호스트의 게임 시작 대기' };
		}
		if (pilot.state === 'complete') return { message: '표적 전부 격파' };
		if (pilot.state === 'falling') return { message: '기체 격추 · 추락 중' };
		if (pilot.state === 'crashed') return { message: '기체 추락' };
		const missileWait = Math.max(0, pilot.nextMissile - time);
		const flareWait = Math.max(0, pilot.nextFlare - time);
		const locked = pilot.lockTarget && pilot.lockTime >= missile.lockTime;
		const missileText = missileWait > 0 ? `미사일 ${missileWait.toFixed(1)}초` : locked ? '미사일 락온' : '미사일 준비';
		const flareText = flareWait > 0 ? `플레어 ${flareWait.toFixed(1)}초` : '플레어 준비';
		const incoming = shots.some((shot) => shot.victim === pilot && shot.kind === 'missile' && shot.guided);
		const warning = incoming ? '적 미사일 접근'
			: targets.some((enemy) => enemy.lockVictim === pilot) ? '적 미사일 락온' : undefined;
		return { altitude: `고도 ${Math.round(pilot.object.position.y)} m`, weapons: `${missileText} · ${flareText}`, warning };
	}

	function drawHealthBars(context: CanvasRenderingContext2D, camera: THREE.Camera, width: number, height: number) {
		function draw(object: THREE.Object3D, health: number, maxHealth: number, bar?: DamageBar, heightOffset = 4.5) {
			if (!bar || hudTime - bar.at >= damageBarDuration) return;
			const position = screenPoint(aimPoint.copy(object.position).addScaledVector(worldUp, heightOffset), camera);
			if (!position) return;
			const x = Math.round(width * position.x / 100) - 17;
			const y = Math.round(height * position.y / 100) - 9;
			context.fillStyle = '#10232c';
			context.fillRect(x, y, 34, 8);
			context.fillStyle = '#fc655d';
			context.fillRect(x + 2, y + 2, Math.round(30 * trailingHealth(bar, health, hudTime) / maxHealth), 4);
			context.fillStyle = '#77e46e';
			context.fillRect(x + 2, y + 2, Math.round(30 * health / maxHealth), 4);
		}
		function drawTarget(target: Target) {
			draw(target.object, target.health, target.maxHealth, target.damageBar, target.patrol === 'air' ? 4.5 : 10);
		}
		for (const pilot of pilots) draw(pilot.object, pilot.health, playerHealth, pilot.damageBar);
		for (const target of targets) drawTarget(target);
		for (const wreck of enemyWrecks) drawTarget(wreck.target);
	}

	function drawRemoteText(context: CanvasRenderingContext2D, text: FlightText, width: number, height: number) {
		context.save();
		context.fillStyle = '#fff4d8';
		context.font = 'bold 16px system-ui';
		context.textAlign = 'right';
		if (text.altitude) context.fillText(text.altitude, width - 12, 25);
		context.textAlign = 'center';
		if (text.weapons) context.fillText(text.weapons, width / 2, height - 14);
		if (text.message) context.fillText(text.message, width / 2, height * 0.36);
		if (text.warning) {
			context.fillStyle = '#ff826e';
			context.fillText(text.warning, width / 2, 44);
		}
		context.restore();
	}

	function renderFlightFrame(pilot: Pilot, renderer: THREE.WebGLRenderer, context: CanvasRenderingContext2D) {
		const view = pilot.returnView ?? pilot.object.position;
		water.position.set(view.x, 0, view.z);
		renderer.render(scene, pilot.camera);
		// Logical HUD dimensions are double the shared pixel raster.
		const width = context.canvas.width * 2;
		const height = context.canvas.height * 2;
		context.drawImage(renderer.domElement, 0, 0, width, height);
		const inMenu = pilot.state === 'ready' || pilot.state === 'returning';
		if (!inMenu) {
			const hud = hudFor(pilot);
			drawNavigation(context, hud, width, height);
			drawHealthBars(context, pilot.camera, width, height);
			if (hud.aim) {
				context.strokeStyle = '#fff4d8';
				context.beginPath();
				context.arc(width * hud.aim.x / 100, height * hud.aim.y / 100, 9, 0, Math.PI * 2);
				context.stroke();
			}
			if (hud.marker) {
				const x = width * hud.marker.x / 100;
				const y = height * hud.marker.y / 100;
				context.strokeStyle = hud.lock === 'locked' ? '#a7faed' : '#ffdb8f';
				context.strokeRect(x - 11, y - 11, 22, 22);
			}
		}
		if (pilot.slot !== 0) drawRemoteText(context, textFor(pilot), width, height);
	}

	function joinPilot(slot: number, controls: () => FlightControls) {
		const model = templates.get('player');
		if (!model || pilots.size >= 4) throw Error('플레이어 슬롯을 열 수 없습니다.');
		const surface = document.createElement('canvas');
		surface.width = rasterWidth;
		surface.height = rasterHeight;
		const context = surface.getContext('2d');
		if (!context) throw Error('원격 출력 캔버스를 열 수 없습니다.');
		context.setTransform(0.5, 0, 0, 0.5, 0, 0);
		context.imageSmoothingEnabled = false;
		if (!remoteRenderer) {
			remoteRenderer = new THREE.WebGLRenderer({ antialias: false });
			remoteRenderer.setSize(surface.width, surface.height, false);
		}
		const pilot = createPilot(slot, controls);
		pilot.camera.aspect = surface.width / surface.height;
		pilot.camera.updateProjectionMatrix();
		pilot.object.add(pilot.airframe);
		resetPilot(pilot, model, local.object.position);
		if (returnFlight) {
			prepareReturn(pilot);
			pilot.returnFrom.copy(returnFlight.origin);
		} else if (battleStarted) pilot.state = targets.length ? 'flying' : 'complete';
		const stream = surface.captureStream(30);
		audio.addRemote(slot, pilot.object.position, stream);
		pilot.output = { canvas: surface, context, stream };
		pilots.add(pilot);
		scene.add(pilot.object);
		return { stream, close: () => {
			pilots.delete(pilot);
			audio.removeRemote(slot);
			pilot.state = 'crashed';
			pilot.wreckage.clear();
			scene.remove(pilot.object);
			stream.getTracks().forEach((track) => track.stop());
		} };
	}

	function resize() {
		const width = canvas.clientWidth;
		const height = canvas.clientHeight;
		if (width === 0 || height === 0) return;
		const portrait = height > width;
		const scale = Math.min(1, (portrait ? rasterHeight : rasterWidth) / width, (portrait ? rasterWidth : rasterHeight) / height);
		const rasterX = Math.max(1, Math.round(width * scale));
		const rasterY = Math.max(1, Math.round(height * scale));
		if (canvas.width !== rasterX || canvas.height !== rasterY || renderer.domElement.width !== rasterX || renderer.domElement.height !== rasterY) {
			canvas.width = rasterX;
			canvas.height = rasterY;
			renderer.setSize(rasterX, rasterY, false);
		}
		localOutput!.setTransform(0.5, 0, 0, 0.5, 0, 0);
		localOutput!.imageSmoothingEnabled = false;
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
		terrain.sync(
			Array.from(pilots, (pilot) => pilot.returnView ?? pilot.object.position),
			[
				...targets.map((target) => target.object.position),
				...enemyWrecks.filter((wreck) => wreck.falling).map((wreck) => wreck.target.object.position)
			]
		);
		for (const pilot of pilots) updateCamera(pilot, dt);
		renderFlightFrame(local, renderer, localOutput!);
		if (remoteRenderer && now >= nextRemoteFrame) {
			nextRemoteFrame = now + 1000 / 30;
			for (const pilot of pilots) {
				if (pilot.output) renderFlightFrame(pilot, remoteRenderer, pilot.output.context);
			}
		}
		if (now - lastReport >= 100) {
			report({ state: local.state, canStart: !returnFlight && !battleStarted && !targets.length, text: textFor(local) });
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
		local.object.add(local.airframe);
		resetPilot(local, templates.get('player')!, local.object.position.clone());
		frameId = requestAnimationFrame(frame);
	}).catch((error: unknown) => {
		if (active) fail(error);
	});

	return { startEncounter, restart, joinPilot, configureInput: input.configure, suspendInput: input.suspend, setLocalAssist: (read?: () => FlightControls) => { localAssist = read; }, dispose() {
		active = false;
		cancelAnimationFrame(frameId);
		observer.disconnect();
		input.dispose();
		audio.dispose();
		clearEnemyWrecks();
		waterEffects.dispose();
		missileSmoke.dispose();
		for (const model of templates.values()) disposeModel(model);
		terrain.dispose();
		disposeModel(water);
		for (const geometry of [shotGeometry, missileGeometry, flareGeometry]) geometry.dispose();
		for (const material of [shotMaterial, enemyGunMaterial, missileMaterial, enemyMissileMaterial, flareMaterial]) {
			material.dispose();
		}
		sky.dispose();
		for (const pilot of pilots) {
			pilot.wreckage.clear();
			pilot.output?.stream.getTracks().forEach((track) => track.stop());
		}
		remoteRenderer?.dispose();
		renderer.dispose();
	} };
}
