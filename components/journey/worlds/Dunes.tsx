"use client";

import React, { useLayoutEffect, useMemo } from "react";
import * as THREE from "three";
import Dust from "../Dust";
import Sky from "../Sky";
import { NOISE } from "../glsl";
import { DOORWAYS, doorwayZ } from "../timeline";
import { shared } from "../uniforms";
import Eagles from "./dunes/Eagles";
import Gate from "./dunes/Gate";
import Obelisks from "./dunes/Obelisks";
import Sand, { type Drift } from "./dunes/Sand";
import { DUSK } from "./dunes/glsl";
import { SUN, WIND, gate, occluders, pillars } from "./dunes/layout";
import { stoneNoise } from "./dunes/stoneNoise";

/**
 * World 1 — Dunes. Dusk over open sand, the sun almost down, eagles turning
 * overhead, an avenue of obelisks, and a gate of stone standing where it
 * ends. The parts are in ./dunes; this file is the sky, the air and the
 * arrangement.
 */

const skyFragment = /* glsl */ `
  varying vec3 vDir;

  ${NOISE}
  ${DUSK}

  void main() {
    gl_FragColor = vec4(dusk(normalize(vDir)), 1.0);
  }
`;

const sandDrift = /* glsl */ `
  vec3 drift(vec3 p, float seed) {
    // Blown across the path, hugging the ground.
    float t = uTime * (2.2 + seed * 2.5);
    return vec3(t, sin(t * 0.7 + seed * 40.0) * 0.12, t * 0.25);
  }
`;

const sandDustFragment = /* glsl */ `
  varying vec3 vWorld;
  varying float vSeed;
  varying float vDist;

  void main() {
    float r = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.1, r);
    float fade = smoothstep(0.5, 3.0, vDist) * (1.0 - smoothstep(14.0, 26.0, vDist));
    vec3 col = vec3(1.0, 0.52, 0.24);
    gl_FragColor = vec4(col * a * fade * (0.10 + 0.25 * vSeed), 1.0);
  }
`;

const DUST_RANGE: [number, number, number] = [30, 5, 40];

export default function Dunes({ index }: { index: number }) {
	const opening = DOORWAYS[index];
	const z = doorwayZ(index);

	const { avenue, ring, drifts, noise, uniforms } = useMemo(() => {
		const avenue = pillars(z);
		const ring = gate(opening.halfWidth);
		const cast = occluders(avenue, ring, z);

		// Sand lies against the downwind side of whatever stands in it.
		const drifts: Drift[] = avenue.map((p) => ({
			x: p.x + WIND.x * p.plinth[1] * 0.9,
			z: p.z + WIND.y * p.plinth[1] * 0.9,
			reach: 1.3 + p.plinth[1] * 2,
			height: 0.16 + p.plinth[1] * 0.36,
		}));
		for (const side of [-1, 1]) {
			const footing = ring.footings[0];
			drifts.push({
				x: side * (footing.x + 0.5) + WIND.x * 0.6,
				z: z + 0.2 + WIND.y * 0.6,
				reach: 2.3,
				height: 0.42,
			});
		}

		const noise = stoneNoise();
		const uniforms = {
			uTime: shared.uTime,
			uPixelScale: shared.uPixelScale,
			uSun: { value: SUN },
			uOccA: { value: cast.a },
			uOccB: { value: cast.b },
			uOccC: { value: cast.c },
			uOccReach: { value: cast.reach },
			uGate: { value: new THREE.Vector4(opening.y, z, ring.arch.outer, opening.halfWidth) },
			uStoneNoise: { value: noise },
		};
		return { avenue, ring, drifts, noise, uniforms };
	}, [opening, z]);

	useLayoutEffect(() => () => noise.dispose(), [noise]);

	return (
		<>
			<Sky fragmentShader={skyFragment} uniforms={uniforms} />
			<Sand drifts={drifts} uniforms={uniforms} />
			<Obelisks pillars={avenue} uniforms={uniforms} />
			<Gate gate={ring} y={opening.y} z={z} firstCaster={avenue.length} uniforms={uniforms} />
			<Eagles gateZ={z} uniforms={uniforms} />

			<Dust
				count={500}
				range={DUST_RANGE}
				size={0.03}
				seed={23}
				drift={sandDrift}
				fragmentShader={sandDustFragment}
				uniforms={uniforms}
			/>
		</>
	);
}
