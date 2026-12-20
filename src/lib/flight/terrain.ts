import { Color, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, PlaneGeometry, Vector3 } from 'three';

import { bakedLight } from './lighting';

export const chunkSize = 384;
type Island = { x: number; z: number; radius: number; seed: number };
type Chunk = { mesh: Mesh; island: Island };

export function createTerrain(seed: number) {
	const group = new Group();
	const material = new MeshBasicMaterial({ vertexColors: true });
	const chunks = new Map<string, Chunk>();
	const color = new Color();
	let retainedCells = '';

	function islandAt(column: number, row: number): Island {
		let state = Math.imul(column, 0x6c8e9cf5) ^ Math.imul(row, 0x4f1bbcdc) ^ seed;
		function sample() {
			state |= 0;
			state = (state + 0x6d2b79f5) | 0;
			let value = Math.imul(state ^ (state >>> 15), 1 | state);
			value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
			return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
		}
		return {
			x: (column + 0.5) * chunkSize + (sample() - 0.5) * 95,
			z: (row + 0.5) * chunkSize + (sample() - 0.5) * 95,
			radius: 74 + sample() * 43,
			seed: sample() * Math.PI * 2
		};
	}

	function heightOnIsland(x: number, z: number, island: Island) {
		const profile = Math.max(0, 1 - Math.hypot(x - island.x, z - island.z) / island.radius);
		return -3 + profile * (32 + 9 * Math.sin(x * 0.047 + z * 0.031 + island.seed));
	}

	function addChunk(column: number, row: number, key: string) {
		const island = islandAt(column, row);
		const size = island.radius * 2;
		const subdivisions = Math.ceil(size / 10);
		let geometry = new PlaneGeometry(size, size, subdivisions, subdivisions);
		geometry.rotateX(-Math.PI / 2);
		const positions = geometry.getAttribute('position');
		const colors = new Float32Array(positions.count * 3);
		for (let index = 0; index < positions.count; index++) {
			const x = positions.getX(index) + island.x;
			const z = positions.getZ(index) + island.z;
			const height = heightOnIsland(x, z, island);
			positions.setY(index, height);
			color.setHex(height < 1 ? 0xb9a779 : height < 8 ? 0x8a976c : 0x577458);
			color.multiplyScalar(0.95 + 0.05 * Math.sin(x * 0.61 + z * 0.39 + island.seed));
			color.toArray(colors, index * 3);
		}
		geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
		const indexed = geometry;
		geometry = geometry.toNonIndexed() as PlaneGeometry;
		indexed.dispose();
		geometry.computeVertexNormals();
		const bakedColors = geometry.getAttribute('color');
		const normals = geometry.getAttribute('normal');
		const normal = new Vector3();
		for (let index = 0; index < bakedColors.count; index++) {
			normal.fromBufferAttribute(normals, index);
			color.fromBufferAttribute(bakedColors, index).multiply(bakedLight(normal));
			bakedColors.setXYZ(index, color.r, color.g, color.b);
		}
		const mesh = new Mesh(geometry, material);
		mesh.position.set(island.x, 0, island.z);
		group.add(mesh);
		chunks.set(key, { mesh, island });
	}

	function removeChunk(key: string, chunk: Chunk) {
		chunk.mesh.removeFromParent();
		chunk.mesh.geometry.dispose();
		chunks.delete(key);
	}

	return {
		group,
		heightAt(x: number, z: number) {
			const column = Math.floor(x / chunkSize);
			const row = Math.floor(z / chunkSize);
			const island = chunks.get(`${column},${row}`)?.island ?? islandAt(column, row);
			return heightOnIsland(x, z, island);
		},
		nearestIsland(x: number, z: number, accept: (island: Island) => boolean) {
			const column = Math.floor(x / chunkSize);
			const row = Math.floor(z / chunkSize);
			let best: Island | undefined;
			let distance = Infinity;
			for (let dz = -2; dz <= 2; dz++) {
				for (let dx = -2; dx <= 2; dx++) {
					const island = islandAt(column + dx, row + dz);
					if (!accept(island)) continue;
					const candidate = Math.hypot(x - island.x, z - island.z);
					if (candidate >= distance) continue;
					distance = candidate;
					best = island;
				}
			}
			return best;
		},
		openWaterNear(x: number, z: number) {
			// Islands fit inside their chunks, so grid lines provide open water for ship patrols.
			const gridX = Math.round(x / chunkSize) * chunkSize;
			const gridZ = Math.round(z / chunkSize) * chunkSize;
			return Math.abs(gridX - x) < Math.abs(gridZ - z) ? { x: gridX, z } : { x, z: gridZ };
		},
		sync(viewers: Iterable<Vector3>, enemies: Iterable<Vector3>) {
			const views = [...viewers];
			const units = [...enemies];
			const cell = (position: Vector3) => Math.floor(position.x / chunkSize) + ',' + Math.floor(position.z / chunkSize);
			const cells = [...new Set(views.map(cell))].sort().join('|') + ';' + [...new Set(units.map(cell))].sort().join('|');
			if (cells === retainedCells) return;
			retainedCells = cells;
			const required = new Set<string>();
			function retain(position: Vector3, radius: number) {
				const column = Math.floor(position.x / chunkSize);
				const row = Math.floor(position.z / chunkSize);
				for (let dz = -radius; dz <= radius; dz++) {
					for (let dx = -radius; dx <= radius; dx++) {
						const key = `${column + dx},${row + dz}`;
						required.add(key);
						if (!chunks.has(key)) addChunk(column + dx, row + dz, key);
					}
				}
			}
			for (const position of views) retain(position, 2);
			for (const position of units) retain(position, 0);
			for (const [key, chunk] of chunks) if (!required.has(key)) removeChunk(key, chunk);
		},
		islands() {
			return [...chunks.values()].map(({ island }) => island);
		},
		dispose() {
			for (const [key, chunk] of chunks) removeChunk(key, chunk);
			material.dispose();
		}
	};
}
