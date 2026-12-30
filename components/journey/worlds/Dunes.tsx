"use client";

import React, { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import DoorwaySurface from "../Doorway";
import Dust from "../Dust";
import Shader from "../Shader";
import Sky from "../Sky";
import { NOISE, SOLID_VERTEX } from "../glsl";
import { seeded } from "../random";
import { DOORWAYS, GROUND_Y, doorwayZ } from "../timeline";
import { shared } from "../uniforms";

/**
 * World 1 — Dunes. Dusk over open sand, the sun almost down, an avenue of
 * obelisks, and a ring of stone standing where it ends.
 */

/** Direction to the sun: low, ahead and to the right. */
const SUN = new THREE.Vector3(0.5, 0.075, -1).normalize();

const TERRAIN_SIZE = 260;
const TERRAIN_SEGMENTS = 220;

const RING_WIDTH = 0.85;
const RING_DEPTH = 0.9;

/**
 * The sky. `haze` is its colour without cloud or sun, which the sand fades
 * toward with distance; `dusk` is the whole sky, which the farthest sand
 * dissolves into so the horizon has no edge.
 */
const DUSK = /* glsl */ `
  uniform vec3 uSun;
  uniform float uTime;

  vec3 haze(vec3 dir) {
    float h = dir.y;
    float sun = max(dot(dir, uSun), 0.0);

    vec3 col = mix(SRGB(1.0, 0.63, 0.34), SRGB(0.96, 0.40, 0.27), smoothstep(-0.02, 0.09, h));
    col = mix(col, SRGB(0.56, 0.19, 0.40), smoothstep(0.05, 0.30, h));
    col = mix(col, SRGB(0.15, 0.09, 0.32), smoothstep(0.22, 0.75, h));

    // The air glows around the sun.
    col += SRGB(1.0, 0.50, 0.18) * pow(sun, 5.0) * 0.55;
    col += SRGB(1.0, 0.78, 0.45) * pow(sun, 48.0) * 0.7;
    return col;
  }

  vec3 dusk(vec3 dir) {
    float h = dir.y;
    float sun = max(dot(dir, uSun), 0.0);
    vec3 col = haze(dir);

    // Long, thin cloud, lit from underneath.
    vec2 cuv = vec2(atan(dir.x, -dir.z) * 2.6, h * 20.0);
    float n = fbm(cuv + vec2(uTime * 0.006, 0.0));
    float band = smoothstep(0.015, 0.10, h) * (1.0 - smoothstep(0.22, 0.48, h));
    float cloud = smoothstep(0.50, 0.80, n) * band;
    vec3 cloudCol = mix(SRGB(0.36, 0.14, 0.33), SRGB(1.0, 0.46, 0.26), 0.25 + 0.75 * pow(sun, 2.0));
    col = mix(col, cloudCol, cloud * 0.8);

    // The sun itself.
    col = mix(col, SRGB(1.0, 0.95, 0.80) * 1.4, smoothstep(0.99905, 0.99935, sun));
    return col;
  }

  // What distance does to a colour here.
  vec3 distant(vec3 col, vec3 world) {
    vec3 toCamera = cameraPosition - world;
    float dist = length(toCamera);
    vec3 view = -toCamera / dist;
    vec3 air = haze(normalize(vec3(view.x, 0.015, view.z)));
    col = mix(col, air, 1.0 - exp(-dist * 0.0105));
    if (dist > 95.0) col = mix(col, dusk(view), smoothstep(95.0, 180.0, dist));
    return col;
  }
`;

const skyFragment = /* glsl */ `
  varying vec3 vDir;

  ${NOISE}
  ${DUSK}

  void main() {
    gl_FragColor = vec4(dusk(normalize(vDir)), 1.0);
  }
`;

const sandVertex = /* glsl */ `
  uniform float uGround;
  uniform float uCell;

  varying vec3 vWorld;
  varying vec3 vNormal;

  ${NOISE}

  float duneHeight(vec2 p) {
    float warp = fbm3(p * 0.016) * 8.0;
    // Sharp crests with long backs, like wind-built dunes.
    float crest = 1.0 - abs(sin(p.x * 0.05 + p.y * 0.023 + warp));
    crest = pow(crest, 1.7);
    float roll = vnoise(p * 0.011 + 4.0);
    float h = crest * 6.0 * (0.3 + roll) + roll * 5.0;
    // Leave a clear way through for the camera.
    float away = smoothstep(3.0, 30.0, abs(p.x));
    return h * away + (vnoise(p * 0.13) - 0.5) * 0.35;
  }

  void main() {
    // The mesh follows the camera in whole grid steps; the dunes themselves
    // come from world position, so they hold still.
    vec2 snap = floor(cameraPosition.xz / uCell) * uCell;
    vec2 p = position.xz + snap + vec2(0.0, -80.0);

    float e = 0.7;
    float h = duneHeight(p);
    vNormal = normalize(vec3(
      duneHeight(p - vec2(e, 0.0)) - duneHeight(p + vec2(e, 0.0)),
      2.0 * e,
      duneHeight(p - vec2(0.0, e)) - duneHeight(p + vec2(0.0, e))
    ));
    vWorld = vec3(p.x, uGround + h, p.y);
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  }
`;

const sandFragment = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vNormal;

  ${NOISE}
  ${DUSK}

  void main() {
    vec3 toCamera = cameraPosition - vWorld;
    float dist = length(toCamera);
    vec3 view = toCamera / dist;

    // Wind ripples, close up only.
    vec3 n = normalize(vNormal);
    float ripple = sin(dot(vWorld.xz, vec2(0.34, 0.94)) * 7.0 + vnoise(vWorld.xz * 0.5) * 7.0);
    n = normalize(n + vec3(0.34, 0.0, 0.94) * ripple * 0.07 * smoothstep(45.0, 3.0, dist));

    // The sun is nearly level, so only slopes that lean toward it are lit.
    float toward = dot(n, uSun);
    vec3 col = mix(SRGB(0.19, 0.085, 0.19), SRGB(1.0, 0.50, 0.23), smoothstep(-0.02, 0.4, toward));
    // Violet from the sky overhead.
    col += SRGB(0.30, 0.15, 0.40) * max(n.y, 0.0) * 0.10;
    // Crests burn where the light skims over them.
    float rim = pow(1.0 - max(dot(n, view), 0.0), 4.0);
    col += SRGB(1.0, 0.58, 0.28) * rim * 0.5 * smoothstep(-0.25, 0.25, toward);

    float grain = hash21(floor(vWorld.xz * 60.0));
    col *= 1.0 + (grain - 0.5) * 0.12 * smoothstep(30.0, 2.0, dist);

    gl_FragColor = vec4(distant(col, vWorld), 1.0);
  }
`;

/** Hewn stone. The ring's version adds the joints between its blocks. */
const stoneFragment = (ring: boolean) => /* glsl */ `
  uniform vec3 uRing;

  varying vec3 vWorld;

  ${NOISE}
  ${DUSK}

  void main() {
    // Flat facets: the stone is cut, not smooth.
    vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
    vec3 view = normalize(cameraPosition - vWorld);

    float grain = fbm3(vWorld.xy * 1.6 + vWorld.z * 1.1);
    // In shade: dark, a little violet from the sky.
    vec3 col = mix(SRGB(0.055, 0.030, 0.070), SRGB(0.115, 0.058, 0.10), grain);
    col += SRGB(0.30, 0.15, 0.42) * max(n.y, 0.0) * 0.12;
    // Faces turned to the sun take its colour outright.
    float lit = smoothstep(0.02, 0.42, dot(n, uSun));
    col = mix(col, SRGB(1.0, 0.50, 0.22) * (0.7 + 0.3 * grain), lit);
    // Sand piled warm against the foot of it.
    col += SRGB(0.55, 0.22, 0.14) * (1.0 - smoothstep(0.0, 1.6, vWorld.y - ${GROUND_Y.toFixed(2)})) * 0.25;
    col += SRGB(1.0, 0.55, 0.30) * pow(1.0 - max(dot(n, view), 0.0), 3.0) * 0.16;

    ${
			ring
				? /* glsl */ `
    // Fourteen blocks make the ring; the joints between them stay dark.
    vec2 p = vWorld.xy - uRing.xy;
    float block = fract(atan(p.y, p.x) / 6.2831853 * 14.0 + 0.5);
    col *= 0.45 + 0.55 * smoothstep(0.0, 0.035, min(block, 1.0 - block));
    `
				: ""
		}

    gl_FragColor = vec4(distant(col, vWorld), 1.0);
  }
`;

const ringFragment = stoneFragment(true);
const obeliskFragment = stoneFragment(false);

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

/**
 * Obelisks in pairs either side of the way: two pairs close to the ring, and
 * more beyond it, growing with distance so the avenue seems to run on forever.
 * Each entry is [distance in front of the ring, half the gap, height].
 */
const OBELISKS: [number, number, number][] = [
	[10, 5.6, 5.4],
	[3.2, 4.7, 7.2],
	[-14, 7.5, 10],
	[-34, 11, 14],
	[-60, 16, 19],
];
const DUST_RANGE: [number, number, number] = [30, 5, 40];

function Obelisks({ ringZ, uniforms }: { ringZ: number; uniforms: Record<string, THREE.IUniform> }) {
	const ref = useRef<THREE.InstancedMesh>(null);

	useLayoutEffect(() => {
		const mesh = ref.current;
		if (!mesh) return;
		const random = seeded(7);
		const dummy = new THREE.Object3D();
		let i = 0;
		for (const [ahead, gap, height] of OBELISKS) {
			for (const side of [-1, 1]) {
				const girth = 0.55 + height * 0.06;
				dummy.position.set(side * gap, GROUND_Y + height / 2 - 0.6, ringZ + ahead);
				// Old enough to have settled a little out of true.
				dummy.rotation.set((random() - 0.5) * 0.06, Math.PI / 4, (random() - 0.5) * 0.06);
				dummy.scale.set(girth, height, girth);
				dummy.updateMatrix();
				mesh.setMatrixAt(i++, dummy.matrix);
			}
		}
		mesh.instanceMatrix.needsUpdate = true;
	}, [ringZ]);

	return (
		<instancedMesh ref={ref} args={[undefined, undefined, OBELISKS.length * 2]} frustumCulled={false}>
			{/* Four-sided, tapering toward the top. */}
			<cylinderGeometry args={[0.36, 0.62, 1, 4, 1]} />
			<Shader vertexShader={SOLID_VERTEX} fragmentShader={obeliskFragment} uniforms={uniforms} />
		</instancedMesh>
	);
}

/** The ring: a flat band of stone with a round opening. */
function ringGeometry(inner: number): THREE.BufferGeometry {
	const shape = new THREE.Shape();
	shape.absarc(0, 0, inner + RING_WIDTH, 0, Math.PI * 2, false);
	const hole = new THREE.Path();
	hole.absarc(0, 0, inner, 0, Math.PI * 2, true);
	shape.holes.push(hole);

	const geometry = new THREE.ExtrudeGeometry(shape, {
		depth: RING_DEPTH,
		bevelEnabled: true,
		bevelThickness: 0.07,
		bevelSize: 0.07,
		bevelSegments: 1,
		curveSegments: 56,
	});
	geometry.translate(0, 0, -RING_DEPTH / 2);
	return geometry;
}

export default function Dunes({ index }: { index: number }) {
	const ring = DOORWAYS[index];
	const z = doorwayZ(index);

	const uniforms = useMemo(
		() => ({
			uTime: shared.uTime,
			uSun: { value: SUN },
			uGround: { value: GROUND_Y },
			uCell: { value: TERRAIN_SIZE / TERRAIN_SEGMENTS },
			uRing: { value: new THREE.Vector3(0, ring.y, z) },
		}),
		[ring, z],
	);

	const terrain = useMemo(
		() =>
			new THREE.PlaneGeometry(
				TERRAIN_SIZE,
				TERRAIN_SIZE,
				TERRAIN_SEGMENTS,
				TERRAIN_SEGMENTS,
			).rotateX(-Math.PI / 2),
		[],
	);
	// The opening is a hair wider than the stone's inner edge, which hides it.
	const band = useMemo(() => ringGeometry(ring.halfWidth - 0.07), [ring]);
	useLayoutEffect(
		() => () => {
			terrain.dispose();
			band.dispose();
		},
		[terrain, band],
	);

	return (
		<>
			<Sky fragmentShader={skyFragment} uniforms={uniforms} />

			<mesh geometry={terrain} frustumCulled={false}>
				<Shader vertexShader={sandVertex} fragmentShader={sandFragment} uniforms={uniforms} />
			</mesh>

			<Obelisks ringZ={z} uniforms={uniforms} />

			{/* The ring, its foot sunk in the sand, and the opening it frames. */}
			<group position={[0, ring.y, z]}>
				<mesh geometry={band}>
					<Shader vertexShader={SOLID_VERTEX} fragmentShader={ringFragment} uniforms={uniforms} />
				</mesh>
				<DoorwaySurface tint="#0c6370">
					<circleGeometry args={[ring.halfWidth, 72]} />
				</DoorwaySurface>
			</group>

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
