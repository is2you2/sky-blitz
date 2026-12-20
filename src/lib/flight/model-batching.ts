import {
	BufferGeometry, Color, DataTexture, Float32BufferAttribute, Group, Matrix4, Mesh,
	MeshBasicMaterial, MeshLambertMaterial, NearestFilter, SRGBColorSpace,
	SkinnedMesh, type Material, type Object3D
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const articulated = new Set(['TurretYaw', 'TurretPitch', 'GatlingRotorL', 'GatlingRotorR']);
const parts = new WeakMap<Object3D, Object3D>();

export function cloneFlightModel(template: Object3D) {
	const clone = template.clone();
	const source = parts.get(template);
	if (source) parts.set(clone, source);
	return clone;
}

/** Restore the detailed hierarchy only when damage first requires individual pieces. */
export function restoreFlightParts(root: Object3D) {
	root.traverse((object) => {
		const source = parts.get(object);
		if (!source) return;
		parts.delete(object);
		const detailed = source.clone();
		object.clear();
		object.add(...[...detailed.children]);
	});
}

export function detailedFlightModel(template: Object3D) {
	return parts.get(template);
}

export function createModelBatcher() {
	const pixels = new Uint8Array(256 * 4);
	const palette = new Map<number, number>();
	const texture = new DataTexture(pixels, 256, 1);
	texture.colorSpace = SRGBColorSpace;
	texture.magFilter = texture.minFilter = NearestFilter;
	texture.generateMipmaps = false;
	const basic = new MeshBasicMaterial({ map: texture, vertexColors: true });
	const lambert = new MeshLambertMaterial({ map: texture, vertexColors: true, flatShading: true });

	function paletteU(color: Color) {
		const hex = color.getHex();
		let index = palette.get(hex);
		if (index === undefined) {
			index = palette.size;
			if (index >= 256) throw Error('모델 색상 팔레트가 256색을 초과했습니다.');
			palette.set(hex, index);
			pixels.set([hex >> 16, (hex >> 8) & 255, hex & 255, 255], index * 4);
			texture.needsUpdate = true;
		}
		return (index + 0.5) / 256;
	}

	return {
		optimize(source: Object3D, aircraft: boolean) {
			// Existing textured or animated assets retain their authored representation.
			let compatible = true;
			source.traverse((object) => {
				if (!(object instanceof Mesh)) return;
				const materials = Array.isArray(object.material) ? object.material : [object.material];
				if (object instanceof SkinnedMesh || object.geometry.morphAttributes.position?.length ||
					materials.some((material) => !(material instanceof MeshBasicMaterial || material instanceof MeshLambertMaterial) || material.map)) compatible = false;
			});
			if (!compatible) return source;
			const material = aircraft ? lambert : basic;
			const oldGeometry = new Set<BufferGeometry>();
			const oldMaterials = new Set<Material>();
			source.traverse((object) => {
				if (!(object instanceof Mesh)) return;
				const original = object.geometry;
				const geometry = original.index ? original.toNonIndexed() : original.clone();
				const count = geometry.getAttribute('position').count;
				const uv = new Float32Array(count * 2);
				const color = geometry.getAttribute('color');
				const colors = new Float32Array(count * 3);
				colors.fill(1);
				if (color) for (let i = 0; i < count; i++) {
					colors[i * 3] = color.getX(i); colors[i * 3 + 1] = color.getY(i); colors[i * 3 + 2] = color.getZ(i);
				}
				const materials = Array.isArray(object.material) ? object.material : [object.material];
				const groups = geometry.groups.length ? geometry.groups : [{ start: 0, count, materialIndex: 0 }];
				for (const group of groups) {
					const paint = materials[group.materialIndex ?? 0] as MeshBasicMaterial;
					const u = paletteU(paint.color);
					for (let i = group.start; i < group.start + group.count; i++) {
						uv[i * 2] = u;
						uv[i * 2 + 1] = 0.5;
					}
				}
				geometry.clearGroups();
				for (const name of Object.keys(geometry.attributes)) if (!['position', 'normal'].includes(name)) geometry.deleteAttribute(name);
				if (!geometry.hasAttribute('normal')) geometry.computeVertexNormals();
				geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
				geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
				oldGeometry.add(original);
				materials.forEach((entry) => oldMaterials.add(entry));
				object.geometry = geometry;
				object.material = material;
			});
			for (const geometry of oldGeometry) geometry.dispose();
			for (const previous of oldMaterials) previous.dispose();

			source.updateMatrixWorld(true);
			const output = new Group();
			output.copy(source, false);
			const buckets = new Map<Object3D, BufferGeometry[]>();
			const inverse = new Matrix4();
			function visit(node: Object3D, parent: Object3D, bucket: Object3D) {
				const group = new Group();
				group.copy(node, false);
				parent.add(group);
				const destination = articulated.has(node.name) ? group : bucket;
				if (node instanceof Mesh) {
					destination.updateWorldMatrix(true, false);
					inverse.copy(destination.matrixWorld).invert().multiply(node.matrixWorld);
					const geometry = node.geometry.clone().applyMatrix4(inverse);
					const collection = buckets.get(destination) ?? [];
					collection.push(geometry);
					buckets.set(destination, collection);
				}
				for (const child of node.children) visit(child, group, destination);
			}
			output.updateMatrixWorld(true);
			for (const child of source.children) visit(child, output, output);
			for (const [parent, geometries] of buckets) {
				const merged = mergeGeometries(geometries, false);
				if (!merged) throw Error('모델 메시 병합에 실패했습니다.');
				parent.add(new Mesh(merged, material));
				for (const geometry of geometries) geometry.dispose();
			}
			parts.set(output, source);
			return output;
		},
		dispose() {
			texture.dispose();
			basic.dispose();
			lambert.dispose();
		}
	};
}
