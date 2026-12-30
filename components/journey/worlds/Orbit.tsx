"use client";

import React, { useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import Dust from "../Dust";
import Sky from "../Sky";
import { NOISE, SOLID_VERTEX } from "../glsl";
import { centerZ, journey, smoothstep } from "../timeline";
import { shared } from "../uniforms";
import Shader from "../Shader";

/**
 * World 4 — Orbit. The last world: stars, the night side of a planet, and the
 * sun coming up over its edge as the journey ends.
 */

const PLANET_RADIUS = 150;

/** Shared by the sky and the planet, so the glow carries across the limb. */
const SPACE = /* glsl */ `
  uniform vec3 uSun;
  uniform vec3 uPlanet;
  uniform float uRadius;
  uniform float uRise;

  // How strongly a view direction sits in the sun's glare.
  vec3 glare(vec3 dir) {
    float s = max(dot(dir, uSun), 0.0);
    vec3 col = SRGB(1.0, 0.86, 0.66) * pow(s, 900.0) * 2.2;
    col += SRGB(1.0, 0.62, 0.32) * pow(s, 90.0) * 0.55;
    col += SRGB(0.95, 0.36, 0.20) * pow(s, 18.0) * 0.09;
    // Before sunrise there is only a hint of it behind the horizon.
    return col * (0.12 + 0.88 * uRise);
  }
`;

const skyFragment = /* glsl */ `
  uniform float uTime;
  varying vec3 vDir;

  ${NOISE}
  ${SPACE}

  float stars(vec3 dir, float scale, float density) {
    vec3 p = dir * scale;
    vec3 id = floor(p);
    vec3 rnd = hash33(id);
    vec3 offset = (rnd - 0.5) * 0.6;
    float d = length(fract(p) - 0.5 - offset);
    float lit = step(1.0 - density, hash31(id + 11.7));
    float twinkle = 0.75 + 0.25 * sin(uTime * (1.0 + rnd.z * 2.0) + rnd.x * 40.0);
    return smoothstep(0.11, 0.0, d) * lit * (0.3 + 0.7 * rnd.y) * twinkle;
  }

  void main() {
    vec3 dir = normalize(vDir);

    vec3 col = SRGB(0.008, 0.010, 0.022);
    // A faint band of unresolved stars.
    float band = exp(-pow(dot(dir, normalize(vec3(0.35, 0.85, 0.3))) * 2.6, 2.0));
    col += SRGB(0.16, 0.14, 0.26) * band * (0.25 + 0.75 * fbm(dir.xy * 3.0 + dir.z * 2.0)) * 0.55;

    col += vec3(0.85, 0.90, 1.0) * stars(dir, 110.0, 0.10);
    col += vec3(1.0, 0.92, 0.82) * stars(dir, 46.0, 0.07) * 1.3;

    // The planet's air, seen edge-on: how close this ray passes to the
    // surface decides how much of it lights up.
    vec3 toPlanet = uPlanet - cameraPosition;
    float along = dot(dir, toPlanet);
    float miss = sqrt(max(dot(toPlanet, toPlanet) - along * along, 0.0));
    float altitude = max(miss - uRadius, 0.0);
    float nearSun = pow(max(dot(dir, uSun), 0.0), 6.0);
    float air = (exp(-altitude / 1.3) * 0.9 + exp(-altitude / 7.0) * 0.22) * step(0.0, along);
    vec3 airCol = mix(SRGB(0.16, 0.42, 1.0), SRGB(1.0, 0.72, 0.42), nearSun);
    col += airCol * air * (0.22 + 1.6 * nearSun * (0.3 + 0.7 * uRise));

    // The sun and its glare.
    float s = max(dot(dir, uSun), 0.0);
    col += glare(dir);
    col = mix(col, vec3(1.0, 0.97, 0.9) * 1.6, smoothstep(0.99986, 0.99993, s));

    gl_FragColor = vec4(col, 1.0);
  }
`;

const planetFragment = /* glsl */ `
  uniform float uTime;

  varying vec3 vWorld;
  varying vec3 vNormal;

  ${NOISE}
  ${SPACE}

  float fbmSphere(vec3 p) {
    float sum = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
      sum += amp * vnoise3(p);
      p = p * 2.07 + 11.3;
      amp *= 0.5;
    }
    return sum;
  }

  void main() {
    vec3 n = normalize(vNormal);
    vec3 view = normalize(cameraPosition - vWorld);
    // Position on the globe; it turns slowly underneath.
    float turn = uTime * 0.004;
    vec3 g = vec3(n.x * cos(turn) - n.z * sin(turn), n.y, n.x * sin(turn) + n.z * cos(turn));

    float land = smoothstep(0.48, 0.60, fbmSphere(g * 3.2));

    // Night side: dark sea, darker land, and the lights of cities.
    vec3 col = mix(SRGB(0.006, 0.014, 0.032), SRGB(0.012, 0.014, 0.018), land);
    vec3 cell = g * 260.0;
    float town = step(0.90, hash31(floor(cell))) * smoothstep(0.42, 0.1, length(fract(cell) - 0.5));
    float populated = smoothstep(0.50, 0.72, vnoise3(g * 19.0)) * land;
    col += SRGB(1.0, 0.66, 0.30) * town * populated * 1.1;

    // Thin cloud, catching what light there is.
    float cloud = smoothstep(0.50, 0.75, fbmSphere(g * 6.0 + vec3(0.0, uTime * 0.003, 0.0)));
    col += SRGB(0.10, 0.14, 0.24) * cloud * 0.12;

    // Day creeping over the edge.
    float day = smoothstep(-0.12, 0.25, dot(n, uSun));
    col += mix(SRGB(0.10, 0.28, 0.55), SRGB(1.0, 0.62, 0.36), 0.5) * day * (0.4 + 0.6 * cloud) * 0.9;

    // Air along the limb: blue all the way round, on fire toward the sun.
    float rim = pow(1.0 - max(dot(n, view), 0.0), 5.0);
    float nearSun = pow(max(dot(-view, uSun), 0.0), 6.0);
    vec3 airCol = mix(SRGB(0.16, 0.42, 1.0), SRGB(1.0, 0.72, 0.42), nearSun);
    col += airCol * rim * (0.30 + 1.6 * nearSun * (0.3 + 0.7 * uRise));

    // The sun's glare spills across the edge of the disc.
    col += glare(-view) * 0.5 * smoothstep(0.35, 1.0, rim + 0.4);

    gl_FragColor = vec4(col, 1.0);
  }
`;

const iceDrift = /* glsl */ `
  vec3 drift(vec3 p, float seed) {
    float t = uTime * 0.05;
    return vec3(t * (0.5 + seed), sin(t * 2.0 + seed * 30.0) * 0.4, t * 0.3);
  }
`;

const iceFragment = /* glsl */ `
  uniform float uTime;

  varying vec3 vWorld;
  varying float vSeed;
  varying float vDist;

  void main() {
    float r = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.0, r);
    float fade = smoothstep(0.5, 3.0, vDist) * (1.0 - smoothstep(18.0, 34.0, vDist));
    float glint = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(uTime * (0.6 + vSeed) + vSeed * 80.0), 6.0);
    gl_FragColor = vec4(vec3(0.75, 0.86, 1.0) * a * a * fade * glint * 0.5, 1.0);
  }
`;

const ICE_RANGE: [number, number, number] = [36, 22, 50];

/**
 * Where the sun is and how far it has risen. Rewritten every frame, so they
 * live outside React like the shared uniforms; there is only ever one Orbit.
 */
const uSun = { value: new THREE.Vector3(0, 0, -1) };
const uRise = { value: 0 };

export default function Orbit({ index }: { index: number }) {
	const uniforms = useMemo(() => {
		const z = centerZ(index);
		return {
			uTime: shared.uTime,
			uSun,
			uPlanet: { value: new THREE.Vector3(38, -166, z - 170) },
			uRadius: { value: PLANET_RADIUS },
			uRise,
		};
	}, [index]);

	useFrame(() => {
		// The sun clears the horizon over the last half-chapter of the journey.
		const rise = smoothstep(index - 0.5, index, journey.u);
		uRise.value = rise;
		const elevation = -0.150 + 0.085 * rise;
		const azimuth = 0.17;
		uSun.value
			.set(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), -Math.cos(azimuth) * Math.cos(elevation))
			.normalize();
	});

	return (
		<>
			<Sky fragmentShader={skyFragment} uniforms={uniforms} />

			<mesh position={uniforms.uPlanet.value} frustumCulled={false}>
				<sphereGeometry args={[PLANET_RADIUS, 160, 110]} />
				<Shader
					vertexShader={SOLID_VERTEX}
					fragmentShader={planetFragment}
					uniforms={uniforms}
				/>
			</mesh>

			<Dust
				count={420}
				range={ICE_RANGE}
				size={0.03}
				seed={59}
				drift={iceDrift}
				fragmentShader={iceFragment}
				uniforms={uniforms}
			/>
		</>
	);
}
