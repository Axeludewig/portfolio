import * as THREE from "three";

/**
 * Stone, built vertex by vertex: dressed blocks and tapering shafts with
 * their edges worn back and chipped. All of it runs once, when the world
 * mounts; the fine grain of the stone is left to the shaders.
 *
 * Every vertex carries, besides its position:
 *   aLocal  where it is in the space its surface is textured in, before wear
 *   aStone  distance to the block's nearest edge, a seed, the kind of stone,
 *           and which shadow-caster it belongs to (-1 for none)
 *   aShape  whatever else the piece's shader needs to know about its shape
 */

function hash(x: number, y: number, z: number): number {
	let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(z, 0x9e3779b1);
	h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
	h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Smooth noise, 0..1. */
export function noise(x: number, y: number, z: number): number {
	const ix = Math.floor(x);
	const iy = Math.floor(y);
	const iz = Math.floor(z);
	const fx = x - ix;
	const fy = y - iy;
	const fz = z - iz;
	const wx = fx * fx * (3 - 2 * fx);
	const wy = fy * fy * (3 - 2 * fy);
	const wz = fz * fz * (3 - 2 * fz);
	return lerp(
		lerp(
			lerp(hash(ix, iy, iz), hash(ix + 1, iy, iz), wx),
			lerp(hash(ix, iy + 1, iz), hash(ix + 1, iy + 1, iz), wx),
			wy,
		),
		lerp(
			lerp(hash(ix, iy, iz + 1), hash(ix + 1, iy, iz + 1), wx),
			lerp(hash(ix, iy + 1, iz + 1), hash(ix + 1, iy + 1, iz + 1), wx),
			wy,
		),
		wz,
	);
}

/** Two octaves of it, 0..1. */
export function rough(x: number, y: number, z: number): number {
	return noise(x, y, z) * 0.67 + noise(x * 2.3 + 11.7, y * 2.3 + 5.1, z * 2.3 + 8.3) * 0.33;
}

export type Stone = [edge: number, seed: number, kind: number, caster: number];
export type Shape = [number, number, number, number];
const NO_SHAPE: Shape = [0, 0, 0, 0];

export class Masonry {
	private readonly position: number[] = [];
	private readonly local: number[] = [];
	private readonly stone: number[] = [];
	private readonly shape: number[] = [];
	private readonly index: number[] = [];

	/** Adds a vertex and returns its index. */
	vertex(position: THREE.Vector3, local: THREE.Vector3, stone: Stone, shape: Shape = NO_SHAPE): number {
		this.position.push(position.x, position.y, position.z);
		this.local.push(local.x, local.y, local.z);
		this.stone.push(...stone);
		this.shape.push(...shape);
		return this.position.length / 3 - 1;
	}

	triangle(a: number, b: number, c: number) {
		this.index.push(a, b, c);
	}

	/** Two triangles; the corners run anticlockwise seen from outside. */
	quad(a: number, b: number, c: number, d: number, mirrored = false) {
		if (mirrored) this.index.push(a, c, b, a, d, c);
		else this.index.push(a, b, c, a, c, d);
	}

	geometry(): THREE.BufferGeometry {
		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.position, 3));
		geometry.setAttribute("aLocal", new THREE.Float32BufferAttribute(this.local, 3));
		geometry.setAttribute("aStone", new THREE.Float32BufferAttribute(this.stone, 4));
		geometry.setAttribute("aShape", new THREE.Float32BufferAttribute(this.shape, 4));
		geometry.setIndex(this.index);
		// Vertices are shared wherever the stone is one piece, so this rounds
		// its worn edges and leaves a crease where two pieces meet.
		geometry.computeVertexNormals();
		return geometry;
	}
}

/* ------------------------------------------------------------------------ */

export interface Block {
	/** Half its size along its own x, y and z. */
	half: [number, number, number];
	/** Radius its edges are worn back to. */
	bevel: number;
	/** Distance between vertices across its faces. */
	grain: number;
	seed: number;
	kind: number;
	caster?: number;
	shape?: Shape;
	/**
	 * Takes a point of the block, in the block's own space, to the world and
	 * to the space its surface is textured in.
	 */
	place: (point: THREE.Vector3, world: THREE.Vector3, local: THREE.Vector3) => void;
	/** How deep the surface has worn away at a point, given its own way out. */
	wear?: (local: THREE.Vector3, edge: number, out: THREE.Vector3) => number;
	/** True when `place` mirrors the block. */
	mirrored?: boolean;
}

/** Where the vertices fall along one axis: close together across the bevel. */
function stations(half: number, bevel: number, grain: number): number[] {
	const flat = half - bevel;
	const steps = Math.max(1, Math.round((2 * flat) / grain));
	const out = [-half, -half + bevel / 2];
	for (let i = 0; i <= steps; i++) out.push(-flat + (2 * flat * i) / steps);
	out.push(half - bevel / 2, half);
	return out;
}

const point = new THREE.Vector3();
const core = new THREE.Vector3();
const out = new THREE.Vector3();
const world = new THREE.Vector3();
const local = new THREE.Vector3();
const unused = new THREE.Vector3();

