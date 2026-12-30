"use client";

import React, { useMemo } from "react";
import * as THREE from "three";
import { DUST_VERTEX_MAIN } from "./glsl";
import { seeded } from "./random";
import { shared } from "./uniforms";
import Shader from "./Shader";

/**
 * Drifting particles in a box that wraps around the camera. Each world brings
 * its own motion (`drift`, a GLSL function) and its own look (the fragment
 * shader, which receives vWorld, vSeed and vDist).
 */
export default function Dust({
	count,
	range,
	size,
	seed,
	drift,
	fragmentShader,
	uniforms,
	blending = THREE.AdditiveBlending,
}: {
	count: number;
	/** Size of the wrapping box, in world units. */
	range: [number, number, number];
	/** Diameter of an average particle, in world units. */
	size: number;
	seed: number;
	/** GLSL: vec3 drift(vec3 p, float seed) */
	drift: string;
	fragmentShader: string;
	uniforms?: Record<string, THREE.IUniform>;
	blending?: THREE.Blending;
}) {
	const [positions, seeds] = useMemo(() => {
		const random = seeded(seed);
		const positions = new Float32Array(count * 3);
		const seeds = new Float32Array(count);
		for (let i = 0; i < count; i++) {
			positions[i * 3] = random() * range[0];
			positions[i * 3 + 1] = random() * range[1];
			positions[i * 3 + 2] = random() * range[2];
			seeds[i] = random();
		}
		return [positions, seeds];
	}, [count, range, seed]);

	const vertexShader = useMemo(
		() => /* glsl */ `
      uniform vec3 uRange;
      uniform float uTime;
      uniform float uSize;
      uniform float uPixelScale;

      attribute float aSeed;

      varying vec3 vWorld;
      varying float vSeed;
      varying float vDist;

      ${drift}
      ${DUST_VERTEX_MAIN}
    `,
		[drift],
	);

	const allUniforms = useMemo(
		() => ({
			uRange: { value: new THREE.Vector3(...range) },
			uTime: shared.uTime,
			uSize: { value: size },
			uPixelScale: shared.uPixelScale,
			...uniforms,
		}),
		[range, size, uniforms],
	);

	return (
		<points frustumCulled={false}>
			<bufferGeometry>
				<bufferAttribute attach="attributes-position" args={[positions, 3]} />
				<bufferAttribute attach="attributes-aSeed" args={[seeds, 1]} />
			</bufferGeometry>
			<Shader
				vertexShader={vertexShader}
				fragmentShader={fragmentShader}
				uniforms={allUniforms}
				transparent
				depthWrite={false}
				blending={blending}
			/>
		</points>
	);
}
