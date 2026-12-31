"use client";

import React, { useLayoutEffect, useMemo } from "react";
import * as THREE from "three";
import Shader from "../../Shader";
import { NOISE } from "../../glsl";
import { GROUND_Y } from "../../timeline";
import { DUSK, LIGHT, MASONRY_VARYINGS, MASONRY_VERTEX, PANEL_GLSL, RUNES, STONE } from "./glsl";
import { PANEL, type Pillar } from "./layout";
import { AROUND, Masonry, around, block, noise, rough, weathering, type Around, type Shape } from "./masonry";

/**
 * The obelisks: each a tapering shaft with a pointed capstone, standing on a
 * plinth of two tiers that the sand has half buried. An inscription runs
 * down the middle of every face, where the weather has left it.
 */

const PLINTH = 0;
const SHAFT = 1;
const CAP = 2;

const fragmentShader = /* glsl */ `
  ${MASONRY_VARYINGS}

  ${NOISE}
  ${DUSK}
  ${LIGHT}
  ${STONE}
  ${RUNES}

  #define PANEL ${PANEL_GLSL}
  #define SAND SRGB(0.80, 0.58, 0.42)

  void main() {
    vec3 n = normalize(vNormal);
    float dist = length(cameraPosition - vWorld);
    float px = dist / uPixelScale;
    vec3 dpdx = dFdx(vWorld);
    vec3 dpdy = dFdy(vWorld);

    float kind = vStone.z;
    float seed = vStone.y;
    bool shaft = kind > 0.5 && kind < 1.5;

    // Which face of the shaft this is and where on it: "column" runs -1..1
    // across the inscription, "row" counts its signs upward. The signs
    // shrink with the taper, so each stays square.
    bool sideways = abs(vLocal.x) > abs(vLocal.z);
    float offset = sideways ? vLocal.z : vLocal.x;
    float face = sideways ? (vLocal.x > 0.0 ? 0.0 : 1.0) : (vLocal.z > 0.0 ? 2.0 : 3.0);
    float width = max(vShape.x - vShape.y * vLocal.y, 0.02);
    float column = offset / (width * PANEL);
    float row = log(vShape.x / width) / (vShape.y * 2.0 * PANEL);
    vec4 change = vec4(dFdx(column), dFdy(column), dFdx(row), dFdy(row));

    float pits;
    vec4 grain = weather(vLocal + seed * 61.0, px, pits);
    float tone = grain.x;
    vec3 slope = grain.yzw;
    // Hollows hold the shade, and a crack holds more.
    float cavity = 0.72 + 0.56 * pits;
    vec4 split = crack(vLocal + seed * 61.0, px);
    slope += split.yzw * 0.005;
    cavity *= 1.0 - 0.7 * split.x;

    if (shaft) {
      vec3 columnWay = across(n, dpdx, dpdy, change.x, change.y);
      vec3 rowWay = across(n, dpdx, dpdy, change.z, change.w);

      // A panel sunk into the face...
      float top = vShape.z - 0.45;
      vec2 inX = ramp(1.0, 0.84, abs(column));
      vec2 inLow = ramp(0.45, 0.65, row);
      vec2 inHigh = ramp(top, top - 0.2, row);
      float sunk = inX.x * inLow.x * inHigh.x;
      slope += columnWay * (-0.012 * inX.y * sign(column) * inLow.x * inHigh.x)
             + rowWay * (-0.012 * inX.x * (inLow.y * inHigh.x + inLow.x * inHigh.y));
      cavity *= 1.0 - 0.12 * sunk;

      // ...and the signs cut into it. Wind and sand have rubbed them out in
      // places, and most of all near the ground.
      if (sunk > 0.98 && px < 0.045) {
        float kept = smoothstep(0.30, 0.55, gnoise(vLocal * 0.9 + seed * 17.0 + 3.0).x)
          * smoothstep(0.2, 1.4, row) * smoothstep(0.045, 0.02, px);
        vec2 g = vec2(column, fract(row) * 2.0 - 1.0);
        vec3 r = rune(g, floor(row) + face * 41.0 + floor(seed * 977.0));
        vec2 cut = ramp(0.13, 0.0, r.x);
        slope += (columnWay * r.y + rowWay * (2.0 * r.z)) * (-0.016 * cut.y * kept);
        cavity *= 1.0 - 0.5 * cut.x * kept;
      }

      // The joint where the shaft stands on its plinth stays dark.
      cavity *= 0.55 + 0.45 * smoothstep(0.0, 0.45, vLocal.y);
    }

    vec3 bare = n;
    n = relief(n, slope);

    vec3 albedo = mix(SRGB(0.38, 0.28, 0.25), SRGB(0.68, 0.56, 0.48), 0.2 + 0.6 * tone);
    // Beds in the stone, and the streaks that years of weather have run down it.
    albedo *= 0.93 + 0.14 * vnoise(vec2(vLocal.y * 5.0 + seed * 31.0, 0.5));
    albedo *= 0.88 + 0.24 * vnoise(vec2(offset * 13.0 + face * 7.0, vLocal.y * 0.45 + seed * 9.0));
    albedo *= 1.0 - 0.45 * split.x;
    // The capstone is a darker, denser stone.
    if (kind > 1.5) albedo *= 0.78;
    // Arrises show paler where they have been knocked.
    albedo *= 1.0 + 0.28 * (1.0 - smoothstep(0.0, 0.07, vStone.x));
    // Sand has scoured the foot pale, and lies wherever it can settle.
    float above = vWorld.y - (${GROUND_Y.toFixed(2)});
    albedo = mix(albedo, SAND, 0.5 * (1.0 - smoothstep(0.0, 1.4, above + (tone - 0.5) * 1.6)));
    albedo = mix(albedo, SAND, 0.9 * smoothstep(0.55, 0.85, n.y) * (1.0 - smoothstep(1.0, 2.5, above)));

    vec2 seen = exposure(vWorld, int(floor(vStone.w + 0.5)), dot(bare, uSun) > SUNLESS);
    vec3 col = stoneLight(albedo, n, bare, vWorld, seen, cavity);
    col += albedo * spill(vWorld, n);

    gl_FragColor = vec4(distant(col, vWorld), 1.0);
  }
`;

