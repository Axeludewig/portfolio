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
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D uNext;
  uniform vec2 uResolution;
  uniform float uNextReady;
  uniform vec3 uTint;

  void main() {
    vec2 uv = gl_FragCoord.xy / uResolution;
    vec3 col = mix(uTint, texture2D(uNext, uv).rgb, uNextReady);
    gl_FragColor = vec4(col, 1.0);
  }
`;

export default function DoorwaySurface({
	tint,
	children,
	...props
}: {
	/** Stand-in colour for when the doorway is too deep in the chain to render. */
	tint: string;
	/** The geometry of the opening. */
	children: React.ReactNode;
} & Omit<ThreeElements["mesh"], "children">) {
	const uniforms = useMemo(
		() => ({
			uNext: shared.uNext,
			uResolution: shared.uResolution,
			uNextReady: shared.uNextReady,
			uTint: { value: new THREE.Color(tint) },
		}),
		[tint],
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
