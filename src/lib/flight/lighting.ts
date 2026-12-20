import {
	Color, Float32BufferAttribute, Matrix3, Mesh, MeshBasicMaterial, MeshLambertMaterial,
	MeshStandardMaterial, Raycaster, Vector3, type Object3D
} from 'three';

const sunlight = new Vector3(-90, 150, -80).normalize();
const sunlightColor = new Color(0xffe3c0);
const skyColor = new Color(0xd9efff);
const groundColor = new Color(0x475b54);

/** Fixed diffuse lighting, evaluated once when geometry is prepared. */
export function bakedLight(normal: Vector3, visibility = 1) {
	const hemisphere = normal.y * 0.5 + 0.5;
	return groundColor.clone().lerp(skyColor, hemisphere).multiplyScalar(0.72)
		.add(sunlightColor.clone().multiplyScalar(Math.max(0, normal.dot(sunlight)) * 0.65 * visibility));
}

export function prepareModelLighting(model: Object3D, aircraft: boolean) {
	model.updateMatrixWorld(true);
	const meshes: Mesh[] = [];
	model.traverse((object) => {
		object.castShadow = false;
		object.receiveShadow = false;
		if (object instanceof Mesh) {
			const materials = Array.isArray(object.material) ? object.material : [object.material];
			for (const material of materials) {
				material.transparent = false;
				material.opacity = 1;
				material.depthWrite = true;
			}
			meshes.push(object);
		}
	});
	const replacedMaterials = new Set<MeshStandardMaterial>();
	const replacedGeometry = new Set<import('three').BufferGeometry>();
	const ray = new Raycaster();
	const normalMatrix = new Matrix3();
	const normal = new Vector3();
	const position = new Vector3();
	const tint = new Color();

	for (const mesh of meshes) {
		const originals = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
		const converted = originals.map((source) => {
			if (!(source instanceof MeshStandardMaterial)) return source;
			replacedMaterials.add(source);
			const options = {
				color: source.color, map: source.map, alphaMap: source.alphaMap,
				transparent: false, opacity: 1, alphaTest: source.alphaTest,
				side: source.side, depthWrite: true, vertexColors: source.vertexColors,
				name: source.name
			};
			const material = aircraft
				? new MeshLambertMaterial({ ...options, emissive: source.emissive, emissiveMap: source.emissiveMap,
					emissiveIntensity: source.emissiveIntensity, flatShading: source.flatShading })
				: new MeshBasicMaterial({ ...options, vertexColors: true });
			material.name = source.name;
			return material;
		});
		if (!aircraft) {
			const original = mesh.geometry;
			const geometry = original.clone();
			if (!geometry.hasAttribute('normal')) geometry.computeVertexNormals();
			const points = geometry.getAttribute('position');
			const normals = geometry.getAttribute('normal');
			const existing = geometry.getAttribute('color');
			const colors = new Float32Array(points.count * 3);
			normalMatrix.getNormalMatrix(mesh.matrixWorld);
			for (let index = 0; index < points.count; index++) {
				normal.fromBufferAttribute(normals, index).applyNormalMatrix(normalMatrix);
				position.fromBufferAttribute(points, index).applyMatrix4(mesh.matrixWorld).addScaledVector(normal, 0.04);
				ray.set(position, sunlight);
				ray.near = 0.08;
				ray.far = 300;
				const visibility = ray.intersectObjects(meshes, false).length ? 0.35 : 1;
				tint.copy(bakedLight(normal, visibility));
				if (existing) tint.multiply(new Color().fromBufferAttribute(existing, index));
				tint.toArray(colors, index * 3);
			}
			geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
			mesh.geometry = geometry;
			replacedGeometry.add(original);
		}
		mesh.material = Array.isArray(mesh.material) ? converted : converted[0];
	}
	// Textures are retained by the converted materials.
	for (const material of replacedMaterials) material.dispose();
	for (const geometry of replacedGeometry) geometry.dispose();
}
