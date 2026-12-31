"use client";

import React, { useMemo } from "react";
import * as THREE from "three";
import Shader from "../../Shader";
import { NOISE } from "../../glsl";
import { seeded } from "../../random";
import { shared } from "../../uniforms";

/**
 * Motes of light that the water beyond the gate lets go of. Each leaves the
 * rim, drifts out over the sand, slowing and rising, and goes out; then it
 * starts again from somewhere else on the rim.
 */

const COUNT = 120;

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelScale;
  uniform vec3 uCentre;
  uniform float uRim;

  // x: where on the rim it starts; y: how many seconds it lasts; z: a number
  // of its own; w: how big it is.
  attribute vec4 aMote;

  varying float vGlow;

  void main() {
    float age = uTime / aMote.y + aMote.z;
    float life = fract(age);
    // Each time round it leaves from a different place.
    float angle = aMote.x + floor(age) * 2.399963;
    float away = 1.0 - exp(-life * 2.4);
    float radius = uRim * (1.0 - 0.14 * away * fract(aMote.z * 7.31));
    vec3 p = uCentre + vec3(
      cos(angle) * radius,
      sin(angle) * radius,
      0.05 + away * (0.8 + 2.6 * fract(aMote.z * 3.71))
    );
    p.x += sin(uTime * 0.7 + aMote.z * 50.0) * 0.10 * life;
    p.y += life * life * (0.3 + 0.6 * fract(aMote.z * 11.3));

    vec4 mv = viewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;

    // It comes up at once and goes out slowly. None is left alight when the
    // camera reaches the gate, where one world gives way to the next.
    float apart = smoothstep(1.0, 6.0, cameraPosition.z - uCentre.z);
    vGlow = smoothstep(0.0, 0.06, life) * (1.0 - life) * (1.0 - life) * apart;
    gl_PointSize = aMote.w * uPixelScale / max(-mv.z, 0.1);
  }
`;

const fragmentShader = /* glsl */ `
  ${NOISE}

  varying float vGlow;

  void main() {
    float a = max(1.0 - length(gl_PointCoord - 0.5) * 2.0, 0.0);
    gl_FragColor = vec4(SRGB(0.45, 1.0, 0.96) * (a * a * 0.5 + pow(a, 8.0)) * vGlow, 1.0);
  }
`;

export default function Motes({
	centre,
	rim,
}: {
	/** Middle of the gate's opening. */
	centre: THREE.Vector3;
	/** Its radius. */
	rim: number;
}) {
	const [positions, motes] = useMemo(() => {
		const random = seeded(47);
		const motes = new Float32Array(COUNT * 4);
		for (let i = 0; i < COUNT; i++) {
			motes[i * 4] = random() * Math.PI * 2;
			motes[i * 4 + 1] = 5 + random() * 7;
			motes[i * 4 + 2] = random();
			motes[i * 4 + 3] = 0.05 + random() * 0.06;
		}
		// Where each one is is worked out in the shader.
		return [new Float32Array(COUNT * 3), motes];
	}, []);

	const uniforms = useMemo(
		() => ({
			uTime: shared.uTime,
			uPixelScale: shared.uPixelScale,
			uCentre: { value: centre },
			uRim: { value: rim },
		}),
		[centre, rim],
	);

	return (
		<points frustumCulled={false}>
			<bufferGeometry>
				<bufferAttribute attach="attributes-position" args={[positions, 3]} />
				<bufferAttribute attach="attributes-aMote" args={[motes, 4]} />
			</bufferGeometry>
			<Shader
				vertexShader={vertexShader}
				fragmentShader={fragmentShader}
				uniforms={uniforms}
				transparent
				depthWrite={false}
				blending={THREE.AdditiveBlending}
			/>
		</points>
	);
}
