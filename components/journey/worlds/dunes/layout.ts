import * as THREE from "three";
import { seeded } from "../../random";
import { GROUND_Y } from "../../timeline";

/**
 * Where things stand in the dunes. The shaders that cast the long shadows
 * need the same numbers as the geometry, so both read them from here.
 */

/** Direction to the sun: low, ahead and to the right. */
export const SUN = new THREE.Vector3(0.5, 0.075, -1).normalize();

/** The way to the sun over the ground, as a unit vector (x, z). */
export const SUNWARD = new THREE.Vector2(SUN.x, SUN.z).normalize();

/** How far the sun's light climbs for each unit of ground it crosses. */
export const CLIMB = SUN.y / Math.hypot(SUN.x, SUN.z);

/** The way the wind blows over the ground, as a unit vector (x, z). */
export const WIND = new THREE.Vector2(0.97, 0.243).normalize();

/**
 * Obelisks in pairs either side of the way: two pairs close to the gate, and
 * more beyond it, growing with distance so the avenue seems to run on forever.
 * Each entry is [distance in front of the gate, half the gap, height].
 */
const AVENUE: [number, number, number][] = [
	[10, 5.6, 5.4],
	[3.2, 5.3, 7.2],
	[-12, 7.5, 10],
	[-34, 11, 14],
	[-60, 16, 19],
];

/** How much of a face's width the inscription takes up, either side of its middle. */
export const PANEL = 0.56;

export interface Pillar {
	x: number;
	z: number;
	/** Height at which the shaft stands on its plinth. */
	foot: number;
	/** Height at which the shaft ends and its capstone begins. */
	shoulder: number;
	apex: number;
	/** Half the width of the shaft at its foot and at its shoulder. */
	halfFoot: number;
	halfShoulder: number;
	/** Half the width of each tier of the plinth, upper then lower. */
	plinth: [number, number];
	/** Height of the top of the lower tier. */
	step: number;
	/** How far it has settled out of true: x and z gained per unit of height. */
	lean: [number, number];
	seed: number;
}

export function pillars(gateZ: number): Pillar[] {
	const random = seeded(7);
	const out: Pillar[] = [];
	for (const [ahead, gap, height] of AVENUE) {
		for (const side of [-1, 1]) {
			const halfFoot = 0.438 * (0.55 + height * 0.06);
			const halfShoulder = halfFoot * 0.62;
			// Everything about the plinth scales with the obelisk it carries.
			const scale = halfFoot / 0.4;
			const apex = GROUND_Y + height - 0.3;
			out.push({
				x: side * gap,
				z: gateZ + ahead,
				foot: GROUND_Y + 0.34 * scale,
				shoulder: apex - halfShoulder * 2.1,
				apex,
				halfFoot,
				halfShoulder,
				plinth: [halfFoot * 1.38, halfFoot * 1.8],
				step: GROUND_Y + 0.08 * scale,
				lean: [(random() - 0.5) * 0.05, (random() - 0.5) * 0.05],
				seed: random(),
			});
		}
	}
	return out;
}

/**
 * The gate: a ring of stone around the doorway. Radii are measured from the
 * middle of the opening, depths from the plane of the doorway (+ is toward
 * the way the camera comes).
 */
export function gate(opening: number) {
	return {
		opening,
		/** The course of small blocks that lines the opening and carries the inscription. */
		lining: { inner: opening - 0.07, outer: opening + 0.3, back: -0.4, front: 0.62, blocks: 29 },
		/** The big blocks around it. */
		arch: { inner: opening + 0.28, outer: opening + 0.82, back: -0.45, front: 0.5, blocks: 16 },
		/** The two stepped blocks the ring is bedded in: [x, half width, top, back, front]. */
		footings: [
			{ x: 3.05, half: 1.0, top: GROUND_Y + 0.95, back: -0.7, front: 0.95 },
			{ x: 3.3, half: 0.55, top: GROUND_Y + 1.5, back: -0.5, front: 0.75 },
		],
		/** Signs around the lining; two to a block. */
		runes: 58,
	};
}

export type Gate = ReturnType<typeof gate>;

/** How many things stand in the sun's way: the pillars, and the gate's two footings. */
export const OCCLUDER_COUNT = AVENUE.length * 2 + 2;

/**
 * The pillars and the gate's footings, packed for the shaders: three vec4s
 * apiece (see LIGHT in glsl.ts for what each holds). Where each stands is
 * given the way its shadow needs it: how far along the way to the sun, and
 * how far to the side of it.
 */
export function occluders(all: Pillar[], g: Gate, gateZ: number) {
	const along = (x: number, z: number) => x * SUNWARD.x + z * SUNWARD.y;
	const beside = (x: number, z: number) => x * SUNWARD.y - z * SUNWARD.x;

	const a: THREE.Vector4[] = [];
	const b: THREE.Vector4[] = [];
	const c: THREE.Vector4[] = [];
	for (const p of all) {
		a.push(new THREE.Vector4(along(p.x, p.z), beside(p.x, p.z), p.foot, p.shoulder));
		b.push(new THREE.Vector4(p.halfFoot, p.halfShoulder, p.apex, p.plinth[0]));
		c.push(new THREE.Vector4(beside(p.lean[0], p.lean[1]), p.foot, p.x, p.z));
	}
	const footing = g.footings[0];
	for (const side of [-1, 1]) {
		const half = footing.half * 0.95;
		const x = side * footing.x;
		const z = gateZ + (footing.back + footing.front) / 2;
		// A plain block: no taper, no capstone, no plinth.
		a.push(new THREE.Vector4(along(x, z), beside(x, z), GROUND_Y - 1, footing.top));
		b.push(new THREE.Vector4(half, half, footing.top, half));
		c.push(new THREE.Vector4(0, footing.top, x, z));
	}

	// Where any of their shadows can fall: no farther toward the sun than the
	// last of them, and in a band as wide as they stand apart across its way
	// (and a little over, for soft edges). x: the farthest along; y, z: the
	// band's two sides.
	const reach = new THREE.Vector4(-Infinity, Infinity, -Infinity, 0);
	for (const at of a) {
		reach.x = Math.max(reach.x, at.x + 8);
		reach.y = Math.min(reach.y, at.y - 8);
		reach.z = Math.max(reach.z, at.y + 8);
	}
	return { a, b, c, reach };
}
