import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { Quaternion, Vector3 } from 'three';

const source = ts.transpileModule(readFileSync(new URL('../src/lib/flight/attitude.ts',import.meta.url),'utf8'), {
	compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}
}).outputText.replace("from 'three'",`from '${import.meta.resolve('three')}'`);
const { createTiltSteering, sensorAttitude, horizontalAttitude, anchoredAttitude, followAttitude, tiltSteering, steeringSensitivity } = await import('data:text/javascript,'+encodeURIComponent(source));
const forward = q => new Vector3(0,0,-1).applyQuaternion(new Quaternion().fromArray(q));
const close = (a,b,tolerance=1e-6) => assert.ok(new Quaternion().fromArray(a).angleTo(new Quaternion().fromArray(b))<tolerance);
const level = q => {
	assert.ok(Math.abs(forward(q).y)<1e-6);
	assert.ok(new Vector3(0,1,0).applyQuaternion(new Quaternion().fromArray(q)).y>0.999999);
};

test('a comfortable tilted grip and face-up grip can each define level flight in every screen orientation',()=>{
	for(const screen of [0,90,180,270])for(const alpha of [0,85,179,359]){
		const steering=createTiltSteering();
		steering.calibrate(sensorAttitude(alpha,35,15,screen));
		close(steering.update(sensorAttitude(alpha,35,15,screen),1/60),[0,0,0,1]);
		steering.calibrate(sensorAttitude(alpha,0,0,screen));
		close(steering.update(sensorAttitude(alpha,0,0,screen),1/60),[0,0,0,1]);
	}
});

test('holding a 20-degree deflection makes a U-turn and returning to center keeps the new heading',()=>{
	for(const screen of [0,90,270]){
		const steering=createTiltSteering();steering.calibrate(sensorAttitude(0,0,0,screen));
		let target;
		for(let i=0;i<144;i++)target=steering.update(sensorAttitude(20,0,0,screen),1/60);
		assert.ok(forward(target).z>0.99);
		level(target);
		const turned=target;
		for(let i=0;i<300;i++)target=steering.update(sensorAttitude(0,0,0,screen),1/60);
		close(target,turned);
	}
});

test('left and right turn in opposite directions; deadzone and wraparound do not cause drift',()=>{
	for(const angle of [20,-20]){
		const steering=createTiltSteering();steering.calibrate(sensorAttitude(0,0,0,90));
		const target=steering.update(sensorAttitude(angle,0,0,90),0.1);
		assert.ok(forward(target).x*angle<0);
	}
	const steering=createTiltSteering();steering.calibrate(sensorAttitude(359,0,0,90));
	for(let i=0;i<300;i++)close(steering.update(sensorAttitude(1,0,0,90),1/60),[0,0,0,1]);
	const turn=steering.update(sensorAttitude(30,0,0,90),60);
	assert.ok(new Quaternion().fromArray(turn).angleTo(new Quaternion())<=tiltSteering.turnRate*0.1+1e-6);
});

test('equivalent Euler samples at the vertical singularity produce the same controls',()=>{
	const a=createTiltSteering(),b=createTiltSteering();
	const neutral=sensorAttitude(0,0,0,90);a.calibrate(neutral);b.calibrate(neutral);
	const first=sensorAttitude(10,90,20,90),second=sensorAttitude(40,90,-10,90);
	assert.ok(first.angleTo(second)<1e-6);
	close(a.update(first,1/60),b.update(second,1/60));
	const negated=new Quaternion(-second.x,-second.y,-second.z,-second.w);
	const c=createTiltSteering();c.calibrate(neutral);
	close(b.update(second,1/60),c.update(negated,2/60));
});

test('vertical and inverted poses stay finite and continuous without Euler extraction',()=>{
	const steering=createTiltSteering();steering.calibrate(sensorAttitude(0,0,0,90));
	let previous;
	for(let beta=85;beta<=95;beta+=0.1){
		const target=steering.update(sensorAttitude(25,beta,20,90),1/60);
		assert.ok(target.every(Number.isFinite));assert.ok(Math.abs(Math.hypot(...target)-1)<1e-6);
		if(previous)assert.ok(new Quaternion().fromArray(target).angleTo(new Quaternion().fromArray(previous))<0.1);
		previous=target;
	}
	for(const beta of [179.999999,180,180.000001]){
		const target=steering.update(sensorAttitude(0,beta,0,90),1/60);
		assert.ok(target.every(Number.isFinite));
	}
});

