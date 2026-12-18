import * as THREE from 'three';

const tileSize = 120;
const surfaceSize = 4800;

export function createWaterSurface() {
	const size = 64;
	const pixels = new Uint8Array(size * size * 4);
	const sea = [57, 121, 138, 255];
	const ripple = [63, 129, 146, 255];
	const crest = [73, 140, 155, 255];
	for (let index = 0; index < pixels.length; index += 4) pixels.set(sea, index);

	for (const [x, y, length] of [
		[1, 3, 8], [24, 6, 11], [51, 12, 9], [9, 18, 12], [34, 22, 7],
		[56, 27, 13], [20, 30, 8], [3, 39, 7], [40, 37, 11], [25, 48, 11],
		[52, 51, 8], [10, 56, 10], [38, 62, 7]
	]) {
		for (let point = 0; point < length; point++) {
			const column = (x + point) % size;
			pixels.set(ripple, ((y + 1) % size * size + column) * 4);
			if (point > 1 && point < length - 2) pixels.set(crest, (y * size + column) * 4);
		}
	}

	const texture = new THREE.DataTexture(pixels, size, size);
	texture.colorSpace = THREE.SRGBColorSpace;
	texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
	texture.repeat.setScalar(surfaceSize / tileSize);
	texture.magFilter = THREE.NearestFilter;
	texture.minFilter = THREE.NearestMipmapLinearFilter;
	texture.generateMipmaps = true;
	texture.needsUpdate = true;

	const mesh = new THREE.Mesh(
		new THREE.PlaneGeometry(surfaceSize, surfaceSize),
		new THREE.MeshStandardMaterial({ map: texture, roughness: 0.88 })
	);
	mesh.rotation.x = -Math.PI / 2;
	return {
		mesh,
		centerAt({ x, z }: THREE.Vector3) {
			// Shift by whole tiles so the visible pattern stays fixed in world space.
			mesh.position.set(Math.floor(x / tileSize) * tileSize, 0, Math.floor(z / tileSize) * tileSize);
		}
	};
}
