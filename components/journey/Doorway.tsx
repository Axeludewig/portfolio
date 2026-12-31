"use client";

import React, { useMemo } from "react";
import type { ThreeElements } from "@react-three/fiber";
import * as THREE from "three";
import { shared } from "./uniforms";
import Shader from "./Shader";

/**
 * The surface of a doorway: a window onto the next world.
 *
 * The next world is rendered first, from the very same camera, into a buffer.
 * This surface then shows the part of that buffer it covers on screen, so the
 * view through it has exact parallax and lines up pixel for pixel with what
 * the camera sees once it has passed through.
 */

const vertexShader = /* glsl */ `
  varying vec3 vPlace;
  varying vec3 vWorld;

  void main() {
    vPlace = position;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

/**
 * For a doorway that wants a surface of its own: \`beyond\` is the next world
 * as seen through this pixel, or through one a few pixels away. vPlace is
 * the fragment's position on the doorway, vWorld in the world.
 *
 * Whatever such a surface does has to die away as the camera reaches it: at
 * the crossing the picture must be the next world and nothing else.
 */
export const DOORWAY_VIEW = /* glsl */ `
  uniform sampler2D uNext;
  uniform vec2 uResolution;
  uniform float uNextReady;
  uniform vec3 uTint;

  varying vec3 vPlace;
  varying vec3 vWorld;

  vec3 beyond(vec2 shift) {
    vec2 uv = (gl_FragCoord.xy + shift) / uResolution;
    return mix(uTint, texture2D(uNext, uv).rgb, uNextReady);
  }
`;

const plainFragment = /* glsl */ `
  ${DOORWAY_VIEW}

  void main() {
    gl_FragColor = vec4(beyond(vec2(0.0)), 1.0);
  }
`;

export default function DoorwaySurface({
	tint,
	children,
	fragmentShader = plainFragment,
	uniforms: own,
	...props
}: {
	/** Stand-in colour for when the doorway is too deep in the chain to render. */
	tint: string;
	/** The geometry of the opening. */
	children: React.ReactNode;
	/** A surface of its own, built on DOORWAY_VIEW, with whatever uniforms it needs. */
	fragmentShader?: string;
	uniforms?: Record<string, THREE.IUniform>;
} & Omit<ThreeElements["mesh"], "children">) {
	const uniforms = useMemo(
		() => ({
			uNext: shared.uNext,
			uResolution: shared.uResolution,
			uNextReady: shared.uNextReady,
			uTint: { value: new THREE.Color(tint) },
			...own,
		}),
		[tint, own],
	);

	return (
		<mesh {...props}>
			{children}
			<Shader
				vertexShader={vertexShader}
				fragmentShader={fragmentShader}
				uniforms={uniforms}
			/>
		</mesh>
	);
}
