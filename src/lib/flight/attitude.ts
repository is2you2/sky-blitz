import { Euler, Quaternion, Vector3 } from 'three';

export type Attitude = [number, number, number, number];
const phoneToAircraft = new Quaternion().setFromAxisAngle(new Vector3(1,0,0),-Math.PI/2);
export const attitudeRate = 3.2;
export const attitudeResponse = 8;

export function validAttitude(value: unknown): Attitude | undefined {
	if(!Array.isArray(value)||value.length!==4||!value.every(n=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=1.01))return;
	const length=Math.hypot(...value);
	if(length<0.5||length>1.5)return;
	return value.map(n=>n/length) as Attitude;
}

export function sensorAttitude(alpha:number,beta:number,gamma:number,screenAngle:number): Quaternion {
	const radians=Math.PI/180;
	return new Quaternion().setFromEuler(new Euler(beta*radians,alpha*radians,-gamma*radians,'YXZ'))
		.multiply(phoneToAircraft)
		.multiply(new Quaternion().setFromAxisAngle(new Vector3(0,0,1),-screenAngle*radians)).normalize();
}

export function relativeAttitude(neutral:Quaternion,current:Quaternion): Attitude {
	const relative=neutral.clone().invert().multiply(current);
	return phoneToAircraft.clone().multiply(relative).multiply(phoneToAircraft.clone().invert()).normalize().toArray() as Attitude;
}

export function anchoredAttitude(anchor:Attitude,relative:Attitude): Attitude {
	return new Quaternion().fromArray(anchor).multiply(new Quaternion().fromArray(relative)).normalize().toArray() as Attitude;
}

export function followAttitude(current:Quaternion,target:Attitude,dt:number) {
	const goal=new Quaternion().fromArray(target).normalize();
	const angle=current.angleTo(goal);
	if(angle<1e-6)return;
	const step=Math.min(angle,attitudeRate*dt,angle*(1-Math.exp(-attitudeResponse*dt)));
	current.slerp(goal,step/angle).normalize();
}

export const tiltSteering = {
	deadzone: 3 * Math.PI / 180,
	fullTurn: 30 * Math.PI / 180,
	turnRate: 2.1
};

export function steeringSensitivity(value: number): number {
	return Number.isFinite(value) ? Math.round(Math.max(1,Math.min(4,value))*10)/10 : 1;
}

export function amplifyTilt(value: Quaternion, multiplier: number): Quaternion {
	const q=value.clone().normalize();
	if(q.w<0)q.set(-q.x,-q.y,-q.z,-q.w);
	const length=Math.hypot(q.x,q.y,q.z);
	if(length<1e-8)return new Quaternion();
	const angle=2*Math.atan2(length,q.w)*steeringSensitivity(multiplier);
	return new Quaternion().setFromAxisAngle(new Vector3(q.x/length,q.y/length,q.z/length),angle).normalize();
}

/** A face-up phone is a level aircraft, not the camera's downward-facing -90° frame. */
export function aircraftSensorAttitude(pose: Quaternion): Quaternion {
	return pose.clone().multiply(phoneToAircraft.clone().invert()).normalize();
}

/** Calibration retains heading only, so an already-diving aircraft is not the new zero pitch. */
export function horizontalAttitude(value: Attitude): Attitude {
	const q = new Quaternion().fromArray(value).normalize();
	const length = Math.hypot(q.y,q.w);
	if(length > 0.15)return [0,q.y/length,0,q.w/length];
	const forward = new Vector3(0,0,-1).applyQuaternion(q);
	const right = new Vector3(1,0,0).applyQuaternion(q);
	const angle = Math.hypot(forward.x,forward.z)>0.15
		? Math.atan2(-forward.x,-forward.z) : Math.atan2(-right.z,right.x);
	return new Quaternion().setFromAxisAngle(new Vector3(0,1,0),angle).toArray() as Attitude;
}

export function createTiltSteering() {
	const up = new Vector3(0,1,0);
	const observedHeading = new Quaternion();
	const neutralHeading = new Quaternion();
	const neutralTilt = new Quaternion();
	let heading = 0;
	function observe(pose: Quaternion) {
		const aircraft = aircraftSensorAttitude(pose);
		const length = Math.hypot(aircraft.y,aircraft.w);
		// Y-axis twist is undefined for an exactly inverted phone. Keep the last
		// valid heading in that region instead of amplifying tiny sensor noise.
		if(length > 0.15) observedHeading.set(0,aircraft.y/length,0,aircraft.w/length);
		return aircraft;
	}
	function align(pose: Quaternion) {
		const aircraft = observe(pose);
		neutralHeading.copy(observedHeading);
		neutralTilt.copy(observedHeading).invert().multiply(aircraft).normalize();
	}
	return {
		calibrate(pose: Quaternion) {
			align(pose);
			heading = 0;
		},
		alignFront(pose: Quaternion) {
			align(pose);
		},
		update(pose: Quaternion, dt: number, sensitivity = 1): Attitude {
			const aircraft = observe(pose);
			const deviation = neutralHeading.clone().invert().multiply(observedHeading);
			const raw = 2 * Math.atan2(deviation.y,deviation.w);
			const gain=steeringSensitivity(sensitivity);
			const angle = Math.atan2(Math.sin(raw),Math.cos(raw))*gain;
			const input = Math.sign(angle) * Math.min(1,Math.max(0,
				(Math.abs(angle)-tiltSteering.deadzone)/(tiltSteering.fullTurn-tiltSteering.deadzone)));
			heading += input * tiltSteering.turnRate * Math.max(0,Math.min(0.1,dt));
			heading = Math.atan2(Math.sin(heading),Math.cos(heading));
			const tilt = neutralTilt.clone().invert().multiply(observedHeading.clone().invert().multiply(aircraft));
			return new Quaternion().setFromAxisAngle(up,heading).multiply(amplifyTilt(tilt,gain)).normalize().toArray() as Attitude;
		}
	};
}
