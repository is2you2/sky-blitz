import type { FlightControls } from '../flight/input';

export function mergeControls(primary: FlightControls, extra: FlightControls): FlightControls {
	return {
		...primary,
		attitude: extra.attitude ?? primary.attitude, calibration: extra.attitude ? extra.calibration : primary.calibration,
		pitch: extra.pitch || primary.pitch, yaw: extra.yaw || primary.yaw,
		roll: extra.roll || primary.roll, throttle: extra.throttle || primary.throttle,
		missile: primary.missile || extra.missile, torpedo: primary.torpedo || extra.torpedo,
		flare: primary.flare || extra.flare, switchUnit: primary.switchUnit || extra.switchUnit
	};
}
