export function controllerLayout(width: number, height: number) {
	return { width: Math.max(1,width,height), height: Math.max(1,Math.min(width,height)), rotation: height>width?90:0 };
}