function obelisk(masonry: Masonry, pillar: Pillar, caster: number) {
	const { halfFoot, halfShoulder, seed } = pillar;
	const height = pillar.shoulder - pillar.foot;
	const taper = (halfFoot - halfShoulder) / height;
	// Signs that fit on a face, each as tall as the panel is wide there.
	const rows = Math.log(halfFoot / halfShoulder) / (taper * 2 * PANEL);
	const shape: Shape = [halfFoot, taper, rows, 0];
	const bevel = 0.018 + halfFoot * 0.035;
	const scale = halfFoot / 0.4;
	const s = seed * 91.7;

	const spot: Around = { x: 0, z: 0, outX: 0, outZ: 0, corner: 0, edge: 0, arris: 0 };
	const world = new THREE.Vector3();
	const local = new THREE.Vector3();

	/** One course of stone: a ring of vertices at height y above the foot. */
	const course = (y: number, half: number, round: number, kind: number, wear: number): number[] => {
		const ring: number[] = [];
		for (let m = 0; m < AROUND; m++) {
			around(m, half, round, spot);
			local.set(spot.x, y, spot.z);
			// Weathered all over; the arrises knocked back, with a chip out of
			// them here and there.
			const face =
				(rough(spot.x * 0.9 + s, y * 0.9, spot.z * 0.9 - s) - 0.5) * 0.01 +
				(noise(spot.x * 3.7 - s, y * 3.7, spot.z * 3.7 + s) - 0.5) * 0.006;
			const chip = Math.max(0, noise(y * 2.6 + spot.arris * 17.3 + s, s * 0.31, 0.5) - 0.58) * 0.3;
			const worn = (face + spot.corner * (0.005 + chip)) * wear;
			world.set(
				pillar.x + spot.x - spot.outX * worn + pillar.lean[0] * y,
				pillar.foot + y,
				pillar.z + spot.z - spot.outZ * worn + pillar.lean[1] * y,
			);
			ring.push(masonry.vertex(world, local, [spot.edge, seed, kind, caster], shape));
		}
		return ring;
	};

	const join = (lower: number[], upper: number[]) => {
		for (let m = 0; m < AROUND; m++) {
			const next = (m + 1) % AROUND;
			masonry.quad(lower[m], lower[next], upper[next], upper[m]);
		}
	};

	// The shaft, from a little inside the plinth up to the shoulder.
	const courses = THREE.MathUtils.clamp(Math.ceil(height / 0.15), 36, 56);
	const sunk = -0.12 * scale;
	let below = course(sunk, halfFoot - taper * sunk, bevel, SHAFT, 1);
	for (let j = 1; j <= courses; j++) {
		const y = sunk + ((height - sunk) * j) / courses;
		const ring = course(y, halfFoot - taper * y, bevel, SHAFT, 1);
		join(below, ring);
		below = ring;
	}

	// The capstone: its own vertices, so the shoulder stays a crease, closing
	// to a point that the weather has blunted.
	const rise = pillar.apex - pillar.shoulder;
	const steps = 8;
	below = course(height, halfShoulder, bevel, CAP, 1);
	for (let j = 1; j <= steps; j++) {
		const left = 1 - (0.94 * j) / steps;
		const half = halfShoulder * left;
		const ring = course(height + rise * (1 - left), half, Math.min(bevel, half * 0.45), CAP, Math.sqrt(left));
		join(below, ring);
		below = ring;
	}
	local.set(0, height + rise * 0.955, 0);
	world.set(pillar.x + pillar.lean[0] * local.y, pillar.foot + local.y, pillar.z + pillar.lean[1] * local.y);
	const tip = masonry.vertex(world, local, [0, seed, CAP, caster], shape);
	for (let m = 0; m < AROUND; m++) masonry.triangle(below[m], below[(m + 1) % AROUND], tip);

	// The plinth: two tiers, the lower mostly under the sand.
	const tiers = [
		{ half: pillar.plinth[0], top: pillar.foot, bottom: pillar.step - 0.3 },
		{ half: pillar.plinth[1], top: pillar.step, bottom: GROUND_Y - 1 },
	];
	tiers.forEach((tier, i) => {
		const middle = (tier.top + tier.bottom) / 2 - pillar.foot;
		block(masonry, {
			half: [tier.half, (tier.top - tier.bottom) / 2, tier.half],
			bevel: 0.03 + tier.half * 0.02,
			grain: 0.17 * scale,
			seed: (seed + 0.37 * (i + 1)) % 1,
			kind: PLINTH,
			caster,
			shape,
			place: (p, toWorld, toLocal) => {
				const y = p.y + middle;
				toLocal.set(p.x, y, p.z);
				toWorld.set(pillar.x + p.x + pillar.lean[0] * y, pillar.foot + y, pillar.z + p.z + pillar.lean[1] * y);
			},
			wear: weathering(seed + i + 1, 1.3),
		});
	});
}

export default function Obelisks({
	pillars,
	uniforms,
}: {
	pillars: Pillar[];
	uniforms: Record<string, THREE.IUniform>;
}) {
	const geometry = useMemo(() => {
		const masonry = new Masonry();
		// A pillar's place in the list is also its number as a shadow-caster.
		pillars.forEach((pillar, i) => obelisk(masonry, pillar, i));
		return masonry.geometry();
	}, [pillars]);
	useLayoutEffect(() => () => geometry.dispose(), [geometry]);

	return (
		<mesh geometry={geometry} frustumCulled={false}>
			<Shader vertexShader={MASONRY_VERTEX} fragmentShader={fragmentShader} uniforms={uniforms} />
		</mesh>
	);
}
