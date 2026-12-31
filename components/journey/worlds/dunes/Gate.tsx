"use client";

import React, { useLayoutEffect, useMemo } from "react";
import * as THREE from "three";
import DoorwaySurface, { DOORWAY_VIEW } from "../../Doorway";
import Shader from "../../Shader";
import { CAUSTIC, NOISE } from "../../glsl";
import { seeded } from "../../random";
import { GROUND_Y } from "../../timeline";
import { shared } from "../../uniforms";
import { DUSK, LIGHT, MASONRY_VARYINGS, MASONRY_VERTEX, RUNES, STONE } from "./glsl";
import Motes from "./Motes";
import type { Gate as GateShape } from "./layout";
import { Masonry, block, weathering } from "./masonry";

/**
 * The gate at the end of the avenue: a ring of big blocks with a keystone,
 * lined with a course of smaller ones that carries an inscription, bedded in
 * two stepped footings. What fills it is the next world, behind a surface
 * that trembles like water held on edge; that world's light falls on the
 * stone around it, and motes of it drift out over the sand.
 */

const ARCH = 0;
const LINING = 1;
const FOOTING = 2;
const KEYSTONE = 3;

/** How far the keystone stands out from the ring, and forward of it. */
const KEY_OUT = 0.09;
const KEY_TALL = 0.1;

const f = (x: number) => x.toFixed(4);

