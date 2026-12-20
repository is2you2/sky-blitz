export const rasterWidth = 320;
export const rasterHeight = 180;
export const displayFps = 30;

export function fitFlightRaster(width: number, height: number) {
	const portrait = height > width;
	const scale = Math.min(1, (portrait ? rasterHeight : rasterWidth) / width, (portrait ? rasterWidth : rasterHeight) / height);
	return {
		width: Math.max(1, Math.round(width * scale)),
		height: Math.max(1, Math.round(height * scale))
	};
}
