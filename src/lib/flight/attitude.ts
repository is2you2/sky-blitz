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
