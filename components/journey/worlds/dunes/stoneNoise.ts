import * as THREE from "three";
import { seeded } from "../../random";

/**
 * The noise the stone is made of, as a texture: at every point its value
 * (red) and the slope of that value along x, y and z (green, blue, alpha).
 *
 * The stone's grain, pits and cracks are seven or eight layers of this.
 * Working each out in the shader, corner by corner of its lattice, cost more
 * than everything else on the stone put together; from a texture each is one
 * look-up. It repeats every CELLS cells, which nothing here is big enough
 * and plain enough to show.
 */

/** Cells of the lattice before the noise repeats. */
export const CELLS = 16;
/** Texels to a cell: enough for the filter's straight lines to pass for its curve. */
const STEPS = 4;
const SIZE = CELLS * STEPS;

/** A slope is kept in a byte, which holds this much either side of level. */
export const SLOPE_RANGE = 2;

/** GLSL that reads it, in the same form as the function it stands in for. */
export const STONE_NOISE = /* glsl */ `
  uniform sampler3D uStoneNoise;

  // Value noise (x) with its gradient (yzw), after Inigo Quilez.
  vec4 gnoise(vec3 x) {
    vec4 t = texture(uStoneNoise, x * ${(1 / CELLS).toFixed(4)});
    return vec4(t.x, (t.yzw - 0.5) * ${(2 * SLOPE_RANGE).toFixed(1)});
  }
`;

export function stoneNoise(): THREE.Data3DTexture {
	const random = seeded(101);
	const lattice = new Float32Array(CELLS ** 3);
	for (let i = 0; i < lattice.length; i++) lattice[i] = random();
	const at = (x: number, y: number, z: number) =>
		lattice[(x % CELLS) + CELLS * ((y % CELLS) + CELLS * (z % CELLS))];

	// Along one axis: which cell a texel is in, how far across it (eased),
	// and how fast that easing is going.
	const cell = new Int32Array(SIZE);
	const ease = new Float32Array(SIZE);
	const rate = new Float32Array(SIZE);
	for (let i = 0; i < SIZE; i++) {
		const f = (i % STEPS) / STEPS;
		cell[i] = Math.floor(i / STEPS);
		ease[i] = f * f * (3 - 2 * f);
		rate[i] = 6 * f * (1 - f);
	}

	const byte = (v: number) => Math.round(Math.min(Math.max(v, 0), 1) * 255);
	const slope = (v: number) => byte(v / (2 * SLOPE_RANGE) + 0.5);

	const data = new Uint8Array(SIZE ** 3 * 4);
	let o = 0;
	for (let k = 0; k < SIZE; k++) {
		for (let j = 0; j < SIZE; j++) {
			for (let i = 0; i < SIZE; i++) {
				const x = cell[i];
				const y = cell[j];
				const z = cell[k];
				const a = at(x, y, z);
				const b = at(x + 1, y, z);
				const c = at(x, y + 1, z);
				const d = at(x + 1, y + 1, z);
				const e = at(x, y, z + 1);
				const g = at(x + 1, y, z + 1);
				const h = at(x, y + 1, z + 1);
				const l = at(x + 1, y + 1, z + 1);

				const k1 = b - a;
				const k2 = c - a;
				const k3 = e - a;
				const k4 = a - b - c + d;
				const k5 = a - c - e + h;
				const k6 = a - b - e + g;
				const k7 = -a + b + c - d + e - g - h + l;
				const u = ease[i];
				const v = ease[j];
				const w = ease[k];

				data[o++] = byte(a + k1 * u + k2 * v + k3 * w + k4 * u * v + k5 * v * w + k6 * w * u + k7 * u * v * w);
				data[o++] = slope(rate[i] * (k1 + k4 * v + k6 * w + k7 * v * w));
				data[o++] = slope(rate[j] * (k2 + k5 * w + k4 * u + k7 * w * u));
				data[o++] = slope(rate[k] * (k3 + k6 * u + k5 * v + k7 * u * v));
			}
		}
	}

	const texture = new THREE.Data3DTexture(data, SIZE, SIZE, SIZE);
	texture.format = THREE.RGBAFormat;
	texture.type = THREE.UnsignedByteType;
	texture.minFilter = THREE.LinearFilter;
	texture.magFilter = THREE.LinearFilter;
	texture.wrapS = THREE.RepeatWrapping;
	texture.wrapT = THREE.RepeatWrapping;
	texture.wrapR = THREE.RepeatWrapping;
	texture.needsUpdate = true;
	return texture;
}
