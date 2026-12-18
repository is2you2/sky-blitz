import type { FlightBindings } from '../flight/input';
import { connectEmberModule as connect } from './remote-play-sdk.js';

export type ModuleEvent = {
	type: string;
	config?: FlightBindings;
	peerId?: string;
	from?: string;
	data?: unknown;
	rtcConfiguration?: RTCConfiguration;
	reason?: string;
	message?: string;
	open?: boolean;
};

export type RemoteDescriptor = {
	version: 1;
	id: string;
	title: string;
	controls: { id: string; label: string; binding?: string }[];
	layout?: 'buttons' | 'classic' | 'dual-stick';
	inputSettings?: boolean;
	display?: { mode: 'fixed' | 'adaptive'; scaling?: 'integer' | 'fit'; pixelated?: boolean };
};

type EmberModule = {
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
