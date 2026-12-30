import * as THREE from "three";

/**
 * Uniforms every world shares. Director writes them once per frame (or once
 * per render pass, where noted) and each material holds the same objects, so
 * the worlds themselves need no per-frame code.
 */
export const shared = {
	/** Seconds since the scene started. */
	uTime: { value: 0 },
	/** Journey position, in chapters. */
	uU: { value: 0 },
	/** Per pass: size in pixels of the buffer being drawn into. */
	uResolution: { value: new THREE.Vector2(1, 1) },
	/** Per pass: pixels covered by one world unit at a distance of one unit. */
	uPixelScale: { value: 1 },
	/** Per pass: the world on the far side of the doorway, already rendered. */
	uNext: { value: null as THREE.Texture | null },
	/** Per pass: 1 when `uNext` holds a usable image, 0 to fall back to a tint. */
	uNextReady: { value: 0 },
};