test('host calibration discards a diving reference pitch and follows level with a rate limit',()=>{
	const yaw=new Quaternion().setFromAxisAngle(new Vector3(0,1,0),1.2);
	const diving=yaw.clone().multiply(new Quaternion().setFromAxisAngle(new Vector3(1,0,0),-Math.PI/2));
	const anchor=horizontalAttitude(diving.toArray());
	const target=anchoredAttitude(anchor,[0,0,0,1]);level(target);close(target,yaw.toArray());
	const before=diving.clone();followAttitude(diving,target,1/60);
	assert.ok(diving.angleTo(before)<=3.2/60+1e-6);
	for(let i=0;i<300;i++)followAttitude(diving,target,1/60);
	close(diving.toArray(),target,1e-5);
});


test('front alignment preserves accumulated heading while making the current tilt level',()=>{
	const steering=createTiltSteering();steering.calibrate(sensorAttitude(0,0,0,90));
	let turned;
	for(let i=0;i<144;i++)turned=steering.update(sensorAttitude(20,0,0,90),1/60);
	assert.ok(forward(turned).z>0.99);
	// Reposition the phone without requiring the plane to face the old world front.
	const repositioned=sensorAttitude(45,0,0,90);
	steering.alignFront(repositioned);
	for(let i=0;i<300;i++)close(steering.update(repositioned,1/60),turned);
	// A new grip becomes level while the accumulated turn remains unchanged.
	const tilted=sensorAttitude(45,25,15,90);
	const before=steering.update(tilted,0);assert.ok(Math.abs(forward(before).y)>0.01);
	steering.alignFront(tilted);
	for(let i=0;i<120;i++)close(steering.update(tilted,1/60),turned);
});


test('a 30-degree pitch grip stays level and pitch deviations still steer up and down after alignment',()=>{
	for(const [screen,beta,gamma,pitchAxis] of [[0,30,0,'beta'],[90,0,-30,'gamma'],[270,0,30,'gamma']]){
		const pose=(offset=0)=>sensorAttitude(0,pitchAxis==='beta'?beta+offset:beta,pitchAxis==='gamma'?gamma+(screen===90?-offset:offset):gamma,screen);
		const steering=createTiltSteering();steering.calibrate(sensorAttitude(0,0,0,screen));
		assert.ok(forward(steering.update(pose(),0)).y>0.4);
		steering.alignFront(pose());
		for(let i=0;i<300;i++)close(steering.update(pose(),1/60),[0,0,0,1]);
		assert.ok(forward(steering.update(pose(10),0)).y>0.1);
		assert.ok(forward(steering.update(pose(-10),0)).y<-.1);
		close(steering.update(pose(),0),[0,0,0,1]);
	}
});


test('sensitivity scales neutral-relative pitch to 90 degrees at 2x and 4x without changing the grip zero',()=>{
	for(const [gain,hand] of [[1,90],[2,45],[4,22.5],[2.5,36]]){
		const steering=createTiltSteering();const neutral=sensorAttitude(0,30,0,0);steering.calibrate(neutral);
		close(steering.update(neutral,0,gain),[0,0,0,1]);
		const target=steering.update(sensorAttitude(0,30+hand,0,0),0,gain);
		assert.ok(forward(target).y>0.999999);
		steering.alignFront(sensorAttitude(0,30+hand,0,0));
		close(steering.update(sensorAttitude(0,30+hand,0,0),0,gain),[0,0,0,1]);
	}
	assert.equal(steeringSensitivity(.1),1);assert.equal(steeringSensitivity(6),4);
	assert.equal(steeringSensitivity(2.34),2.3);assert.equal(steeringSensitivity(NaN),1);
});


test('controller menus accept known commands and reject malformed or duplicate commands',async()=>{
	const source=ts.transpileModule(readFileSync(new URL('../src/lib/remote/controller-menu.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext}}).outputText;
	const {readControllerMenu}=await import('data:text/javascript,'+encodeURIComponent(source));
	assert.deepEqual(readControllerMenu({view:'main',actions:[{id:'start',label:'게임 시작',disabled:true}]}),{view:'main',actions:[{id:'start',label:'게임 시작',disabled:true}]});
	assert.equal(readControllerMenu({view:'main',actions:[{id:'delete',label:'bad'}]}),undefined);
	assert.equal(readControllerMenu({view:'main',actions:[{id:'back',label:'back'},{id:'back',label:'duplicate'}]}),undefined);
	assert.equal(readControllerMenu({view:'unknown',actions:[]}),undefined);
});

test('sensor eligibility uses parent capabilities and lets older Ember report availability',async()=>{
	const source=ts.transpileModule(readFileSync(new URL('../src/lib/remote/sensor-context.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext}}).outputText;
	const {sensorAvailability}=await import('data:text/javascript,'+encodeURIComponent(source));
	assert.equal(sensorAvailability(),undefined);
	assert.equal(sensorAvailability({parentSecureContext:true,sensors:{orientation:true}}),undefined);
	assert.equal(typeof sensorAvailability({parentSecureContext:false,sensors:{orientation:true}}),'string');
	assert.equal(typeof sensorAvailability({parentSecureContext:true,sensors:{orientation:false}}),'string');
});