const stoneFragment = (g: GateShape) => {
	const runeSweep = (Math.PI * 2) / g.runes;
	const bandMiddle = (g.lining.inner + g.lining.outer) / 2;
	// Each sign is as tall (out from the middle) as it is wide (around).
	const bandHalf = (bandMiddle * runeSweep) / 2;
	const keyMiddle = (g.arch.inner + g.arch.outer) / 2 + KEY_OUT;

	return /* glsl */ `
  ${MASONRY_VARYINGS}

  ${NOISE}
  ${CAUSTIC}
  ${DUSK}
  ${LIGHT}
  ${STONE}
  ${RUNES}

  // The light in the signs, and in the water it comes from.
  #define GLOW SRGB(0.45, 1.0, 0.96)
  #define SAND SRGB(0.80, 0.58, 0.42)

  void main() {
    vec3 n = normalize(vNormal);
    float dist = length(cameraPosition - vWorld);
    float px = dist / uPixelScale;

    float kind = vStone.z;
    float seed = vStone.y;
    bool lining = kind > 0.5 && kind < 1.5;
    bool footing = kind > 1.5 && kind < 2.5;
    bool keystone = kind > 2.5;

    // Around the ring, and out from its middle.
    float radius = length(vLocal.xy);
    float angle = atan(vLocal.y, vLocal.x);
    vec2 outward = vLocal.xy / radius;
    vec2 around = vec2(-outward.y, outward.x);

    float pits;
    vec4 grain = weather(vLocal + seed * 23.0, px, pits);
    // No two blocks came out of the quarry alike.
    float tone = grain.x * 0.75 + seed * 0.35 - 0.05;
    vec3 slope = grain.yzw;
    // Hollows hold the shade, and a crack holds more: the big blocks have
    // split here and there, each on its own.
    float cavity = 0.72 + 0.56 * pits;
    vec4 split = lining ? vec4(0.0) : crack(vLocal + seed * 23.0, px);
    slope += split.yzw * 0.005;
    cavity *= 1.0 - 0.7 * split.x;
    vec3 light = vec3(0.0);

    if (!footing) {
      // The joints between one block and the next stay dark.
      float sweep = lining ? ${f((Math.PI * 2) / g.lining.blocks)} : ${f((Math.PI * 2) / g.arch.blocks)};
      float first = lining ? 0.5 * sweep : 1.5707963;
      float turn = fract((angle - first) / sweep + 0.5);
      cavity *= 0.4 + 0.6 * smoothstep(0.0, 0.05, min(turn, 1.0 - turn) * sweep * radius);
      // So does the corner where the big blocks stand behind the lining.
      if (!lining) cavity *= 0.55 + 0.45 * smoothstep(0.0, 0.16, radius - ${f(g.lining.outer)});
    }

    // How awake the gate is: it stirs as the camera comes near.
    float wake = mix(0.4, 1.0, smoothstep(30.0, 6.0, cameraPosition.z - uGate.y));
    float pulse = 0.75 + 0.25 * sin(angle * 3.0 - uTime * 0.8);

    if (lining && vLocal.z > ${f(g.lining.front - 0.03)}) {
      // The inscription: signs all the way round the face of the lining,
      // between two fine lines, each cut into the stone and lit from inside.
      float cell = angle / ${f(runeSweep)};
      float band = (radius - ${f(bandMiddle)}) / ${f(bandHalf)};
      vec3 r = rune(vec2(fract(cell) * 2.0 - 1.0, band), floor(cell) + 100.0);
      float rule = abs(band) - 1.08;
      r = nearer(r, vec3(abs(rule), 0.0, sign(rule) * sign(band)));

      vec2 cut = ramp(0.12, 0.0, r.x);
      // In space: one unit of the cell is half a sign.
      vec3 way = vec3(around * r.y + outward * r.z, 0.0) / ${f(bandHalf)};
      float near = smoothstep(0.035, 0.012, px);
      slope += way * (-0.014 * cut.y * near);
      cavity *= 1.0 - 0.4 * cut.x * near;

      // Too far off to tell one sign from the next, the band just glows.
      float signs = cut.x * cut.x * 1.2 + exp(-r.x * 8.0) * 0.12;
      float blur = 0.2 * smoothstep(1.25, 1.0, abs(band));
      light = GLOW * mix(blur, signs, smoothstep(0.05, 0.02, px)) * wake * pulse;
    }

    if (keystone && vLocal.z > ${f(g.arch.front + 0.08)}) {
      // The keystone carries one sign of its own: the sun.
      vec2 k = (vLocal.xy - vec2(0.0, ${f(keyMiddle)})) / 0.21;
      vec3 r = nearer(loop(k, vec2(0.0), 0.72), loop(k, vec2(0.0), 0.1));
      vec2 cut = ramp(0.13, 0.0, r.x);
      float near = smoothstep(0.05, 0.02, px);
      slope += vec3(r.yz, 0.0) * (-0.016 * cut.y * near / 0.21);
      cavity *= 1.0 - 0.4 * cut.x * near;
      light = GLOW * (cut.x * cut.x * 1.2 + exp(-r.x * 7.0) * 0.14) * wake;
    }

    vec3 bare = n;
    n = relief(n, slope);

    vec3 albedo = mix(SRGB(0.36, 0.27, 0.24), SRGB(0.68, 0.56, 0.48), 0.15 + 0.7 * tone);
    albedo *= 1.0 - 0.45 * split.x;
    // Edges show paler where they have been knocked.
    albedo *= 1.0 + 0.25 * (1.0 - smoothstep(0.0, 0.06, vStone.x));
    // Sand has scoured the foot pale, and lies wherever it can settle.
    float above = vWorld.y - (${f(GROUND_Y)});
    albedo = mix(albedo, SAND, 0.5 * (1.0 - smoothstep(0.0, 1.4, above + (tone - 0.5) * 1.6)));
    albedo = mix(albedo, SAND, 0.9 * smoothstep(0.55, 0.85, n.y) * (1.0 - smoothstep(1.2, 3.2, above)));

    vec2 seen = exposure(vWorld, int(floor(vStone.w + 0.5)), dot(bare, uSun) > SUNLESS);
    vec3 col = stoneLight(albedo, n, bare, vWorld, seen, cavity);

    // The reveal is lit by what it frames: brightest against the surface,
    // and rippling, as light does that has come through water.
    float inward = max(-dot(n.xy, outward), 0.0) * step(radius, ${f(g.lining.inner + 0.12)});
    vec3 water = vec3(0.0);
    if (inward > 0.0) {
      float ripple = 0.55 + 0.9 * caustic(vec2(angle * 1.1, vLocal.z * 1.4), uTime * 0.45);
      water = SPILL * inward * (0.08 + 0.92 * exp(-max(vLocal.z, 0.0) * 3.0)) * ripple;
    }
    col += albedo * (spill(vWorld, n) + water) * cavity;

    col += light;
    gl_FragColor = vec4(distant(col, vWorld), 1.0);
  }
`;
};

/**
 * What fills the gate. The next world shows through a surface held taut by
 * the ring: it swells a little, most where it is held, and light gathers
 * along the rim. All of that is gone by the time the camera reaches it.
 */
const surfaceFragment = /* glsl */ `
  ${NOISE}
  ${DOORWAY_VIEW}

  uniform float uTime;
  uniform float uPixelScale;
  uniform float uRim;

  void main() {
    float reach = length(vPlace.xy);
    float r = reach / uRim;
    vec2 outward = vPlace.xy / max(reach, 1e-4);
    float calm = smoothstep(1.0, 6.0, cameraPosition.z - vWorld.z);

    float held = smoothstep(0.3, 1.0, r);
    float swell = sin(r * 24.0 - uTime * 1.1 + 5.0 * vnoise(vPlace.xy * 1.2 + uTime * 0.08));
    // Bend the view by a few centimetres' worth of pixels.
    float pixels = uPixelScale / max(length(cameraPosition - vWorld), 0.1);
    vec3 col = beyond(outward * swell * held * held * 0.05 * calm * pixels);

    float rim = smoothstep(0.84, 1.0, r);
    col += SRGB(0.45, 1.0, 0.96) * (rim * rim * 0.30 + pow(rim, 12.0) * 0.55) * (0.85 + 0.15 * swell);

    gl_FragColor = vec4(col, 1.0);
  }
`;

