import type { HitKind } from '../remote/haptics';
import { followAttitude } from './attitude';
import { mergeControls } from '../remote/controls';
import { damageBarDuration, recordDamage, trailingHealth, type DamageBar } from './damage-bar';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { bindFlightInput, type FlightControls } from './input';
import { flare, gun, missile, slewDirection, torpedo } from './weapons';
import { fitFlightRaster, rasterWidth } from './display';
import { createWreckage } from './wreckage';
import { createWaterEffects } from './water-effects';
import { createWaterSurface } from './water-surface';
import { createMissileSmoke } from './missile-smoke';
import { createTerrain } from './terrain';
import { createFighterManeuver } from './fighter-ai';
import type { WorldState, SoundEvent, VisualState } from '../remote/state-protocol';
import { createFlightAudio, type Effect } from './flight-audio';
import { cloneFlightModel, createModelBatcher, detailedFlightModel } from './model-batching';
import { prepareModelLighting } from './lighting';
import { createTurret } from './turret';
import { createFlightProfiler } from './performance';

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
	nextAirMissile?: number;
	nextFlare: number;
	flareUntil: number;
	maneuver?: ReturnType<typeof createFighterManeuver>;
	turret?: ReturnType<typeof createTurret>;
	attackPass: boolean;
	lockVictim?: Aircraft;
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
	kind: 'gun' | 'missile' | 'flare' | 'torpedo';
	enemy: boolean;
	target?: Target;
	victim?: Aircraft;
	guided?: boolean;
	smokeDelay: number;
	ownerSlot?: number;
};
export type FlightStatus = {
	state: 'ready' | 'returning' | 'flying' | 'complete' | 'falling' | 'crashed';
	canStart: boolean;
	text: FlightText;
};

type FlightText = {
	altitude?: string;
	warning?: string;
	message?: string;
	hit?: string;
};

type FlightHud = {
	lock: 'searching' | 'acquiring' | 'locked';
	aim?: ScreenPoint;
	marker?: ScreenPoint;
	radar: Radar;
	edges: EdgeMarker[];
	allies: number;
};

type Aircraft = ReturnType<typeof createAircraft>;

function createAircraft() {
	return {
		object: new THREE.Group(), airframe: new THREE.Group(), wreckage: createWreckage(),
		fallVelocity: new THREE.Vector3(), direction: new THREE.Vector3(0, 0, -1),
		state: 'ready' as FlightStatus['state'], speed: cruiseSpeed, health: playerHealth,
		damageBar: undefined as DamageBar | undefined, cooldown: 0, lockTarget: undefined as Target | undefined,
		lockTime: 0, missiles: missile.capacity, nextMissile: 0, torpedoes: torpedo.capacity, nextTorpedo: 0,
		nextFlare: 0, flareUntil: 0, missileFired: false, torpedoFired: false, flareFired: false,
		wingLane: 0, wingBreakUntil: 0, wingDeparture: new THREE.Vector3()
	};
}

type Pilot = ReturnType<typeof createPilot>;

function createPilot(slot: number, controls?: () => FlightControls) {
	return {
		slot, controls, craft: createAircraft(), watching: undefined as Aircraft | undefined, switchHeld: false, camera: new THREE.PerspectiveCamera(38, 1, 0.3, 550),
		cameraHeading: 0, returnFrom: new THREE.Vector3(), returnView: undefined as THREE.Vector3 | undefined,
		handoffAt: undefined as number | undefined, handoffNoticeUntil: 0,
		nextLowAltitudeTone: 0,
		hitUntil: 0, hitKind: '',

	};
}

const forward = new THREE.Vector3(0, 0, -1);
const worldUp = new THREE.Vector3(0, 1, 0);
const localRight = new THREE.Vector3(1, 0, 0);
const pitchRate = 1.15;
const quickTurnRate = 2.1;
const maxBank = Math.PI / 4;
const formationOffsets = [-44, -22, 22, 44];
const playerHealth = 100;
const cruiseSpeed = 65;
const fighterSpeedRatio = 0.8;
const carrierLaunchInterval = 12;
const carrierFighterLimit = 3;

function moveAircraft(pilot: Pick<Aircraft, 'speed' | 'object' | 'airframe' | 'direction'>, dt: number, controls: FlightControls, clearance: number) {
	const turn = new THREE.Quaternion();
	const targetSpeed = clearance <= lowAltitudeThreshold ? 32 : 120;
	pilot.speed = THREE.MathUtils.clamp(pilot.speed + THREE.MathUtils.clamp(targetSpeed - pilot.speed, -36 * dt, 36 * dt), 32, 120);
	if (controls.attitude) {
		followAttitude(pilot.object.quaternion, controls.attitude, dt);
		pilot.airframe.rotation.z = THREE.MathUtils.damp(pilot.airframe.rotation.z, 0, 9, dt);
	} else {
		const yaw = THREE.MathUtils.clamp((controls.yaw + controls.roll) * quickTurnRate, -quickTurnRate, quickTurnRate);
		pilot.object.quaternion.premultiply(turn.setFromAxisAngle(worldUp, yaw * dt));
		pilot.object.quaternion.multiply(turn.setFromAxisAngle(localRight, -controls.pitch * pitchRate * dt)).normalize();
		pilot.airframe.rotation.z = THREE.MathUtils.damp(pilot.airframe.rotation.z, maxBank * yaw / quickTurnRate, 9, dt);
	}
	pilot.direction.copy(forward).applyQuaternion(pilot.object.quaternion);
	pilot.object.position.addScaledVector(pilot.direction, pilot.speed * dt);
}