/** A dressed block: a box with rounded edges, worn and chipped. */
export function block(masonry: Masonry, spec: Block) {
	const { half, bevel } = spec;
	const axes = [0, 1, 2].map((i) => stations(half[i], bevel, spec.grain));
	const [nx, ny, nz] = axes.map((axis) => axis.length);
	const made = new Map<number, number>();

	const at = (i: number, j: number, k: number): number => {
		const key = i + nx * (j + ny * k);
		const found = made.get(key);
		if (found !== undefined) return found;

		point.set(axes[0][i], axes[1][j], axes[2][k]);
		// Rounded box: pull the point in to the box's core, then push it back
		// out by the bevel along whichever way it came.
		core.set(
			THREE.MathUtils.clamp(point.x, bevel - half[0], half[0] - bevel),
			THREE.MathUtils.clamp(point.y, bevel - half[1], half[1] - bevel),
			THREE.MathUtils.clamp(point.z, bevel - half[2], half[2] - bevel),
		);
		out.subVectors(point, core).normalize();
		// Distance over the surface to the nearest edge: the second smallest
		// of the distances to the three pairs of faces.
		const margins = [
			half[0] - Math.abs(point.x),
			half[1] - Math.abs(point.y),
			half[2] - Math.abs(point.z),
		].sort((p, q) => p - q);
		const edge = margins[1];

		// Textured as the block was cut, placed as it has worn.
		point.copy(core).addScaledVector(out, bevel);
		spec.place(point, world, local);
		if (spec.wear) {
			point.addScaledVector(out, -spec.wear(local, edge, out));
			spec.place(point, world, unused);
		}
		const stone: Stone = [edge, spec.seed, spec.kind, spec.caster ?? -1];
		const index = masonry.vertex(world, local, stone, spec.shape);
		made.set(key, index);
		return index;
	};

	const flip = spec.mirrored ?? false;
	for (let j = 0; j < ny - 1; j++) {
		for (let k = 0; k < nz - 1; k++) {
			masonry.quad(at(nx - 1, j, k), at(nx - 1, j + 1, k), at(nx - 1, j + 1, k + 1), at(nx - 1, j, k + 1), flip);
			masonry.quad(at(0, j, k), at(0, j, k + 1), at(0, j + 1, k + 1), at(0, j + 1, k), flip);
		}
	}
	for (let k = 0; k < nz - 1; k++) {
		for (let i = 0; i < nx - 1; i++) {
			masonry.quad(at(i, ny - 1, k), at(i, ny - 1, k + 1), at(i + 1, ny - 1, k + 1), at(i + 1, ny - 1, k), flip);
			masonry.quad(at(i, 0, k), at(i + 1, 0, k), at(i + 1, 0, k + 1), at(i, 0, k + 1), flip);
		}
	}
	for (let i = 0; i < nx - 1; i++) {
		for (let j = 0; j < ny - 1; j++) {
			masonry.quad(at(i, j, nz - 1), at(i + 1, j, nz - 1), at(i + 1, j + 1, nz - 1), at(i, j + 1, nz - 1), flip);
			masonry.quad(at(i, j, 0), at(i, j + 1, 0), at(i + 1, j + 1, 0), at(i + 1, j, 0), flip);
		}
	}
}

/** Wear for a block: its faces weathered, its edges knocked back, chips out of them here and there. */
export function weathering(seed: number, strength = 1) {
	const s = seed * 91.7;
	return (p: THREE.Vector3, edge: number): number => {
		const face = (rough(p.x * 1.1 + s, p.y * 1.1 - s, p.z * 1.1 + s * 0.37) - 0.5) * 0.014;
		const nearEdge = 1 - THREE.MathUtils.smoothstep(edge, 0, 0.1);
		const chip = Math.max(0, noise(p.x * 3.3 + s, p.y * 3.3 + 7.1, p.z * 3.3 - s) - 0.56) * 0.26;
		return (face + nearEdge * (0.004 + chip)) * strength;
	};
}

/* ------------------------------------------------------------------------ */

/** Points along one side of a rounded square, as fractions of its flat part. */
const SIDE = [-1, -0.93, -0.6, -0.2, 0.2, 0.6, 0.93, 1];
/** How near a corner each of them counts as. */
const SIDE_CORNER = [1, 0.6, 0.08, 0, 0, 0.08, 0.6, 1];
/** Points around each corner between two sides, in degrees. */
const ARC = [30, 60];

/** Vertices around one course of a square shaft. */
export const AROUND = 4 * (SIDE.length + ARC.length);

export interface Around {
	x: number;
	z: number;
	/** The way out from the shaft here. */
	outX: number;
	outZ: number;
	/** 0 in the middle of a face, 1 on an arris. */
	corner: number;
	/** Distance over the surface to the nearest arris. */
	edge: number;
	/** Which of the four arrises is nearest. */
	arris: number;
}

/**
 * The m-th point around a square with rounded corners. Sides run +x, -z, -x,
 * +z, which is anticlockwise seen from outside with y up.
 */
export function around(m: number, half: number, bevel: number, into: Around): Around {
	const per = SIDE.length + ARC.length;
	const side = Math.floor(m / per) % 4;
	const k = m % per;
	// The way out of this side, and the way along it.
	const ox = [1, 0, -1, 0][side];
	const oz = [0, -1, 0, 1][side];
	const ax = [0, -1, 0, 1][side];
	const az = [-1, 0, 1, 0][side];
	const flat = half - bevel;

	if (k < SIDE.length) {
		const t = SIDE[k] * flat;
		into.x = ox * half + ax * t;
		into.z = oz * half + az * t;
		into.outX = ox;
		into.outZ = oz;
		into.corner = SIDE_CORNER[k];
		into.edge = (1 - Math.abs(SIDE[k])) * flat;
		into.arris = SIDE[k] < 0 ? (side + 3) % 4 : side;
	} else {
		const angle = THREE.MathUtils.degToRad(ARC[k - SIDE.length]);
		const c = Math.cos(angle);
		const s = Math.sin(angle);
		into.outX = ox * c + ax * s;
		into.outZ = oz * c + az * s;
		into.x = (ox + ax) * flat + into.outX * bevel;
		into.z = (oz + az) * flat + into.outZ * bevel;
		into.corner = 1;
		into.edge = 0;
		into.arris = side;
	}
	return into;
}
