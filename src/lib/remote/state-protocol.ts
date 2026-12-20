export const stateVersion = 1;
export type Pose = { p: number[]; q: number[]; s: number[] };
export type VisualState = Pose & { id: number; asset: string };
export type WorldState = {
	controlled?: number;
	own?: { id: number; at: number; p: number[]; q: number[]; speed: number; bank: number; visuals: VisualState[] };
	type: 'world'; version: 1; sequence: number; time: number; hudTime: number;
	smoke: { p: number[]; direction: number[] }[];
	bars: { p: number[]; health: number; max: number; trail: number }[];
	visuals: VisualState[];
	view: { p: number[]; direction: number[]; state: string; speed: number; zoom: number };
	player: { health: number; missiles: number; torpedoes: number; nextMissile: number; nextTorpedo: number; nextFlare: number };
	entities?: { id: number; visual: number; center: number[]; kind: 'enemy' | 'ally'; radius: number }[];
	allies: number;
	status: unknown;
};
export type SoundEvent = { type: 'sound'; effect: string; at: number; position?: number[]; slot?: number; intensity: number };