function gateGeometry(g: GateShape, centre: THREE.Vector3, firstCaster: number): THREE.BufferGeometry {
	const masonry = new Masonry();
	const random = seeded(31);

	/** A ring of blocks; \`first\` is the angle of the middle of the first. */
	const course = (ring: GateShape["arch"], kind: number, first: number) => {
		const sweep = (Math.PI * 2) / ring.blocks;
		const middle = (ring.inner + ring.outer) / 2;
		for (let i = 0; i < ring.blocks; i++) {
			const key = kind === ARCH && i === 0;
			const angle = first + i * sweep;
			const seed = random();
			// No two blocks sit quite flush; the keystone stands proud of them all.
			const out = key ? KEY_OUT : (random() - 0.5) * 0.03;
			const depth = (ring.front + ring.back) / 2 + (key ? 0.06 : (random() - 0.5) * 0.04);
			const wear = weathering(seed, kind === LINING ? 0.6 : 1);
			block(masonry, {
				half: [
					((middle * sweep) / 2) * 1.004,
					(ring.outer - ring.inner) / 2 + (key ? KEY_TALL : 0),
					(ring.front - ring.back) / 2 + (key ? 0.05 : 0),
				],
				bevel: kind === LINING ? 0.016 : 0.03,
				grain: kind === LINING ? 0.09 : 0.12,
				seed,
				kind: key ? KEYSTONE : kind,
				// x runs round the ring (clockwise from in front), y out from its
				// middle, z toward the camera.
				place: (p, world, local) => {
					const a = angle - p.x / middle;
					const r = middle + out + p.y;
					local.set(Math.cos(a) * r, Math.sin(a) * r, depth + p.z);
					world.copy(local).add(centre);
				},
				// Nothing off the faces that meet a neighbour, or the sky would
				// show between them; little off the reveal, which the doorway's
				// surface has to stay behind.
				wear: (local, edge, way) =>
					wear(local, edge) * (1 - Math.abs(way.x)) * (way.y < -0.5 ? 0.4 : 1),
			});
		}
	};
	course(g.lining, LINING, Math.PI / g.lining.blocks);
	course(g.arch, ARCH, Math.PI / 2);

	// The footings: a broad block either side, and a smaller one stepped back on it.
	g.footings.forEach((footing, tier) => {
		const bottom = tier === 0 ? GROUND_Y - 1 : g.footings[0].top - 0.2;
		[-1, 1].forEach((side, i) => {
			const seed = random();
			block(masonry, {
				half: [footing.half, (footing.top - bottom) / 2, (footing.front - footing.back) / 2],
				bevel: 0.035,
				grain: 0.15,
				seed,
				kind: FOOTING,
				caster: tier === 0 ? firstCaster + i : -1,
				place: (p, world, local) => {
					local.set(
						side * footing.x + p.x,
						(footing.top + bottom) / 2 - centre.y + p.y,
						(footing.front + footing.back) / 2 + p.z,
					);
					world.copy(local).add(centre);
				},
				wear: weathering(seed, 1.2),
			});
		});
	});

	return masonry.geometry();
}

export default function Gate({
	gate,
	y,
	z,
	firstCaster,
	uniforms,
}: {
	gate: GateShape;
	/** Middle of the opening. */
	y: number;
	z: number;
	/** Where the footings come in the list of shadow-casters. */
	firstCaster: number;
	uniforms: Record<string, THREE.IUniform>;
}) {
	const centre = useMemo(() => new THREE.Vector3(0, y, z), [y, z]);
	const geometry = useMemo(() => gateGeometry(gate, centre, firstCaster), [gate, centre, firstCaster]);
	useLayoutEffect(() => () => geometry.dispose(), [geometry]);

	const fragmentShader = useMemo(() => stoneFragment(gate), [gate]);
	const surface = useMemo(
		() => ({
			uTime: shared.uTime,
			uPixelScale: shared.uPixelScale,
			uRim: { value: gate.lining.inner },
		}),
		[gate],
	);

	return (
		<>
			<mesh geometry={geometry} frustumCulled={false}>
				<Shader vertexShader={MASONRY_VERTEX} fragmentShader={fragmentShader} uniforms={uniforms} />
			</mesh>
			{/* The opening is a hair wider than the stone's inner edge, which hides it. */}
			<DoorwaySurface
				tint="#0c6370"
				position={[0, y, z]}
				fragmentShader={surfaceFragment}
				uniforms={surface}
			>
				<circleGeometry args={[gate.opening, 72]} />
			</DoorwaySurface>
			<Motes centre={centre} rim={gate.lining.inner} />
		</>
	);
}
