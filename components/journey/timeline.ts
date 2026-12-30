/**
 * The journey's timeline, shared by the DOM overlay and the WebGL scene.
 *
 * Scroll maps to `u`, a position measured in chapters: 0 is the middle of the
 * first world, 1 the middle of the second, and so on. Doorways sit exactly
 * halfway between two chapters.
 */

export const CHAPTERS = [
	{ id: "threshold", name: "Threshold", tone: "light" },
	{ id: "about", name: "Dunes", tone: "light" },
	{ id: "stack", name: "Deep water", tone: "light" },
	{ id: "approach", name: "White hall", tone: "dark" },
	{ id: "contact", name: "Orbit", tone: "light" },
] as const;

export const WORLD_COUNT = CHAPTERS.length;

/** Distance between the middles of two neighbouring worlds, in world units. */
export const WORLD_LENGTH = 40;

/** Viewport heights of scroll it takes to travel from one chapter to the next. */
export const SCROLL_PER_CHAPTER = 170;

/** How much the camera lingers mid-world and rushes at doorways (0 = constant speed). */
const EASE = 0.8;

/**
 * Distance travelled at `u`, in world lengths. The camera drifts through the
 * middle of each world, where the copy is read, and accelerates through the
 * doorways. Whole and half values of `u` map to themselves.
 */
export function travel(u: number): number {
	return u - (EASE * Math.sin(2 * Math.PI * u)) / (2 * Math.PI);
}

/** Z of the middle of world `k`. The camera travels toward -Z. */
export const centerZ = (k: number) => -WORLD_LENGTH * k;

/** Z of the doorway that leads out of world `k` and into world `k + 1`. */
export const doorwayZ = (k: number) => -WORLD_LENGTH * (k + 0.5);

/**
 * The opening of each doorway, as an axis-aligned box on its plane. Used to
 * work out which part of the screen the next world has to be drawn into.
 */
export const DOORWAYS = [
	{ y: 0.8, halfWidth: 1.3, halfHeight: 2.5 }, // door of light
	{ y: 0.5, halfWidth: 2.3, halfHeight: 2.3 }, // stone ring
	{ y: 0.0, halfWidth: 2.05, halfHeight: 2.05 }, // ring of light
	{ y: 0.6, halfWidth: 2.2, halfHeight: 2.2 }, // black disc
] as const;

/** Height of the ground the camera glides over, relative to the camera path. */
export const GROUND_Y = -1.7;

/**
 * Frame-rate state. Written by the overlay's animation loop, read by the
 * scene's. Deliberately not React state: it changes every frame.
 */
export const journey = {
	/** Smoothed position, in chapters. */
	u: 0,
	/** Position the smoothing is chasing, straight from the scrollbar. */
	target: 0,
	/** Chapters per second, signed. */
	velocity: 0,
	/** Pointer position, -1..1 on both axes, +Y up. */
	pointerX: 0,
	pointerY: 0,
	reducedMotion: false,
};

export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export function smoothstep(edge0: number, edge1: number, x: number): number {
	const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
	return t * t * (3 - 2 * t);
}

/**
 * Index of the world that fills the screen at `u`. The next world's doorway
 * covers the whole view a little before the camera reaches it, so the overlay
 * (ink colour, labels) changes over then and not at the doorway itself.
 */
export function worldInView(u: number): number {
	return clamp(Math.floor(u + 0.53), 0, WORLD_COUNT - 1);
}

/** Index of the world the camera is physically inside at `u`. */
export function worldAt(u: number): number {
	// Switch a hair before the doorway's plane so the near clip never slices it.
	return clamp(Math.floor(travel(u) + 0.5 + 0.3 / WORLD_LENGTH), 0, WORLD_COUNT - 1);
}
