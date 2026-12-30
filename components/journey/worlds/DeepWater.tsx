"use client";

import React, { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import DoorwaySurface from "../Doorway";
import Dust from "../Dust";
import Sky from "../Sky";
import { NOISE, SOLID_VERTEX } from "../glsl";
import { seeded } from "../random";
import { DOORWAYS, WORLD_LENGTH, doorwayZ } from "../timeline";
import { shared } from "../uniforms";
import Shader from "../Shader";

/**
 * World 2 — Deep water. Far below the surface: shafts of light, basalt
 * columns rising off the seabed, and a ring of white light hanging ahead.
 */

/** Direction the light comes down from. */
const LIGHT = new THREE.Vector3(-0.28, 1, -0.3).normalize();
const SEABED_Y = -7.5;

/** The water's colour in any direction, and rippling light on surfaces. */
const WATER = /* glsl */ `
  uniform vec3 uLight;
  uniform float uTime;

  vec3 water(vec3 dir) {
    float h = dir.y;
    vec3 col = mix(SRGB(0.0, 0.035, 0.075), SRGB(0.0, 0.215, 0.29), smoothstep(-0.55, 0.12, h));
    col = mix(col, SRGB(0.10, 0.52, 0.58), smoothstep(0.08, 0.9, h));
    return col;
  }

  // Light focused by the waves above (after Dave Hoskins' water turbulence).
  float caustic(vec2 uv, float t) {
    vec2 p = mod(uv * 6.2831853, 6.2831853) - 250.0;
    vec2 i = p;
    float c = 1.0;
    const float inten = 0.005;
    for (int n = 0; n < 4; n++) {
      float tt = t * (1.0 - 3.5 / float(n + 1));
      i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
      c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / inten), p.y / (cos(i.y + tt) / inten)));
    }
    c /= 4.0;
    c = 1.17 - pow(c, 1.4);
    return pow(abs(c), 8.0);
  }
`;

const skyFragment = /* glsl */ `
  varying vec3 vDir;

  ${NOISE}
  ${WATER}

  void main() {
    vec3 dir = normalize(vDir);
    vec3 col = water(dir);

    // The surface, far overhead, restless.
    float up = max(dot(dir, uLight), 0.0);
    vec2 suv = dir.xz / max(dir.y, 0.08);
    float shimmer = fbm(suv * 1.4 + vec2(uTime * 0.07, -uTime * 0.05));
    col += SRGB(0.55, 1.0, 0.94) * pow(up, 3.0) * (0.25 + 0.75 * shimmer) * smoothstep(0.0, 0.45, dir.y) * 0.8;

    gl_FragColor = vec4(col, 1.0);
  }
`;

const seabedVertex = /* glsl */ `
  uniform float uSeabed;
  varying vec3 vWorld;

  ${NOISE}

  void main() {
    vec2 p = position.xz + cameraPosition.xz + vec2(0.0, -50.0);
    float h = (vnoise(p * 0.05) - 0.5) * 3.0 + (vnoise(p * 0.21) - 0.5) * 0.5;
    vWorld = vec3(p.x, uSeabed + h, p.y);
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  }
`;

const seabedFragment = /* glsl */ `
  varying vec3 vWorld;

  ${NOISE}
  ${WATER}

  void main() {
    vec3 toCamera = cameraPosition - vWorld;
    float dist = length(toCamera);
    vec3 view = toCamera / dist;

    float light = caustic(vWorld.xz * 0.11, uTime * 0.45);
    float sand = 0.8 + 0.2 * vnoise(vWorld.xz * 1.7);
    vec3 col = SRGB(0.03, 0.16, 0.19) * sand + SRGB(0.35, 0.85, 0.80) * light * 0.55;

    vec3 haze = water(normalize(vec3(-view.x, -0.12, -view.z)));
    gl_FragColor = vec4(mix(col, haze, 1.0 - exp(-dist * 0.022)), 1.0);
  }
`;

const basaltFragment = /* glsl */ `
  varying vec3 vWorld;

  ${NOISE}
  ${WATER}

  void main() {
    // Flat faces: these are six-sided columns.
    vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
    vec3 toCamera = cameraPosition - vWorld;
    float dist = length(toCamera);
    vec3 view = toCamera / dist;

    float facing = max(dot(n, uLight), 0.0);
    float ripple = caustic(vWorld.xz * 0.13 + vWorld.y * 0.045, uTime * 0.45);
    float grain = 0.75 + 0.25 * vnoise(vec2(vWorld.x + vWorld.z, vWorld.y * 0.4) * 2.0);

    vec3 col = SRGB(0.012, 0.055, 0.075) * grain;
    col += SRGB(0.30, 0.78, 0.76) * facing * (0.30 + ripple * 1.1) * grain;
    // Rippling light slides down the sides as well.
    col += SRGB(0.16, 0.50, 0.52) * ripple * 0.35 * (1.0 - abs(n.y));
    // A little light wraps around from the open water.
    col += SRGB(0.05, 0.30, 0.36) * (0.5 + 0.5 * n.y) * 0.18;

    vec3 haze = water(normalize(vec3(-view.x, -view.y * 0.5, -view.z)));
    gl_FragColor = vec4(mix(col, haze, 1.0 - exp(-dist * 0.022)), 1.0);
  }
`;

const shaftVertex = /* glsl */ `
  varying vec2 vUv;
  varying float vSeed;
  varying float vDepth;

  void main() {
    vUv = uv;
    mat4 m = modelMatrix * instanceMatrix;
    vec4 world = m * vec4(position, 1.0);
    vSeed = fract(sin(dot(m[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
    vec4 mv = viewMatrix * world;
    vDepth = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

const shaftFragment = /* glsl */ `
  uniform float uTime;

  varying vec2 vUv;
  varying float vSeed;
  varying float vDepth;

  ${NOISE}

  void main() {
    // Soft across its width, strongest high up, gone by the seabed.
    float across = smoothstep(0.0, 0.5, vUv.x) * smoothstep(1.0, 0.5, vUv.x);
    float along = smoothstep(0.0, 0.45, vUv.y) * (0.35 + 0.65 * vUv.y);
    float breathe = 0.55 + 0.45 * sin(uTime * (0.25 + vSeed * 0.4) + vSeed * 40.0);
    // Fade out rather than slice through the camera.
    float near = smoothstep(1.5, 9.0, vDepth) * (1.0 - smoothstep(55.0, 95.0, vDepth));
    float a = across * across * along * breathe * near;
    gl_FragColor = vec4(SRGB(0.45, 0.95, 0.90) * a * 0.12, 1.0);
  }
`;

const ringGlowVertex = /* glsl */ `
  varying vec2 vPos;

  void main() {
    vPos = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ringGlowFragment = /* glsl */ `
  uniform float uRadius;
  varying vec2 vPos;

  ${NOISE}

  void main() {
    float r = length(vPos);
    float d = abs(r - uRadius);
    float glow = exp(-d * 3.2) * 0.42 + exp(-d * 0.7) * 0.10;
    // Nothing over the opening itself.
    glow *= smoothstep(uRadius - 0.02, uRadius + 0.05, r);
    gl_FragColor = vec4(SRGB(0.72, 1.0, 0.97) * glow, 1.0);
  }
`;

const snowDrift = /* glsl */ `
  vec3 drift(vec3 p, float seed) {
    float t = uTime * 0.1;
    return vec3(
      sin(t * 1.3 + seed * 37.0) * 0.7 + t * 0.6,
      -t * (0.4 + seed * 0.8),
      cos(t + seed * 29.0) * 0.7
    );
  }
`;

const snowFragment = /* glsl */ `
  varying vec3 vWorld;
  varying float vSeed;
  varying float vDist;

  void main() {
    float r = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.0, r);
    float fade = smoothstep(0.4, 2.5, vDist) * (1.0 - smoothstep(14.0, 26.0, vDist));
    gl_FragColor = vec4(vec3(0.40, 0.85, 0.82) * a * a * fade * (0.15 + 0.5 * vSeed), 1.0);
  }
`;

const SHAFT_COUNT = 44;
const CLUSTER_COUNT = 18;
const MAX_COLUMNS = CLUSTER_COUNT * 9;
const SNOW_RANGE: [number, number, number] = [28, 18, 44];

/** Slanted sheets of light falling from the surface. */
function Shafts({ entryZ, uniforms }: { entryZ: number; uniforms: Record<string, THREE.IUniform> }) {
	const ref = useRef<THREE.InstancedMesh>(null);

	useLayoutEffect(() => {
		const mesh = ref.current;
		if (!mesh) return;
		const random = seeded(3);
		const dummy = new THREE.Object3D();
		for (let i = 0; i < SHAFT_COUNT; i++) {
			const x = (random() - 0.5) * 70;
			dummy.position.set(x, 22, entryZ - 4 - random() * (WORLD_LENGTH * 2.4));
			// Parallel, as light from one sun is, and tilted the way it falls.
			dummy.rotation.set(0, 0, -0.3 + (random() - 0.5) * 0.06);
			dummy.scale.set(2.5 + random() * 7, 70, 1);
			dummy.updateMatrix();
			mesh.setMatrixAt(i, dummy.matrix);
		}
		mesh.instanceMatrix.needsUpdate = true;
	}, [entryZ]);

	return (
		<instancedMesh ref={ref} args={[undefined, undefined, SHAFT_COUNT]} frustumCulled={false}>
			<planeGeometry args={[1, 1]} />
			<Shader
				vertexShader={shaftVertex}
				fragmentShader={shaftFragment}
				uniforms={uniforms}
				transparent
				depthWrite={false}
				blending={THREE.AdditiveBlending}
				side={THREE.DoubleSide}
			/>
		</instancedMesh>
	);
}

/** Clusters of six-sided basalt columns, tallest in the middle. */
function Basalt({ entryZ, uniforms }: { entryZ: number; uniforms: Record<string, THREE.IUniform> }) {
	const ref = useRef<THREE.InstancedMesh>(null);

	useLayoutEffect(() => {
		const mesh = ref.current;
		if (!mesh) return;
		const random = seeded(5);
		const dummy = new THREE.Object3D();
		let i = 0;
		for (let c = 0; c < CLUSTER_COUNT; c++) {
			const side = c % 2 === 0 ? -1 : 1;
			const cx = side * (9.5 + random() * 17);
			const cz = entryZ - 3 - (c / CLUSTER_COUNT) * (WORLD_LENGTH * 2.1) - random() * 4;
			const radius = 0.75 + random() * 0.7;
			const peak = 7 + random() * 16;
			const columns = 5 + Math.floor(random() * 5);
			for (let k = 0; k < columns; k++) {
				// Packed like honeycomb around the tallest column.
				const angle = (k / 6) * Math.PI * 2 + c;
				const reach = k === 0 ? 0 : radius * 1.75 * (k > 6 ? 2 : 1);
				const height = peak * (k === 0 ? 1 : 0.35 + random() * 0.55);
				dummy.position.set(
					cx + Math.cos(angle) * reach,
					SEABED_Y - 2 + height / 2,
					cz + Math.sin(angle) * reach,
				);
				dummy.rotation.set(0, Math.PI / 6, 0);
				dummy.scale.set(radius, height, radius);
				dummy.updateMatrix();
				mesh.setMatrixAt(i++, dummy.matrix);
			}
		}
		mesh.count = i;
		mesh.instanceMatrix.needsUpdate = true;
	}, [entryZ]);

	return (
		<instancedMesh ref={ref} args={[undefined, undefined, MAX_COLUMNS]} frustumCulled={false}>
			<cylinderGeometry args={[1, 1, 1, 6, 1]} />
			<Shader vertexShader={SOLID_VERTEX} fragmentShader={basaltFragment} uniforms={uniforms} />
		</instancedMesh>
	);
}

export default function DeepWater({ index }: { index: number }) {
	const ring = DOORWAYS[index];
	const z = doorwayZ(index);
	const entryZ = doorwayZ(index - 1);

	const uniforms = useMemo(
		() => ({
			uTime: shared.uTime,
			uLight: { value: LIGHT },
			uSeabed: { value: SEABED_Y },
			uRadius: { value: ring.halfWidth },
		}),
		[ring],
	);

	const seabed = useMemo(() => new THREE.PlaneGeometry(240, 240, 90, 90).rotateX(-Math.PI / 2), []);
	useLayoutEffect(() => () => seabed.dispose(), [seabed]);

	return (
		<>
			<Sky fragmentShader={skyFragment} uniforms={uniforms} />

			<mesh geometry={seabed} frustumCulled={false}>
				<Shader
					vertexShader={seabedVertex}
					fragmentShader={seabedFragment}
					uniforms={uniforms}
				/>
			</mesh>

			<Basalt entryZ={entryZ} uniforms={uniforms} />
			<Shafts entryZ={entryZ} uniforms={uniforms} />

			{/* A thin ring of light, its glow in the water, and the opening. */}
			<group position={[0, ring.y, z]}>
				<mesh>
					<torusGeometry args={[ring.halfWidth + 0.05, 0.05, 12, 96]} />
					<meshBasicMaterial color={[1.0, 1.0, 0.98]} />
				</mesh>
				<DoorwaySurface tint="#f1efe9">
					<circleGeometry args={[ring.halfWidth + 0.03, 96]} />
				</DoorwaySurface>
				<mesh position={[0, 0, 0.05]}>
					<planeGeometry args={[22, 22]} />
					<Shader
						vertexShader={ringGlowVertex}
						fragmentShader={ringGlowFragment}
						uniforms={uniforms}
						transparent
						depthWrite={false}
						blending={THREE.AdditiveBlending}
					/>
				</mesh>
			</group>

			<Dust
				count={1100}
				range={SNOW_RANGE}
				size={0.035}
				seed={41}
				drift={snowDrift}
				fragmentShader={snowFragment}
				uniforms={uniforms}
			/>
		</>
	);
}
