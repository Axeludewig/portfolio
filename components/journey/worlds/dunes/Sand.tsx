"use client";

import React, { useLayoutEffect, useMemo } from "react";
import * as THREE from "three";
import Shader from "../../Shader";
import { CAUSTIC, NOISE } from "../../glsl";
import { GROUND_Y } from "../../timeline";
import { DUNE_HEIGHT, DUSK, LIGHT } from "./glsl";
import { WIND } from "./layout";

/**
 * The sand: open dunes that follow the camera, and the drifts the wind has
 * piled against whatever stands in its way.
 */

const TERRAIN_SIZE = 260;
const TERRAIN_SEGMENTS = 220;

/** A drift tails off this many times farther downwind than up. */
const LEE = 2.4;

/** Sand piled against something: where, how far it reaches upwind, how high. */
export interface Drift {
	x: number;
	z: number;
	reach: number;
	height: number;
}

const terrainVertex = /* glsl */ `
  uniform float uGround;
  uniform float uCell;

  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vFade;

  ${NOISE}
  ${DUNE_HEIGHT}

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
    vFade = 1.0;
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  }
`;

/**
 * A drift is a disc laid over the dunes and raised into a mound. It takes
 * its height from the same function as the ground under it, so its rim lies
 * exactly on the sand, and it fades out toward that rim.
 */
const driftVertex = /* glsl */ `
  uniform float uGround;
  uniform vec2 uWind;

  attribute vec4 aSpot;

  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vFade;

  ${NOISE}
  ${DUNE_HEIGHT}

  // Height of the pile at a point, measured from its middle.
  float pile(vec2 q) {
    float along = dot(q, uWind) / aSpot.z;
    float beside = dot(q, vec2(-uWind.y, uWind.x)) / aSpot.z;
    if (along > 0.0) along /= ${LEE.toFixed(1)};
    float left = 1.0 - min(along * along + beside * beside, 1.0);
    return aSpot.w * left * left * left;
  }

  float height(vec2 q) {
    return duneHeight(aSpot.xy + q) + pile(q);
  }

  void main() {
    // The disc, stretched downwind.
    float along = dot(position.xz, uWind);
    float beside = dot(position.xz, vec2(-uWind.y, uWind.x));
    if (along > 0.0) along *= ${LEE.toFixed(1)};
    vec2 q = (uWind * along + vec2(-uWind.y, uWind.x) * beside) * aSpot.z;

    float e = 0.2;
    vNormal = normalize(vec3(
      height(q - vec2(e, 0.0)) - height(q + vec2(e, 0.0)),
      2.0 * e,
      height(q - vec2(0.0, e)) - height(q + vec2(0.0, e))
    ));
    // A finger's width proud of the ground, so the two never fight.
    vWorld = vec3(aSpot.x + q.x, uGround + height(q) + 0.02, aSpot.y + q.y);
    vFade = smoothstep(1.0, 0.72, length(position.xz));
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vFade;

  ${NOISE}
  ${CAUSTIC}
  ${DUSK}
  ${LIGHT}

  void main() {
    vec3 toCamera = cameraPosition - vWorld;
    float dist = length(toCamera);
    vec3 view = toCamera / dist;

    // Wind ripples, close up only.
    vec3 n = normalize(vNormal);
    float ripple = sin(dot(vWorld.xz, vec2(0.34, 0.94)) * 7.0 + vnoise(vWorld.xz * 0.5) * 7.0);
    n = normalize(n + vec3(0.34, 0.0, 0.94) * ripple * 0.07 * smoothstep(45.0, 3.0, dist));

    // The sun is nearly level, so only slopes that lean toward it are lit.
    // The rest has the sky, and more of it from the side that is still bright.
    float toward = dot(n, uSun);
    vec2 seen = exposure(vWorld, -1, toward > -0.25);
    vec3 bright = normalize(vec3(uSun.x, 0.5, uSun.z));
    float fill = clamp(1.0 + 7.0 * (dot(n, bright) - bright.y), 0.65, 1.45);
    vec3 col = mix(SRGB(0.19, 0.085, 0.19) * fill, SRGB(1.0, 0.50, 0.23), smoothstep(-0.02, 0.4, toward) * seen.x);
    // Violet from the sky overhead.
    col += SRGB(0.30, 0.15, 0.40) * max(n.y, 0.0) * 0.10;
    // Crests burn where the light skims over them.
    float rim = pow(1.0 - max(dot(n, view), 0.0), 4.0);
    col += SRGB(1.0, 0.58, 0.28) * rim * 0.5 * smoothstep(-0.25, 0.25, toward) * seen.x;
    col *= seen.y;

    float grain = hash21(floor(vWorld.xz * 60.0));
    col *= 1.0 + (grain - 0.5) * 0.12 * smoothstep(30.0, 2.0, dist);

    // Light from the water beyond the gate, rippling as it does down there.
    vec3 glow = spill(vWorld, n);
    if (glow.g > 0.002) {
      col += SRGB(0.85, 0.72, 0.58) * glow * (0.5 + 1.6 * caustic(vWorld.xz * 0.21 + 3.0, uTime * 0.45));
    }

    gl_FragColor = vec4(distant(col, vWorld), vFade);
  }
`;

export default function Sand({
	drifts,
	uniforms,
}: {
	drifts: Drift[];
	uniforms: Record<string, THREE.IUniform>;
}) {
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

	// One disc, drawn once for every drift.
	const piles = useMemo(() => {
		const disc = new THREE.RingGeometry(0.02, 1, 48, 12).rotateX(-Math.PI / 2);
		const geometry = new THREE.InstancedBufferGeometry();
		geometry.setIndex(disc.getIndex());
		geometry.setAttribute("position", disc.getAttribute("position"));
		geometry.setAttribute(
			"aSpot",
			new THREE.InstancedBufferAttribute(
				new Float32Array(drifts.flatMap((d) => [d.x, d.z, d.reach, d.height])),
				4,
			),
		);
		geometry.instanceCount = drifts.length;
		return geometry;
	}, [drifts]);

	useLayoutEffect(
		() => () => {
			terrain.dispose();
			piles.dispose();
		},
		[terrain, piles],
	);

	const all = useMemo(
		() => ({
			...uniforms,
			uGround: { value: GROUND_Y },
			uCell: { value: TERRAIN_SIZE / TERRAIN_SEGMENTS },
			uWind: { value: WIND },
		}),
		[uniforms],
	);

	return (
		<>
			<mesh geometry={terrain} frustumCulled={false}>
				<Shader vertexShader={terrainVertex} fragmentShader={fragmentShader} uniforms={all} />
			</mesh>
			{/* Drawn before the dust, which is see-through too. */}
			<mesh geometry={piles} frustumCulled={false} renderOrder={-1}>
				<Shader vertexShader={driftVertex} fragmentShader={fragmentShader} uniforms={all} transparent />
			</mesh>
		</>
	);
}
