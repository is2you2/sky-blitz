import type { FlightBindings } from '../flight/input';
import { connectEmberModule as connect } from './remote-play-sdk.js';

export type ParentCapabilities = { parentSecureContext: boolean; sensors: {orientation: boolean; motion: boolean}; screenWakeLock: boolean; vibration: boolean; notifications: boolean; fullscreen: boolean };

export type SensorStatus = 'prompt' | 'granted' | 'denied' | 'unsupported' | 'stopped';

export type ModuleEvent = {
	status?: SensorStatus;
	alpha?: number | null;
	beta?: number | null;
	gamma?: number | null;
	absolute?: boolean;
	screenAngle?: number;
	timestamp?: number;
	type: string;
	config?: FlightBindings;
	peerId?: string;
	from?: string;
	data?: unknown;
	rtcConfiguration?: RTCConfiguration;
	reason?: string;
	message?: string;
	open?: boolean;
	text?: string;
	name?: string;
};

export type RemoteDescriptor = {
	version: 1;
	id: string;
	title: string;
	controls: { id: string; label: string; binding?: string }[];
	layout?: 'buttons' | 'classic' | 'dual-stick';
	inputSettings?: boolean;
	inputDefaults?: { keys?: Record<string, string>; pads?: Record<string, number>; axes?: Record<string, number> };
	chat?: boolean;
	display?: { mode: 'fixed' | 'adaptive'; scaling?: 'integer' | 'fit'; pixelated?: boolean };
};

type EmberModule = {
	capabilities(): Promise<ParentCapabilities>;
	qr: { svg(content: string, options?: {size?: number; padding?: number; ecl?: 'L'|'M'|'Q'|'H'}): Promise<string> };
	vibrate(pattern: number | number[]): Promise<boolean>;
	screen: { keepAwake(enabled: boolean): Promise<{enabled: boolean; supported: boolean}> };
	sensors: { start(options?: { orientation?: boolean; motion?: boolean }): Promise<{status:SensorStatus}>; stop(): Promise<unknown> };
	chat: { open(): Promise<unknown>; publish(message: {from: number; text: string; timestamp: string; name?: string}): Promise<unknown> };
	input: {
		get(): Promise<{ buttons: string[]; axes: string[]; config: FlightBindings }>;
		open(): Promise<boolean>;
	};
	request<T = unknown>(method: string, params?: unknown): Promise<T>;
	onEvent(handler: (event: ModuleEvent) => void): () => void;
	send(peerId: string, data: unknown): boolean;
	dispose(): void;
};

export const connectEmberModule = connect as (timeoutMs?: number) => Promise<EmberModule>;