const lowAltitudeThreshold = 50;
const lowAltitudeInterval = 0.45;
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
const cameraMaxFollowLag = 10;
// HUD geometry uses two logical units per output pixel.
const snapHud = (value: number) => Math.round(value / 2) * 2;
export function startTraining(canvas: HTMLCanvasElement, modelUrl: (kind: Model) => string, skyUrl: string, report: (status: FlightStatus) => void, fail: (error: unknown) => void, remote = false) {
	const localOutput = canvas.getContext('2d');
	if (!localOutput) throw Error('전투 출력 캔버스를 열 수 없습니다.');
	const renderer = new THREE.WebGLRenderer({ antialias: false });
	renderer.shadowMap.enabled = false;
	renderer.shadowMap.autoUpdate = false;
	const scene = new THREE.Scene();
	const menuLogo = new Image();
	menuLogo.src = new URL('../ui/sky-blitz-title.png', new URL(skyUrl, location.href)).href;
	const profiler = createFlightProfiler();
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
	const local = createPilot(0);
	const { camera } = local;
	const pilots = new Set([local]);
	const aircraft = new Set([local.craft]);
	const reserves = new Set<Aircraft>();
	const retired = new Set<Aircraft>();
	const hitListeners = new Set<(kind: HitKind, slot: number) => void>();
	const soundListeners = new Set<(event: SoundEvent) => void>();
	const audio = createFlightAudio(local.craft.object.position, (effect, position, slot, intensity) => {
		if (!remote) for (const listener of soundListeners) listener({ type: 'sound', effect, at: hudTime, position: position?.toArray(), slot, intensity });
	});
	const wingAim = new THREE.Vector3();
	const wingRotation = new THREE.Quaternion();
	const light = new THREE.DirectionalLight(0xffe3c0, 2.2);
	light.castShadow = false;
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
	const water = createWaterSurface();
	scene.add(terrain.group, water.mesh);

	scene.add(local.craft.object);
	const targetGroup = new THREE.Group();
	scene.add(targetGroup);
	const templates = new Map<Model, THREE.Object3D>();
	const modelBatcher = createModelBatcher();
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
	const torpedoGeometry = new THREE.CapsuleGeometry(0.65, 4, 3, 6).rotateX(-Math.PI / 2);
	const torpedoMaterial = new THREE.MeshBasicMaterial({ color: 0x7ee4c1 });
	const flareGeometry = new THREE.SphereGeometry(0.68, 7, 5);
	const flareMaterial = new THREE.MeshBasicMaterial({ color: 0xffd391 });
	const desired = new THREE.Vector3();
	const slewAxis = new THREE.Vector3();
	const launchDirection = new THREE.Vector3();
	const cameraGoal = new THREE.Vector3();
	const patrolOffset = new THREE.Vector3();
	const cameraLook = new THREE.Vector3();
	const cameraLag = new THREE.Vector3();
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
		object.add(cloneFlightModel(templates.get(kind)!));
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
			nextAttack: 0.8, nextAirMissile: carrier ? time : undefined, nextFlare: time, flareUntil: 0,
			health, maxHealth: health, damageBar: undefined,
			maneuver: patrol === 'air' ? createFighterManeuver(phase % 2 !== 0, phase % 2 === 0 ? -1 : 1) : undefined,
			turret: createTurret(object), attackPass: false, lockSince: 0
		});
	}

	function viewPosition(pilot: Pilot) {
		return pilot.returnView ?? (pilot.watching ?? pilot.craft).object.position;
	}

	function nearbyAirThreat(origin: THREE.Vector3) {
		let closest = 180;
		for (const enemy of targets) {
			const position = enemy.object.position;
			if (enemy.patrol === 'air' && position.y > origin.y + 20) {
				closest = Math.min(closest, position.distanceTo(origin));
			}
		}
		return 1 - THREE.MathUtils.smoothstep(closest, 70, 180);
	}

	function updateCamera(pilot: Pilot, dt: number) {
		const { camera } = pilot;
		const { direction, state } = pilot.watching ?? pilot.craft;
		const origin = viewPosition(pilot);
		const horizontal = Math.hypot(direction.x, direction.z);
		const menu = Boolean(pilot.returnView) || state === 'ready' || state === 'returning';
		const desiredHeading = menu ? 0 : horizontal > 0.1 ? Math.atan2(-direction.x, -direction.z) : pilot.cameraHeading;
		const delta = desiredHeading - pilot.cameraHeading;
		const angle = Math.atan2(Math.sin(delta), Math.cos(delta));
		pilot.cameraHeading += THREE.MathUtils.clamp(angle * (1 - Math.exp(-1.65 * dt)), -1.35 * dt, 1.35 * dt);

		cameraGoal.copy(cameraOffset).applyAxisAngle(worldUp, pilot.cameraHeading).add(origin);
		camera.position.lerp(cameraGoal, 1 - Math.exp(-8 * dt));
		if (menu) {
			cameraLook.copy(cameraView).applyAxisAngle(worldUp, pilot.cameraHeading).add(camera.position);
		} else {
			// Limit positional lag so a sharp turn or dive cannot pull the viewed aircraft out of frame.
			cameraLag.copy(camera.position).sub(cameraGoal).clampLength(0, cameraMaxFollowLag);
			camera.position.copy(cameraGoal).add(cameraLag);
			cameraLook.copy(forward).applyAxisAngle(worldUp, pilot.cameraHeading).multiplyScalar(22).add(origin);
		}
		camera.lookAt(cameraLook);

		const threat = state === 'flying' && !menu ? nearbyAirThreat(origin) : 0;
		const maxWidening = camera.aspect < 1 ? 0.18 : 0.12;
		const zoomTarget = remote && remoteFrame && predictedId < 0 ? remoteFrame.view.zoom : 1 - maxWidening * threat;
		const zoom = THREE.MathUtils.damp(camera.zoom, zoomTarget, 1.4, dt);
		if (Math.abs(zoom - camera.zoom) > 0.00001) {
			camera.zoom = zoom;
			camera.updateProjectionMatrix();
		}
	}

	function formationAt(pilot: Pilot, origin: THREE.Vector3, result: THREE.Vector3) {
		return result.set(origin.x + (pilot.slot === 0 ? 0 : (pilot.slot - 2) * 26), 55 + pilot.slot * 5, origin.z + pilot.slot * 11);
	}

	function resetPilot(pilot: Pilot, model: THREE.Object3D, origin: THREE.Vector3) {
		pilot.handoffAt = undefined;
		pilot.watching = undefined;
		pilot.handoffNoticeUntil = 0;
		pilot.hitUntil = 0;
		pilot.nextLowAltitudeTone = 0;
		audio.setPosition(pilot.slot, pilot.craft.object.position);
		pilot.craft.wreckage.clear();
		pilot.craft.wreckage.reset(pilot.craft.airframe, model);
		pilot.craft.fallVelocity.set(0, 0, 0);
		formationAt(pilot, origin, pilot.craft.object.position);
		pilot.craft.object.quaternion.identity();
		pilot.craft.airframe.rotation.z = 0;
		pilot.craft.direction.copy(forward);
		if (!pilot.returnView) {
			pilot.cameraHeading = 0;
			pilot.camera.position.copy(pilot.craft.object.position).add(cameraOffset);
		}
		Object.assign(pilot.craft, {
			state: 'ready', speed: cruiseSpeed, health: playerHealth, damageBar: undefined, cooldown: 0, lockTarget: undefined,
			lockTime: 0, missiles: missile.capacity, nextMissile: 0, torpedoes: torpedo.capacity, nextTorpedo: 0,
			nextFlare: 0, flareUntil: 0, missileFired: false, torpedoFired: false, flareFired: false, wingBreakUntil: 0
		});
		updateCamera(pilot, tick);
	}

	function restart() {
		if (!battleStarted || returnFlight || (targets.length && local.craft.state === 'falling')) return;
		battleStarted = false;
		returnFlight = { origin: viewPosition(local).clone(), elapsed: 0, aircraftEntered: false };
		for (const pilot of pilots) prepareReturn(pilot);
		input.reset();
	}

	function prepareReturn(pilot: Pilot) {
		pilot.returnFrom.copy(viewPosition(pilot));
		pilot.returnView = pilot.returnFrom.clone();
		pilot.craft.state = 'returning';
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
				clearReserveAircraft();
				const model = templates.get('player')!;
				for (const pilot of pilots) {
					resetPilot(pilot, model, returnCenter);
					pilot.craft.state = 'returning';
				}
			}

			const flyIn = (flight.elapsed - flyInTime) / (returnDuration - flyInTime);
			for (const pilot of pilots) {
				pilot.craft.object.position.copy(pilot.returnView!);
				pilot.craft.object.position.z += 255 * (1 - flyIn) ** 2;
			}
			if (!reserves.size) spawnReserveAircraft(local.craft.object.position);
			else placeReserveFormation(local.craft.object.position);
		}
		if (flight.elapsed < returnDuration) return;
		for (const pilot of pilots) {
			pilot.returnView = undefined;
			pilot.craft.state = 'ready';
		}
		returnFlight = undefined;
	}

	function sweepOldEncounter(dt: number) {
		if (!targets.length && !shots.length) return;
		time += dt;
		for (let index = targets.length - 1; index >= 0; index--) {
			const enemy = targets[index];
			patrolTarget(enemy, dt);
			updateEnemyFlare(enemy);
			updateEnemyAttack(enemy, dt);
			const { x, y, z } = enemy.object.position;
			const distant = [...pilots].every((pilot) => {
				const view = viewPosition(pilot);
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
		if (battleStarted || returnFlight || targets.length || !templates.has('player') || local.craft.state !== 'ready') return;
		time = 0;
		for (const shot of shots) shot.mesh.removeFromParent();
		shots.length = 0;
		audio.unlock();
		const origin = local.craft.object.position;
		const jitter = (range: number) => (Math.random() - 0.5) * range * 2;
		for (const [index, side] of [-1, 1].entries()) {
			const altitude = origin.y + index * 11 + jitter(6);
			const point = encounterPoint(origin.x + side * 170 + jitter(70), altitude, origin.z - (index === 0 ? 140 : 440) + jitter(75), 12);
			if (point) place('fighter', point.x, altitude, point.z, 5, index);
		}
		for (const [kind, side] of [['gatling', -1], ['missile', 1]] as const) {
			const island = terrain.nearestIsland(origin.x + side * 225 + jitter(105), origin.z - 300 + jitter(130), ({ x, z }) =>
				outsidePlayerViews(x, terrainAt(x, z) + 5, z, 18)
				&& !targets.some(({ homeX, homeZ }) => homeX === x && homeZ === z)
			);
			if (island) place(kind, island.x, terrainAt(island.x, island.z), island.z, 6);
		}
		for (const [kind, x, z, radius] of [
			['cruiser', 140, -305, 16], ['aegis', -150, -410, 16], ['carrier', 100, -510, 25]
		] as const) {
			const point = encounterPoint(origin.x + x + jitter(120), 5, origin.z + z + jitter(120), radius + 18, true);
			if (point) place(kind, point.x, 0, point.z, radius);
		}
		battleStarted = true;
		for (const pilot of pilots) pilot.craft.state = 'flying';
		for (const craft of reserves) craft.state = 'flying';
		input.reset();
	}

	let externalControls: (() => FlightControls) | undefined;
	let touchControls: (() => FlightControls) | undefined;
	let remoteMenu: (() => void) | undefined;
	const input = bindFlightInput(remote ? () => remoteMenu?.() : restart);

	function centerOf(target: Target, result: THREE.Vector3) {
		result.copy(target.object.position);
		if (target.patrol !== 'air') result.y += 3;
		return result;
	}

	function findForwardTarget(pilot: Aircraft, range: number, minAlignment: number) {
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

	function updateLock(pilot: Aircraft, dt: number, targetId?: number) {
		// Remote pilots select the enemy visible in their locally rendered scene.
		// The host still checks existence, range, direction, lock duration and ammunition.
		const selected = targetId === undefined ? undefined : targets.find(target => target.object.id === targetId);
		const offset = selected ? centerOf(selected, new THREE.Vector3()).sub(pilot.object.position) : undefined;
		const valid = offset && offset.length() <= missile.lockRange + 80 && offset.length() > selected!.radius
			&& offset.normalize().dot(pilot.direction) >= Math.cos(Math.PI / 5);
		const candidate = targetId === undefined ? findForwardTarget(pilot, missile.lockRange, missile.lockDot) : valid ? selected : undefined;
		if (candidate !== pilot.lockTarget) pilot.lockTime = 0;
		pilot.lockTarget = candidate;
		if (!candidate) return;
		const wasLocked = pilot.lockTime >= missile.lockTime;
		pilot.lockTime += dt;
		if (!wasLocked && pilot.lockTime >= missile.lockTime) {
			const owner = [...pilots].find((seat) => seat.craft === pilot);
			if (owner && owner.slot === 0) audio.play('lockConfirmed', undefined, owner.slot);
		}
	}

	function spawnShot(kind: Shot['kind'], origin: THREE.Vector3, aim: THREE.Vector3, enemy = false, target?: Target, victim?: Aircraft, ownerSlot?: number) {
		const isGun = kind === 'gun';
		const isMissile = kind === 'missile';
		const isTorpedo = kind === 'torpedo';
		const geometry = isGun ? shotGeometry : isMissile ? missileGeometry : isTorpedo ? torpedoGeometry : flareGeometry;
		const material = isGun ? (enemy ? enemyGunMaterial : shotMaterial)
			: isMissile ? (enemy ? enemyMissileMaterial : missileMaterial) : isTorpedo ? torpedoMaterial : flareMaterial;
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
		if (isGun || isMissile) audio.play(kind, origin);
		shots.push({
			mesh, direction: heading, kind, enemy, target, victim, ownerSlot, guided: isMissile, smokeDelay: 0,
			life: isGun ? gun.lifetime : isMissile ? missile.lifetime : isTorpedo ? torpedo.lifetime : flare.activeTime
		});
	}

	function nearestFlyingAircraft(position: THREE.Vector3) {
		let victim: Aircraft | undefined;
		let nearest = Infinity;
		for (const pilot of aircraft) {
			if (pilot.state !== 'flying') continue;
			const distance = pilot.object.position.distanceToSquared(position);
			if (distance < nearest) {
				victim = pilot;
				nearest = distance;
			}
		}
		return victim;
	}

	function deployFlares(object: THREE.Object3D) {
		audio.play('flare', object.position);
		for (const side of [-1, 1]) {
			launchDirection.set(side * 0.55, -0.28, 1).normalize().applyQuaternion(object.quaternion);
			spawnShot('flare', object.position, launchDirection);
		}
	}

	function updateEnemyFlare(target: Target) {
		if (target.patrol !== 'air' || time < target.nextFlare) return;
		const threatened = shots.some((shot) => shot.kind === 'missile' && !shot.enemy && shot.guided && shot.target === target
			&& shot.mesh.position.distanceToSquared(target.object.position) <= 110 ** 2);
		if (!threatened) return;
		target.nextFlare = time + flare.interval * 3;
		target.flareUntil = time + flare.activeTime;
		deployFlares(target.object);
	}

	function enemyMissileReady(target: Target, victim: Aircraft, aligned: boolean) {
		if (!aligned || time < victim.flareUntil) {
			target.lockVictim = undefined;
			return false;
		}
		if (target.lockVictim !== victim) {
			target.lockVictim = victim;
			target.lockSince = time;
			const owner = [...pilots].find((pilot) => pilot.craft === victim);
			if (owner) audio.play('warning', undefined, owner.slot);
			return false;
		}
		if (time - target.lockSince < 0.6) return false;
		target.lockVictim = undefined;
		return true;
	}

	function updateEnemyAttack(target: Target, dt: number, victim?: Aircraft) {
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
			if (!enemyMissileReady(target, victim, aligned && time >= target.nextAttack && range <= 570 && range >= target.radius)) return;
			target.nextAttack = time + 6;
			spawnShot('missile', target.turret ? turretOrigin : targetCenter, target.aim, true, undefined, victim);
			target.turret?.fired();
			return;
		}
		if (target.nextAirMissile !== undefined && enemyMissileReady(
			target, victim, target.attackPass && target.aim.dot(desired) >= missile.lockDot
				&& time >= target.nextAirMissile && range >= 80 && range <= 430
		)) {
			target.nextAirMissile = time + missile.reloadTime * 3;
			spawnShot('missile', targetCenter, target.aim, true, undefined, victim);
		}
		if (!aligned || time < target.nextAttack || range < target.radius || range > 300) return;
		target.nextAttack = Math.max(time - dt, target.nextAttack) + gun.interval;
		spawnShot('gun', target.turret ? turretOrigin : targetCenter, target.aim, true, undefined, victim);
		target.turret?.fired();
	}

	function damageTarget(target: Target, damage: number) {
		target.damageBar = recordDamage(target.damageBar, target.health, hudTime);
		target.health = Math.max(0, target.health - damage);
		if (!target.health) removeTarget(target);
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
		for (const pilot of aircraft) {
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

	function patrolTarget(target: Target, dt: number, pursuit?: Aircraft) {
		if (target.patrol === 'tower') return;
		if (target.maneuver) {
			if (pursuit) target.patrolSpeed = pursuit.speed * fighterSpeedRatio;
			const altitude = target.cruiseAltitude;
			const climbing = altitude !== undefined && target.object.position.y < altitude;
			if (pursuit && !climbing) {
				const ahead = patrolOffset.copy(target.object.position).addScaledVector(target.velocity, 1);
				target.attackPass = target.maneuver.update(
					dt, target.object, target.velocity, target.patrolSpeed, pursuit, groundAt(ahead.x, ahead.z),
					reserves.has(pursuit)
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
				if (!wreck.falling && wreck.age > 8 && ![...pilots].some(({ craft }) =>
					Math.hypot(craft.object.position.x - object.position.x, craft.object.position.z - object.position.z) <= 900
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

	function canBeHit(pilot: Aircraft) {
		return pilot.state === 'flying' || pilot.state === 'falling';
	}

	function hitPilot(pilot: Aircraft, shot: Shot, point: THREE.Vector3) {
		const owner = [...pilots].find(owner => owner.craft === pilot);
		if (owner && pilot.health > 0 && (shot.kind === 'gun' || shot.kind === 'missile')) for (const listener of hitListeners) listener(shot.kind,owner.slot);
		if (shot.kind === 'missile') {
			startHitSmoke(pilot.object);
			audio.play('missileHit', point);
		}
		pilot.damageBar = recordDamage(pilot.damageBar, pilot.health, hudTime);
		const damage = shot.kind === 'gun' ? gun.damage : missile.damage;
		pilot.health = Math.max(0, Math.round((pilot.health - damage) * 1000) / 1000);
		if (pilot.health > 0) return;
		if (pilot.state === 'flying') {
			pilot.state = 'falling';
			beginDescent(pilot.fallVelocity.copy(pilot.direction).multiplyScalar(pilot.speed));
		}
		pilot.wreckage.hit(scene, point, pilot.object.position, pilot.fallVelocity);
	}

	function impact(pilot: Aircraft, momentum: THREE.Vector3) {
		pilot.object.position.y = groundAt(pilot.object.position.x, pilot.object.position.z) + 1.2;
		pilot.state = 'crashed';
		pilot.health = 0;
		pilot.speed = 0;
		playCrashImpact(pilot.object.position);
		pilot.wreckage.impact(scene, pilot.object.position, momentum);
	}

	function stepWreck(pilot: Aircraft, dt: number) {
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
					: !shot.target || !targets.includes(shot.target) || time < shot.target.flareUntil) {
					shot.guided = false;
				} else {
					if (shot.enemy) desired.copy(shot.victim!.object.position);
					else centerOf(shot.target!, desired);
					desired.sub(shot.mesh.position).normalize();
					slewDirection(shot.direction, desired, missile.turnRate * dt, slewAxis);
					shot.mesh.quaternion.setFromUnitVectors(forward, shot.direction);
				}
			}

			const position = shot.mesh.position;
			const isTorpedo = shot.kind === 'torpedo';
			const dropping = isTorpedo && position.y > torpedo.waterline;
			const velocity = shot.kind === 'gun' ? gun.speed : shot.kind === 'missile' ? missile.speed
				: isTorpedo ? torpedo.speed * (dropping ? 0.3 : 1) : 32;
			segment.start.copy(shot.mesh.position);
			position.addScaledVector(shot.direction, velocity * dt);
			if (dropping) position.y = Math.max(torpedo.waterline, position.y - torpedo.dropSpeed * dt);
			const grounded = isTorpedo && terrainAt(position.x, position.z) >= position.y;
			if (dropping && position.y === torpedo.waterline && !grounded) {
				waterEffects.splash(position.x, position.z, 1.2);
			}
			segment.end.copy(position);
			let hit = false;
			if (shot.life > 0 && !grounded && (shot.kind === 'gun' || shot.guided || (isTorpedo && !dropping))) {
				if (shot.enemy && !isTorpedo) {
					const victim = shot.kind === 'missile' ? shot.victim : [...aircraft].find(
						(pilot) => canBeHit(pilot) && intersects(pilot.object.position, 2.3)
					);
					if (victim && canBeHit(victim) && intersects(victim.object.position, 2.3)) {
						hit = true;
						hitPilot(victim, shot, closest);
					}
				} else {
					const victim = targets.find((target) => isTorpedo
						? target.patrol === 'sea' && intersects(target.object.position, target.radius)
						: (shot.kind === 'gun' || shot.target === target) && intersects(centerOf(target, targetCenter), target.radius));
					if (victim) {
						if (shot.kind === 'missile') {
							audio.play('missileHit', closest);
							if (victim.patrol === 'air') startHitSmoke(victim.object);
						}
						if (isTorpedo) {
							audio.play('missileHit', closest);
							waterEffects.splash(closest.x, closest.z, 3);
						}
						if (shot.ownerSlot !== undefined && (shot.kind === 'missile' || isTorpedo)) {
							const owner = [...pilots].find((seat) => seat.slot === shot.ownerSlot);
							if (owner) {
								owner.hitKind = isTorpedo ? '어뢰 명중' : '미사일 명중';
								owner.hitUntil = hudTime + 1.1;
							}
						}
						damageTarget(victim, shot.kind === 'gun' ? gun.damage : isTorpedo ? torpedo.damage : missile.damage);
						hit = true;
					}
				}
			}
			if (hit || grounded || shot.life <= 0 || position.y < 0) {
				scene.remove(shot.mesh);
				shots.splice(index, 1);
			}
		}
	}

	function stepPilot(pilot: Aircraft, dt: number, controls: FlightControls, allowGuns = true) {
		if (pilot.state !== 'flying') return;
		moveAircraft(pilot, dt, controls, pilot.object.position.y - groundAt(pilot.object.position.x,pilot.object.position.z));
		if (pilot.object.position.y <= groundAt(pilot.object.position.x, pilot.object.position.z) + 1.2) {
			impact(pilot, pilot.fallVelocity.copy(pilot.direction).multiplyScalar(pilot.speed));
			return;
		}

		updateLock(pilot, dt, controls.targetId);
		pilot.cooldown -= dt;
		if (allowGuns && pilot.cooldown <= 0 && findForwardTarget(pilot, gun.autoRange, gun.autoDot)) {
			spawnShot('gun', launchDirection.copy(pilot.object.position).addScaledVector(pilot.direction, 5), pilot.direction);
			pilot.cooldown = Math.max(-dt, pilot.cooldown) + gun.interval;
		}
		if (pilot.missiles < missile.capacity && time >= pilot.nextMissile) {
			pilot.missiles++;
			pilot.nextMissile += missile.reloadTime;
		}
		if (!controls.missile) pilot.missileFired = false;
		if (controls.missile && !pilot.missileFired && pilot.lockTarget && pilot.lockTime >= missile.lockTime && pilot.missiles > 0) {
			spawnShot('missile', launchDirection.copy(pilot.object.position).addScaledVector(pilot.direction, 5), pilot.direction, false, pilot.lockTarget, undefined, [...pilots].find((seat) => seat.craft === pilot)?.slot);
			if (pilot.missiles === missile.capacity) pilot.nextMissile = time + missile.reloadTime;
			pilot.missiles--;
			pilot.missileFired = true;
		}
		if (pilot.torpedoes < torpedo.capacity && time >= pilot.nextTorpedo) {
			pilot.torpedoes++;
			pilot.nextTorpedo += torpedo.reloadTime;
		}
		if (!controls.torpedo) pilot.torpedoFired = false;
		if (controls.torpedo && !pilot.torpedoFired && pilot.torpedoes > 0) {
			plungeTorpedo(pilot);
			if (pilot.torpedoes === torpedo.capacity) pilot.nextTorpedo = time + torpedo.reloadTime;
			pilot.torpedoes--;
			pilot.torpedoFired = true;
		}
		if (!controls.flare) pilot.flareFired = false;
		if (controls.flare && !pilot.flareFired && time >= pilot.nextFlare) {
			pilot.nextFlare = time + flare.interval;
			pilot.flareUntil = time + flare.activeTime;
			pilot.flareFired = true;
			deployFlares(pilot.object);
		}
	}

	function plungeTorpedo(pilot: Aircraft) {
		desired.copy(pilot.direction).setY(0);
		if (desired.lengthSq() < 0.001) {
			launchDirection.copy(localRight).applyQuaternion(pilot.object.quaternion);
			desired.crossVectors(worldUp, launchDirection);
		}
		desired.normalize();
		spawnShot('torpedo', pilot.object.position, desired, false, undefined, undefined, [...pilots].find((seat) => seat.craft === pilot)?.slot);
	}

	function placeReserveFormation(origin: THREE.Vector3) {
		let index = 0;
		for (const craft of reserves) {
			const x = formationOffsets[index++];
			craft.object.position.set(origin.x + x, origin.y + 4, origin.z - 40 + Math.abs(x) * 0.38);
		}
	}

	function spawnReserveAircraft(origin: THREE.Vector3) {
		const model = templates.get('player')!;
		for (let index = 0; index < formationOffsets.length; index++) {
			const craft = createAircraft();
			craft.wingLane = index;
			craft.object.add(craft.airframe);
			craft.wreckage.reset(craft.airframe, model);
			scene.add(craft.object);
			aircraft.add(craft);
			reserves.add(craft);
		}
		placeReserveFormation(origin);
	}

	function removeAircraft(craft: Aircraft) {
		craft.state = 'crashed';
		craft.wreckage.clear();
		craft.object.removeFromParent();
		aircraft.delete(craft);
	}

	function clearReserveAircraft() {
		for (const craft of reserves) removeAircraft(craft);
		for (const craft of retired) removeAircraft(craft);
		reserves.clear();
		retired.clear();
	}

	function stepWingman(craft: Aircraft, dt: number) {
		if (craft.state !== 'flying') return;
		const origin = craft.object.position;
		let enemy: Target | undefined;
		let best = Infinity;
		for (const target of targets) {
			const distance = Math.hypot(origin.x - target.object.position.x, origin.z - target.object.position.z);
			const preferred = craft.wingLane % 2 === 0 ? target.patrol === 'air' : target.patrol !== 'air';
			const score = distance + (preferred ? 0 : 125);
			if (score < best) {
				best = score;
				enemy = target;
			}
		}
		if (!enemy) return;
		const enemyPosition = enemy.object.position;
		const horizontalRange = Math.hypot(origin.x - enemyPosition.x, origin.z - enemyPosition.z);
		if (horizontalRange < 100 && time >= craft.wingBreakUntil) {
			craft.wingDeparture.copy(craft.direction).setY(0);
			if (craft.wingDeparture.lengthSq() < 0.001) craft.wingDeparture.copy(forward);
			craft.wingDeparture.normalize().applyAxisAngle(worldUp, craft.wingLane < 2 ? 0.9 : -0.9);
			craft.wingBreakUntil = time + 3.2 + craft.wingLane * 0.3;
		}
		const breaking = time < craft.wingBreakUntil;
		const laneAltitude = 56 + craft.wingLane * 11;
		if (breaking) {
			wingAim.copy(origin).addScaledVector(craft.wingDeparture, 170);
			wingAim.y = laneAltitude;
		} else {
			centerOf(enemy, wingAim);
			if (enemy.patrol === 'air') wingAim.addScaledVector(enemy.velocity, Math.min(horizontalRange / gun.speed, 1));
			wingAim.y = THREE.MathUtils.clamp(wingAim.y, laneAltitude - 14, laneAltitude + 20);
		}
		const lookAhead = craft.speed * 0.85;
		const aheadGround = groundAt(origin.x + craft.direction.x * lookAhead, origin.z + craft.direction.z * lookAhead);
		wingAim.y = Math.max(wingAim.y, aheadGround + 25, groundAt(wingAim.x, wingAim.z) + 14);
		wingAim.sub(origin).applyQuaternion(wingRotation.copy(craft.object.quaternion).invert());
		const yaw = Math.atan2(-wingAim.x, -wingAim.z);
		const pitch = Math.atan2(wingAim.y, Math.hypot(wingAim.x, wingAim.z));
		stepPilot(craft, dt, {
			pitch: THREE.MathUtils.clamp(-pitch * 1.5, -0.42, 0.42),
			yaw: THREE.MathUtils.clamp(yaw * 1.35, -0.51, 0.51),
			roll: 0, throttle: 0, missile: false, torpedo: false, switchUnit: false, flare: false, gamepad: false
		}, !breaking);
	}

	function updateLowAltitudeWarning(pilot: Pilot) {
		if (pilot.craft.state !== 'flying') return;
		const { x, y, z } = pilot.craft.object.position;
		const clearance = y - groundAt(x, z);
		if (clearance > lowAltitudeThreshold) {
			pilot.nextLowAltitudeTone = 0;
			return;
		}
		if (hudTime < pilot.nextLowAltitudeTone) return;
		const proximity = 1 - THREE.MathUtils.clamp(clearance / lowAltitudeThreshold, 0, 1);
		audio.play('lowAltitude', undefined, pilot.slot, 0.15 + 0.85 * proximity);
		pilot.nextLowAltitudeTone = hudTime + lowAltitudeInterval;
	}

	function switchAlly(pilot: Pilot) {
		const available = [...aircraft].filter((craft) =>
			craft.state === 'flying' && (craft === pilot.craft || reserves.has(craft)));
		if (!available.length) {
			const survivors = [...pilots].filter((seat) => seat !== pilot && seat.craft.state === 'flying').map((seat) => seat.craft);
			const nextView = survivors[(survivors.indexOf(pilot.watching!) + 1) % survivors.length];
			if (!nextView) return;
			pilot.camera.position.add(nextView.object.position).sub(viewPosition(pilot));
			pilot.watching = nextView;
			audio.setPosition(pilot.slot, nextView.object.position);
			return;
		}
		const next = available[(available.indexOf(pilot.craft) + 1) % available.length];
		if (next === pilot.craft) return;
		pilot.camera.position.add(next.object.position).sub(viewPosition(pilot));
		if (pilot.craft.state === 'flying') reserves.add(pilot.craft);
		else retired.add(pilot.craft);
		reserves.delete(next);
		pilot.craft = next;
		pilot.watching = undefined;
		pilot.handoffNoticeUntil = hudTime + 1.8;
		pilot.handoffAt = undefined;
		pilot.nextLowAltitudeTone = 0;
		next.lockTarget = undefined;
		next.lockTime = 0;
		next.damageBar = undefined;
		audio.setPosition(pilot.slot, next.object.position);
	}

	function stepSeat(pilot: Pilot, dt: number, controls: FlightControls) {
		const switchPressed = controls.switchUnit && !pilot.switchHeld;
		pilot.switchHeld = controls.switchUnit;
		if (switchPressed) switchAlly(pilot);
		stepPilot(pilot.craft, dt, controls);
	}

	function cruiseAfterVictory(dt: number) {
		for (const craft of aircraft) {
			if (craft.state !== 'complete') continue;
			craft.direction.setY(0);
			if (craft.direction.lengthSq() < 0.001) craft.direction.copy(forward);
			craft.direction.normalize();
			craft.object.quaternion.slerp(turn.setFromUnitVectors(forward, craft.direction), 1 - Math.exp(-2.5 * dt));
			craft.airframe.rotation.z = THREE.MathUtils.damp(craft.airframe.rotation.z, 0, 3, dt);
			craft.speed = THREE.MathUtils.damp(craft.speed, cruiseSpeed, 2, dt);
			craft.object.position.addScaledVector(craft.direction, craft.speed * dt);
		}
	}

	function step(dt: number, controls: FlightControls) {
		hudTime += dt;
		for (const craft of aircraft) stepWreck(craft, dt);
		stepEnemyWrecks(dt);
		stepHitSmoke(dt);
		waterEffects.step(dt);
		missileSmoke.step(dt);
		if (!battleStarted) {
			if (returnFlight) stepReturn(dt);
			else {
				for (const pilot of pilots) pilot.craft.object.position.addScaledVector(forward, cruiseSpeed * dt);
				placeReserveFormation(local.craft.object.position);
			}
			sweepOldEncounter(dt);
			return;
		}
		if (!targets.length) {
			cruiseAfterVictory(dt);
			updateShots(dt);
			return;
		}
		// Commit control changes before simulating movement and damage for this tick.
		const localControls = controls;
		for (const pilot of pilots) {
			const command = pilot.controls?.() ?? localControls;
			stepSeat(pilot, dt, command);
		}
		for (const craft of reserves) stepWingman(craft, dt);
		time += dt;
		for (const target of targets) {
			const pursuit = nearestFlyingAircraft(target.object.position);
			patrolTarget(target, dt, pursuit);
			updateEnemyFlare(target);
			updateEnemyAttack(target, dt, pursuit);
			launchCarrierFighter(target);
		}
		updateShots(dt);
		if (targets.length) {
			for (const pilot of pilots) updateLowAltitudeWarning(pilot);
		} else {
			for (const craft of aircraft) if (craft.state === 'flying') craft.state = 'complete';
		}
	}

	function screenPoint(point: THREE.Vector3, camera: THREE.Camera): ScreenPoint | undefined {
		point.project(camera);
		if (Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || Math.abs(point.z) > 1) return;
		return { x: (point.x + 1) * 50, y: (1 - point.y) * 50 };
	}

	function navigationFor(pilot: Pilot) {
		const { camera } = pilot;
		const craft = pilot.watching ?? pilot.craft;
		const origin = viewPosition(pilot);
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

		const enemies = remote ? renderedEntities().filter(entity => entity.kind === 'enemy').map(entity => entity.position)
			: targets.map(target => centerOf(target, new THREE.Vector3()));
		for (const position of enemies) {
			const center = targetCenter.copy(position);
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
		if (remote) for (const entity of renderedEntities()) {
			if (entity.kind === 'ally' && entity.id !== predictedId) addContact(entity.position,'ally');
		}
		else for (const ally of aircraft) {
			if (ally !== craft && ally.state !== 'crashed') addContact(ally.object.position, 'ally');
		}
		const radar: Radar = {
			heading: Math.atan2(craft.direction.x, -craft.direction.z),
			contacts,
			islands: terrain.islands()
				.filter(({ x, z, radius }) => Math.hypot(x - origin.x, z - origin.z) < radarRange + radius)
				.map(({ x, z, radius }) => ({ ...radarPoint(x, z), radius: radius * 50 / radarRange }))
		};
		return { radar, edges };
	}

	function drawNavigation(context: CanvasRenderingContext2D, status: FlightHud, width: number, height: number) {
		const size = snapHud(Math.min(92, Math.min(width, height) * 0.27));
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
			context.fillRect(snapHud(contact.x * size / 100) - 2, snapHud(contact.y * size / 100) - 2, 4, 4);
		}
		context.translate(midpoint, midpoint);
		context.rotate(status.radar.heading - Math.PI / 2);
		drawTriangle(context, '#fff4d8');
		context.restore();
		drawHudLabel(context, `아군 ${status.allies}`, (left + size + 8) / 2, top / 2, 'left', '#a7faed');

		for (const marker of status.edges) {
			context.save();
			context.translate(snapHud(marker.x * width / 100), snapHud(marker.y * height / 100));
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
		const target = pilot.craft.state === 'flying' ? pilot.craft.lockTarget : undefined;
		const lock = !target ? 'searching' : pilot.craft.lockTime >= missile.lockTime ? 'locked' : 'acquiring';
		const aim = (pilot.craft.state === 'ready' || pilot.craft.state === 'flying')
			? screenPoint(aimPoint.copy(pilot.craft.object.position).addScaledVector(pilot.craft.direction, 70), pilot.camera)
			: undefined;
		return {
			lock,
			...navigationFor(pilot),
			allies: [...aircraft].filter((craft) => craft.health > 0 && (craft.state === 'flying' || craft.state === 'complete')).length,
			aim,
			marker: target ? screenPoint(centerOf(target, targetCenter), pilot.camera) : undefined
		};
	}

	function textFor(pilot: Pilot): FlightText {
		if (pilot.craft.state === 'ready' || pilot.craft.state === 'returning') {
			return { message: pilot.slot === 0 ? undefined : '호스트의 게임 시작 대기' };
		}
		if (pilot.craft.state === 'complete') return { message: '표적 전부 격파' };
		if (pilot.craft.state === 'falling' || pilot.craft.state === 'crashed') {
			const available = [...reserves].some((craft) => craft.state === 'flying');
			const otherPlayer = [...pilots].some((seat) => seat !== pilot && seat.craft.state === 'flying');
			return { message: available ? '아군 유닛 전환 키를 눌러 계속 플레이'
				: pilot.watching ? '아군 플레이어 관전 · 전환 키로 시점 변경'
				: otherPlayer ? '전환 키를 눌러 아군 플레이어 관전' : '기체 추락' };
		}

		const incoming = shots.some((shot) => shot.victim === pilot.craft && shot.kind === 'missile' && shot.guided);
		const warning = incoming ? '적 미사일 접근'
			: targets.some((enemy) => enemy.lockVictim === pilot.craft) ? '적 미사일 락온' : undefined;
		return { hit: pilot.hitUntil > hudTime ? pilot.hitKind : undefined, altitude: `고도 ${Math.round(pilot.craft.object.position.y)} m`, warning,
			message: pilot.handoffNoticeUntil > hudTime ? '아군 기체 조종권 인계' : undefined };
	}

	function drawHealthBars(context: CanvasRenderingContext2D, camera: THREE.Camera, width: number, height: number) {
		function draw(object: THREE.Object3D, health: number, maxHealth: number, bar?: DamageBar, heightOffset = 4.5) {
			if (!bar || hudTime - bar.at >= damageBarDuration) return;
			const position = screenPoint(aimPoint.copy(object.position).addScaledVector(worldUp, heightOffset), camera);
			if (!position) return;
			const x = snapHud(width * position.x / 100 - 17);
			const y = snapHud(height * position.y / 100 - 9);
			context.fillStyle = '#10232c';
			context.fillRect(x, y, 34, 8);
			context.fillStyle = '#fc655d';
			context.fillRect(x + 2, y + 2, snapHud(30 * trailingHealth(bar, health, hudTime) / maxHealth), 4);
			context.fillStyle = '#77e46e';
			context.fillRect(x + 2, y + 2, snapHud(30 * health / maxHealth), 4);
		}
		function drawTarget(target: Target) {
			draw(target.object, target.health, target.maxHealth, target.damageBar, target.patrol === 'air' ? 4.5 : 10);
		}
		if (remote && remoteFrame) {
			for (const bar of remoteFrame.bars) {
				const position = screenPoint(aimPoint.fromArray(bar.p), camera);
				if (!position) continue;
				const x = snapHud(width * position.x / 100 - 17);
				const y = snapHud(height * position.y / 100 - 9);
				context.fillStyle = '#10232c'; context.fillRect(x,y,34,8);
				context.fillStyle = '#fc655d'; context.fillRect(x+2,y+2,snapHud(30*bar.trail/bar.max),4);
				context.fillStyle = '#77e46e'; context.fillRect(x+2,y+2,snapHud(30*bar.health/bar.max),4);
			}
			return;
		}
		for (const craft of aircraft) draw(craft.object, craft.health, playerHealth, craft.damageBar);
		for (const target of targets) drawTarget(target);
		for (const wreck of enemyWrecks) drawTarget(wreck.target);
	}

	function drawWeaponCharge(context: CanvasRenderingContext2D, craft: Aircraft, width: number, height: number) {
		const x = width - 86;
		const y = height - 16;
		const charging = (next: number, duration: number) => THREE.MathUtils.clamp(1 - (next - time) / duration, 0, 1);
		const outline = '#fff4d8';
		const backing = '#10232c';
		const charge = '#a7faed';
		context.save();
		context.lineWidth = 2;
		context.strokeStyle = outline;
		function drawRound(xOffset: number, row: number, progress: number, underwater: boolean) {
			const tail = underwater ? 4 : 7;
			context.beginPath();
			context.moveTo(xOffset, row - tail);
			context.lineTo(xOffset + 9, row - 4);
			context.lineTo(xOffset + 31, row - 4);
			context.lineTo(xOffset + 40, row - (underwater ? 2 : 0));
			if (underwater) context.lineTo(xOffset + 40, row + 2);
			context.lineTo(xOffset + 31, row + 4);
			context.lineTo(xOffset + 9, row + 4);
			context.lineTo(xOffset, row + tail);
			context.closePath();
			context.fillStyle = backing;
			context.fill();
			context.save();
			context.clip();
			context.fillStyle = underwater ? '#ffcf87' : charge;
			context.fillRect(xOffset, snapHud(row - tail), snapHud(40 * progress), 2 * tail);
			context.restore();
			context.stroke();
		}
		for (let slot = 0; slot < missile.capacity; slot++) {
			const progress = slot < craft.missiles ? 1 : slot === craft.missiles ? charging(craft.nextMissile, missile.reloadTime) : 0;
			drawRound(x, y - slot * 18, progress, false);
		}
		for (let slot = 0; slot < torpedo.capacity; slot++) {
			const progress = slot < craft.torpedoes ? 1 : slot === craft.torpedoes ? charging(craft.nextTorpedo, torpedo.reloadTime) : 0;
			drawRound(x - 50, y - slot * 18, progress, true);
		}

		const centerX = width - 22;
		const centerY = y - 8;
		const radius = 13;
		const flareCharge = charging(craft.nextFlare, flare.interval);
		context.beginPath();
		context.arc(centerX, centerY, radius, 0, Math.PI * 2);
		context.fillStyle = backing;
		context.fill();
		context.stroke();
		const top = -Math.PI / 2;
		context.beginPath();
		context.moveTo(centerX, centerY);
		context.arc(centerX, centerY, radius - 2, top, top + Math.PI * 2 * flareCharge);
		context.closePath();
		context.fillStyle = charge;
		context.fill();
		context.fillStyle = flareCharge > 0.5 ? backing : outline;
		context.fillRect(centerX - 2, centerY - 4, 2, 8);
		context.fillRect(centerX - 4, centerY - 2, 8, 2);
		context.restore();
	}

	function drawHudLabel(
		context: CanvasRenderingContext2D, label: string, x: number, y: number,
		align: 'left' | 'center' | 'right', color = '#fff4d8', background = '#10232c'
	) {
		context.save();
		// Rasterize at the output resolution so small glyphs land on full pixels.
		context.resetTransform();
		context.font = 'bold 11px system-ui';
		context.textAlign = 'left';
		context.textBaseline = 'alphabetic';
		const pad = 4;
		const textWidth = Math.ceil(context.measureText(label).width);
		const width = textWidth + pad * 2;
		const offset = align === 'center' ? width / 2 : align === 'right' ? width : 0;
		const left = Math.round(x - offset);
		const top = Math.round(y);
		context.fillStyle = background;
		context.fillRect(left, top, width, 17);
		context.fillStyle = color;
		context.fillText(label, left + pad, top + 12);
		context.restore();
	}


	function renderFlightFrame(pilot: Pilot, renderer: THREE.WebGLRenderer, context: CanvasRenderingContext2D) {
		const view = viewPosition(pilot);
		water.centerAt(view);
		renderer.render(scene, pilot.camera);
		// Logical HUD dimensions are double the shared pixel raster.
		const width = context.canvas.width * 2;
		const height = context.canvas.height * 2;
		const sourceWidth = context.canvas.width;
		const sourceHeight = context.canvas.height;
		context.drawImage(renderer.domElement, 0, renderer.domElement.height - sourceHeight, sourceWidth, sourceHeight, 0, 0, width, height);
		const inMenu = pilot.craft.state === 'ready' || pilot.craft.state === 'returning';
		if (inMenu && (remote || pilot.slot !== 0) && menuLogo.complete && menuLogo.naturalWidth > 0) {
			context.save();
			context.resetTransform();
			context.imageSmoothingEnabled = false;
			const scale = Math.max(1, Math.floor(context.canvas.width * 0.4 / menuLogo.naturalWidth));
			context.drawImage(menuLogo, 6, 6, menuLogo.naturalWidth * scale, menuLogo.naturalHeight * scale);
			context.restore();
		}
		if (!inMenu) {
			const hud = remote ? replicaHudFor(pilot) : hudFor(pilot);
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
		if (pilot.craft.state === 'flying' && (!remote || (remoteFrame?.status as FlightStatus | undefined)?.state === 'flying')) drawWeaponCharge(context, pilot.craft, width, height);
	}

	const assets = new Map<string, { geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[] }>();
	const assetKeys = new Map<THREE.BufferGeometry, Map<THREE.Material | THREE.Material[], string>>();
	const replica = new THREE.Group();
	scene.add(replica);
	const replicaObjects = new Map<number, { mesh: THREE.Mesh; target: VisualState; velocity: THREE.Vector3 }>();
	let remoteFrame: WorldState | undefined;
	let replicaEntities: NonNullable<WorldState['entities']> = [];
	let predictedId = -1;
	let localTargetId = 0;
	let localLockTime = 0;
	let predictionAccumulator = 0;
	let predictionControls: (() => FlightControls) | undefined;
	let ownState: NonNullable<WorldState['own']> | undefined;
	const correction = new THREE.Vector3();
	const entitySnapshotAt = new WeakMap<Pilot, { key: string; at: number }>();
	const ownSnapshotAt = new WeakMap<Pilot, { id: number; at: number; state: string }>();
	let sequence = 0;
	let lastRemoteAt = 0;
	let assetsReady = false;
	const replicaPosition = new THREE.Vector3();
	const replicaRotation = new THREE.Quaternion();
	const replicaScale = new THREE.Vector3();

	function registerAsset(key: string, mesh: THREE.Mesh) {
		assets.set(key, { geometry: mesh.geometry, material: mesh.material });
		const materials = assetKeys.get(mesh.geometry) ?? new Map();
		materials.set(mesh.material, key);
		assetKeys.set(mesh.geometry, materials);
	}

	function buildAssets() {
		for (const kind of models) {
			const model = templates.get(kind)!;
			for (const [suffix, root] of [['normal', model], ['parts', detailedFlightModel(model)]] as const) {
				let index = 0;
				root?.traverse((object) => {
					if (object instanceof THREE.Mesh) registerAsset(kind + '/' + suffix + '/' + index++, object);
				});
			}
		}
		for (const [key, geometry, material] of [
			['gun', shotGeometry, shotMaterial], ['enemyGun', shotGeometry, enemyGunMaterial],
			['missile', missileGeometry, missileMaterial], ['enemyMissile', missileGeometry, enemyMissileMaterial],
			['torpedo', torpedoGeometry, torpedoMaterial], ['flare', flareGeometry, flareMaterial]
		] as const) registerAsset(key, new THREE.Mesh(geometry, material));
		assetsReady = true;
		if (remoteFrame) {
			const pending = remoteFrame;
			remoteFrame = undefined;
			receiveWorld(pending);
		}
	}

	function snapshotFor(pilot: Pilot): WorldState {
		scene.updateMatrixWorld(true);
		const visuals: VisualState[] = [];
		scene.traverseVisible((object) => {
			if (!(object instanceof THREE.Mesh) || object instanceof THREE.InstancedMesh) return;
			const asset = assetKeys.get(object.geometry)?.get(object.material);
			if (!asset) return;
			object.matrixWorld.decompose(replicaPosition, replicaRotation, replicaScale);
			visuals.push({
				id: object.id, asset,
				p: replicaPosition.toArray().map((value) => Math.round(value * 1000) / 1000),
				q: replicaRotation.toArray().map((value) => Math.round(value * 10000) / 10000),
				s: replicaScale.toArray().map((value) => Math.round(value * 1000) / 1000)
			});
		});
		const bars: WorldState['bars'] = [];
		const addBar = (object: THREE.Object3D, health: number, max: number, bar: DamageBar | undefined, elevation: number) => {
			if (!bar || hudTime - bar.at >= damageBarDuration) return;
			bars.push({p:object.position.clone().addScaledVector(worldUp,elevation).toArray(),health,max,
				trail:trailingHealth(bar,health,hudTime)});
		};
		for (const craft of aircraft) addBar(craft.object,craft.health,playerHealth,craft.damageBar,4.5);
		for (const target of [...targets,...enemyWrecks.map(wreck=>wreck.target)]) addBar(
			target.object,target.health,target.maxHealth,target.damageBar,target.patrol==='air'?4.5:10);
		const craft = pilot.watching ?? pilot.craft;
		const previous = ownSnapshotAt.get(pilot);
		const controlled = !pilot.watching && craft.state === 'flying';
		const ownIds = new Set<number>();
		if (controlled) craft.object.traverse(object => ownIds.add(object.id));
		const refreshOwn = !previous || previous.id !== craft.object.id || previous.state !== craft.state || hudTime - previous.at >= 0.2;
		const ownVisuals = controlled ? visuals.filter(item => ownIds.has(item.id)) : [];
		if (controlled) for (let i = visuals.length - 1; i >= 0; i--) if (ownIds.has(visuals[i].id)) visuals.splice(i,1);
		if (refreshOwn) ownSnapshotAt.set(pilot,{id:craft.object.id,at:hudTime,state:craft.state});
		const entities = [
				...targets.map(target => ({object:target.object,center:centerOf(target,new THREE.Vector3()),kind:'enemy' as const,radius:target.radius})),
				...[...aircraft].filter(craft=>craft.health>0).map(craft=>({object:craft.object,center:craft.object.position.clone(),kind:'ally' as const,radius:4}))
			].flatMap(entity=>{
				let mesh: THREE.Mesh | undefined;
				entity.object.traverseVisible(object=>{if(!mesh && object instanceof THREE.Mesh && assetKeys.get(object.geometry)?.has(object.material))mesh=object;});
				return mesh ? [{id:entity.object.id,visual:mesh.id,center:entity.center.applyMatrix4(mesh.matrixWorld.clone().invert()).toArray().map(value=>Math.round(value*1000)/1000),kind:entity.kind,radius:entity.radius}] : [];
			});
		const entityKey = JSON.stringify(entities);
		const priorEntities = entitySnapshotAt.get(pilot);
		const refreshEntities = !priorEntities || priorEntities.key !== entityKey || hudTime - priorEntities.at >= 1;
		if (refreshEntities) entitySnapshotAt.set(pilot,{key:entityKey,at:hudTime});
		return {
			type: 'world', version: 1, sequence: ++sequence, time, hudTime, bars,
			controlled: controlled ? craft.object.id : undefined,
			own: controlled && refreshOwn ? { id: craft.object.id, at: hudTime, p: craft.object.position.toArray(), q: craft.object.quaternion.toArray(), speed: craft.speed, bank: craft.airframe.rotation.z, visuals: ownVisuals } : undefined,
			smoke: [...damagedAircraft.keys()].map((object) => ({
				p: object.position.toArray(), direction: forward.clone().applyQuaternion(object.quaternion).toArray()
			})),
			visuals,
			view: { p: controlled ? [] : viewPosition(pilot).toArray(), direction: controlled ? [] : craft.direction.toArray(), state: craft.state, speed: craft.speed, zoom: pilot.camera.zoom },
			player: {
				health: pilot.craft.health, missiles: pilot.craft.missiles, torpedoes: pilot.craft.torpedoes,
				nextMissile: pilot.craft.nextMissile, nextTorpedo: pilot.craft.nextTorpedo, nextFlare: pilot.craft.nextFlare
			},
			entities: refreshEntities ? entities : undefined,
			allies: [...aircraft].filter(craft=>craft.health>0 && (craft.state==='flying'||craft.state==='complete')).length,
			status: { state: pilot.craft.state, canStart: false, text: textFor(pilot) }
		};
	}

	function receiveWorld(frame: WorldState) {
		if (!remote || frame.version !== 1 || (remoteFrame && frame.sequence <= remoteFrame.sequence)) return;
		const initial = !remoteFrame || predictedId !== (frame.controlled ?? -1);
		const snapshotInterval = remoteFrame ? THREE.MathUtils.clamp(frame.hudTime - remoteFrame.hudTime,0.02,0.2) : 0.05;
		remoteFrame = frame;
		if (frame.entities) replicaEntities = frame.entities;
		lastRemoteAt = performance.now();
		if (!assetsReady) return;
		time = frame.time;
		hudTime = frame.hudTime;
		battleStarted = frame.view.state !== 'ready' && frame.view.state !== 'returning';
		Object.assign(local.craft, frame.player);
		local.craft.state = frame.view.state as FlightStatus['state'];
		if (initial) { ownState = undefined; predictionAccumulator = 0; correction.set(0,0,0); localTargetId=0; localLockTime=0; }
		if (frame.own) {
			const error = new THREE.Vector3().fromArray(frame.own.p).sub(local.craft.object.position);
			if (initial || !ownState || error.length() > 120) {
				ownState = frame.own;
				local.craft.airframe.rotation.z = frame.own.bank;
				local.craft.object.position.fromArray(frame.own.p);
				local.craft.object.quaternion.fromArray(frame.own.q).normalize();
				local.craft.speed = frame.own.speed;
				correction.set(0,0,0);
			} else if (error.length() > 30) {
				correction.copy(error);
				local.craft.object.quaternion.slerp(new THREE.Quaternion().fromArray(frame.own.q).normalize(),0.25);
				local.craft.speed = frame.own.speed;
			} else correction.set(0,0,0);
			local.craft.direction.copy(forward).applyQuaternion(local.craft.object.quaternion);
		}
		predictedId = frame.controlled ?? -1;
		if (predictedId < 0) {
			ownState = undefined;
			correction.set(0,0,0);
			local.craft.direction.fromArray(frame.view.direction).normalize();
			local.craft.speed = frame.view.speed;
		}
		if (predictedId < 0 && (initial || local.craft.object.position.distanceToSquared(replicaPosition.fromArray(frame.view.p)) > 160 ** 2)) {
			local.craft.object.position.fromArray(frame.view.p);
			local.camera.position.copy(local.craft.object.position).add(cameraOffset);
		}
		const ownVisuals = ownState?.visuals ?? [];
		const present = new Set<number>();
		for (const visual of [...frame.visuals,...ownVisuals]) {
			present.add(visual.id);
			let item = replicaObjects.get(visual.id);
			if (!item) {
				const asset = assets.get(visual.asset);
				if (!asset) continue;
				const mesh = new THREE.Mesh(asset.geometry, asset.material);
				mesh.position.fromArray(visual.p);
				mesh.quaternion.fromArray(visual.q).normalize();
				mesh.scale.fromArray(visual.s);
				replica.add(mesh);
				item = { mesh, target: visual, velocity: new THREE.Vector3() };
				replicaObjects.set(visual.id, item);
			}
			item.velocity.fromArray(visual.p).sub(replicaPosition.fromArray(item.target.p)).divideScalar(snapshotInterval);
			if (item.velocity.length() > 250) item.velocity.set(0,0,0);
			item.target = visual;
		}
		for (const [id, item] of replicaObjects) {
			if (!present.has(id)) {
				replica.remove(item.mesh);
				replicaObjects.delete(id);
			}
		}
	}

	function stepReplica(dt: number) {
		waterEffects.step(dt);
		missileSmoke.step(dt);
		if (!remoteFrame) return;
		const elapsed = Math.min(0.1, Math.max(0, (performance.now() - lastRemoteAt) / 1000));
		time = remoteFrame.time + elapsed;
		for (const emitter of remoteFrame.smoke) {
			if (Math.random() < dt / 0.09) missileSmoke.emit(replicaPosition.fromArray(emitter.p),desired.fromArray(emitter.direction));
		}
		const predicting = predictedId >= 0 && ownState;
		if (predicting) {
			predictionAccumulator += dt;
			const controls = predictionControls?.() ?? input.read();
			while (predictionAccumulator >= tick) {
				moveAircraft(local.craft,tick,controls,local.craft.object.position.y-groundAt(local.craft.object.position.x,local.craft.object.position.z));
				predictionAccumulator -= tick;
			}
			const amount = 1 - Math.exp(-6 * dt);
			local.craft.object.position.addScaledVector(correction,amount);
			correction.multiplyScalar(1-amount);
		}
		const ownIds = new Set(ownState?.visuals.map(visual => visual.id));
		const rotationDelta = new THREE.Quaternion();
		if (ownState) rotationDelta.copy(local.craft.object.quaternion)
			.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1), local.craft.airframe.rotation.z - ownState.bank))
			.multiply(new THREE.Quaternion().fromArray(ownState.q).invert());
		for (const { mesh, target, velocity } of replicaObjects.values()) {
			if (ownState && ownIds.has(target.id)) {
				mesh.position.fromArray(target.p).sub(new THREE.Vector3().fromArray(ownState.p)).applyQuaternion(rotationDelta).add(local.craft.object.position);
				mesh.quaternion.fromArray(target.q).premultiply(rotationDelta).normalize();
				mesh.scale.fromArray(target.s);
				continue;
			}
			mesh.position.lerp(replicaPosition.fromArray(target.p).addScaledVector(velocity,elapsed), 1 - Math.exp(-35 * dt));
			mesh.quaternion.slerp(replicaRotation.fromArray(target.q).normalize(), 1 - Math.exp(-35 * dt));
			mesh.scale.copy(replicaScale.fromArray(target.s));
			if (target.asset === 'missile' || target.asset === 'enemyMissile') {
				if (Math.random() < dt * 25) missileSmoke.emit(mesh.position, forward.clone().applyQuaternion(mesh.quaternion));
			}
		}
		if (predictedId < 0) local.craft.object.position.lerp(replicaPosition.fromArray(remoteFrame.view.p)
			.addScaledVector(local.craft.direction, remoteFrame.view.state === 'flying' ? remoteFrame.view.speed * elapsed : 0), 1 - Math.exp(-35 * dt));
		updateReplicaLock(dt);
	}

	function renderedEntities() {
		return replicaEntities.flatMap(entity=>{
			const item=replicaObjects.get(entity.visual);
			if(!item)return [];
			item.mesh.updateMatrixWorld(true);
			return [{...entity,position:new THREE.Vector3().fromArray(entity.center).applyMatrix4(item.mesh.matrixWorld)}];
		});
	}

	function updateReplicaLock(dt: number) {
		let candidate=0;
		let alignment=missile.lockDot;
		const entities=renderedEntities();
		const previous=entities.find(entity=>entity.kind==='enemy' && entity.id===localTargetId);
		if(previous && predictedId>=0 && local.craft.state==='flying') {
			const delta=previous.position.clone().sub(local.craft.object.position);
			const distance=delta.length();
			const score=distance>0?delta.dot(local.craft.direction)/distance:0;
			if(distance<=missile.lockRange+10 && distance>previous.radius && score>=missile.lockDot-0.005) {
				candidate=previous.id;
				alignment=score+0.01;
			}
		}
		if(predictedId>=0 && local.craft.state==='flying') for(const entity of entities) {
			if(entity.kind!=='enemy')continue;
			const delta=entity.position.clone().sub(local.craft.object.position);
			const distance=delta.length();
			if(distance>missile.lockRange || distance<=entity.radius)continue;
			const score=delta.dot(local.craft.direction)/distance;
			if(score>alignment){alignment=score;candidate=entity.id;}
		}
		if(candidate!==localTargetId){localTargetId=candidate;localLockTime=0;}
		if(!candidate)return;
		const locked=localLockTime>=missile.lockTime;
		localLockTime+=dt;
		if(!locked && localLockTime>=missile.lockTime)audio.play('lockConfirmed');
	}

	function replicaHudFor(pilot: Pilot): FlightHud {
		const target=renderedEntities().find(entity=>entity.kind==='enemy' && entity.id===localTargetId);
		return {
			...navigationFor(pilot),allies:remoteFrame?.allies ?? 0,
			lock:!target?'searching':localLockTime>=missile.lockTime?'locked':'acquiring',
			aim:pilot.craft.state==='flying'?screenPoint(aimPoint.copy(pilot.craft.object.position).addScaledVector(pilot.craft.direction,70),pilot.camera):undefined,
			marker:target?screenPoint(target.position,pilot.camera):undefined
		};
	}

	function playRemoteSound(event: SoundEvent, slot: number) {
		if (event.effect === 'lockConfirmed') return;
		if (!remote || (event.slot !== undefined && event.slot !== slot) || (remoteFrame && remoteFrame.hudTime - event.at > 0.5)) return;
		audio.play(event.effect as Effect, event.position ? replicaPosition.fromArray(event.position) : undefined, 0, event.intensity);
		if (event.effect === 'waterImpact' && event.position) waterEffects.splash(event.position[0], event.position[2], 4);
	}

	function joinPilot(slot: number, controls: () => FlightControls) {
		const model = templates.get('player');
		if (!model || pilots.size >= 4) throw Error('플레이어 슬롯을 열 수 없습니다.');
		const pilot = createPilot(slot, controls);
		pilot.craft.object.add(pilot.craft.airframe);
		resetPilot(pilot, model, local.craft.object.position);
		if (returnFlight) prepareReturn(pilot);
		else if (battleStarted) pilot.craft.state = targets.length ? 'flying' : 'complete';
		aircraft.add(pilot.craft);
		pilots.add(pilot);
		scene.add(pilot.craft.object);
		let closed = false;
		return {
			snapshot: () => snapshotFor(pilot),
			attitude: () => ({id:pilot.craft.object.id,q:pilot.craft.object.quaternion.toArray() as import('./attitude').Attitude}),
			resize(width: number, height: number) {
				pilot.camera.aspect = width / height;
				pilot.camera.updateProjectionMatrix();
			},
			close() {
				if (closed) return;
				closed = true;
				pilots.delete(pilot);
				if (battleStarted && pilot.craft.state === 'flying') reserves.add(pilot.craft);
				else if (battleStarted) retired.add(pilot.craft);
				else removeAircraft(pilot.craft);
			}
		};
	}

	function resize() {
		const width = canvas.clientWidth;
		const height = canvas.clientHeight;
		if (width === 0 || height === 0) return;
		const { width: rasterX, height: rasterY } = fitFlightRaster(width, height);
		if (canvas.width !== rasterX || canvas.height !== rasterY || renderer.domElement.width !== rasterWidth || renderer.domElement.height !== rasterWidth) {
			canvas.width = rasterX;
			canvas.height = rasterY;
			renderer.setSize(rasterWidth, rasterWidth, false);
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
		const started = profiler.enabled ? performance.now() : 0;
		const frameInterval = lastFrame ? now - lastFrame : 0;
		let simulationSteps = 0;
		const dt = lastFrame ? Math.min((now - lastFrame) / 1000, 0.1) : tick;
		lastFrame = now;
		accumulator += dt;
		const localControls = touchControls ? mergeControls(input.read(),touchControls()) : input.read();
		const controls = externalControls ? mergeControls(localControls,externalControls()) : localControls;
		if (remote) {
			accumulator = 0;
			stepReplica(dt);
		}
		while (accumulator >= tick) {
			step(tick, controls);
			simulationSteps++;
			accumulator -= tick;
		}
		const simulationEnd = profiler.enabled ? performance.now() : 0;
		terrain.sync(
			Array.from(pilots, viewPosition),
			[
				...targets.map((target) => target.object.position),
				...[...aircraft].filter((craft) => canBeHit(craft)).map((craft) => craft.object.position),
				...enemyWrecks.filter((wreck) => wreck.falling).map((wreck) => wreck.target.object.position)
			]
		);
		for (const pilot of pilots) updateCamera(pilot, dt);
		const terrainEnd = profiler.enabled ? performance.now() : 0;
		renderer.setViewport(0, 0, canvas.width, canvas.height);
		renderFlightFrame(local, renderer, localOutput!);
		const localEnd = profiler.enabled ? performance.now() : 0;
		const remoteViews = 0;
		if (profiler.enabled) {
			const finished = performance.now();
			profiler.frame({
				frameInterval, simulationSteps, simulationMs: simulationEnd - started,
				terrainCameraMs: terrainEnd - simulationEnd, localRenderMs: localEnd - terrainEnd,
				remoteRenderMs: finished - localEnd, frameWorkMs: finished - started,
				remoteViews, players: pilots.size, enemies: targets.length, shots: shots.length
			});
		}
		if (now - lastReport >= 100) {
			report(remote && remoteFrame ? remoteFrame.status as FlightStatus : { state: local.craft.state, canStart: !returnFlight && !battleStarted && !targets.length, text: textFor(local) });
			lastReport = now;
		}
		frameId = requestAnimationFrame(frame);
	}

	function disposeModel(model: THREE.Object3D) {
		const detailed = detailedFlightModel(model);
		if (detailed) disposeModel(detailed);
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
		if (active) {
			prepareModelLighting(model, kind === 'player' || kind === 'fighter');
			templates.set(kind, modelBatcher.optimize(model, kind === 'player' || kind === 'fighter'));
		}
		else disposeModel(model);
	})).then(() => {
		if (!active) return;
		local.craft.object.add(local.craft.airframe);
		resetPilot(local, templates.get('player')!, local.craft.object.position.clone());
		if (remote) {
			local.craft.object.removeFromParent();
			local.craft.state = 'ready';
		} else spawnReserveAircraft(local.craft.object.position);
		buildAssets();
		frameId = requestAnimationFrame(frame);
	}).catch((error: unknown) => {
		if (active) fail(error);
	});

	return { startEncounter, restart, joinPilot, receiveWorld, playRemoteSound,
		remoteTargetId: () => localTargetId,
		localAttitude: () => ({id:local.craft.object.id,q:local.craft.object.quaternion.toArray() as import('./attitude').Attitude}),
		setTouchControls(read: () => FlightControls) { touchControls=read; },
		setControllerInput(read: () => FlightControls) { externalControls=read; },
		setRemoteMenu(open: () => void) { remoteMenu = open; },
		setPredictionControls(read: () => FlightControls) { predictionControls = read; },
		readControls: input.read, unlockAudio: audio.unlock,
		onHit(listener: (kind: HitKind, slot: number) => void) { hitListeners.add(listener); return () => { hitListeners.delete(listener); }; },
		onSound(listener: (event: SoundEvent) => void) { soundListeners.add(listener); return () => { soundListeners.delete(listener); }; }, configureInput: input.configure, suspendInput: input.suspend, dispose() {
		active = false;
		profiler.dispose();
		cancelAnimationFrame(frameId);
		observer.disconnect();
		input.dispose();
		audio.dispose();
		clearEnemyWrecks();
		waterEffects.dispose();
		missileSmoke.dispose();
		for (const model of templates.values()) disposeModel(model);
		modelBatcher.dispose();
		terrain.dispose();
		disposeModel(water.mesh);
		for (const geometry of [shotGeometry, missileGeometry, flareGeometry, torpedoGeometry]) geometry.dispose();
		for (const material of [shotMaterial, enemyGunMaterial, missileMaterial, enemyMissileMaterial, flareMaterial, torpedoMaterial]) {
			material.dispose();
		}
		sky.dispose();
		clearReserveAircraft();
		for (const pilot of pilots) {
			pilot.craft.wreckage.clear();
		}
		renderer.dispose();
	} };
}
