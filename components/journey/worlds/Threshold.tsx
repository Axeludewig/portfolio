"use client";

import React, { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import DoorwaySurface from "../Doorway";
import Dust from "../Dust";
import Sky from "../Sky";
import { NOISE, SOLID_VERTEX } from "../glsl";
import { DOORWAYS, GROUND_Y, doorwayZ } from "../timeline";
import { shared } from "../uniforms";
import Shader from "../Shader";

/**
 * World 0 — Threshold. A dark hall of columns and, far ahead, a door of
 * light. Everything that can be seen is lit by that door.
 */

const GLOW = "#ffad6b";

const skyFragment = /* glsl */ `
  uniform vec3 uGlow;
  varying vec3 vDir;

  ${NOISE}

  void main() {
    vec3 dir = normalize(vDir);
    vec3 col = SRGB(0.010, 0.012, 0.024);
    // The door's light, scattered by the air in front of it.
    float ahead = max(dot(dir, normalize(vec3(0.0, 0.03, -1.0))), 0.0);
    col += uGlow * (pow(ahead, 5.0) * 0.022 + pow(ahead, 60.0) * 0.07);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const floorVertex = /* glsl */ `
  uniform float uGround;
  varying vec3 vWorld;

  void main() {
    // The slab slides along under the camera; the pattern on it is taken
    // from world position, so it stays put.
    vWorld = vec3(position.x + cameraPosition.x, uGround, position.z + cameraPosition.z);
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  }
`;

const floorFragment = /* glsl */ `
  uniform vec3 uDoor;
  uniform vec2 uDoorSize;
  uniform vec3 uGlow;

  varying vec3 vWorld;

  ${NOISE}

  void main() {
    vec3 toCamera = cameraPosition - vWorld;
    float dist = length(toCamera);
    vec3 view = -toCamera / dist;

    // Polished stone slabs: each a hair out of level, with joints between.
    vec2 slab = vWorld.xz / 3.2;
    vec2 cell = floor(slab);
    vec2 f = fract(slab);
    float seam = smoothstep(0.0, 0.014, min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)));
    vec3 n = normalize(vec3(
      (hash21(cell) - 0.5) * 0.014 + (vnoise(vWorld.xz * 2.2) - 0.5) * 0.022,
      1.0,
      (hash21(cell + 7.3) - 0.5) * 0.014 + (vnoise(vWorld.xz * 2.2 + 31.0) - 0.5) * 0.022
    ));

    vec3 col = SRGB(0.016, 0.017, 0.026) * (0.6 + 0.4 * seam);

    // The door mirrored in the floor: follow the reflected ray to the door's
    // plane and see whether it lands inside the opening.
    vec3 r = reflect(view, n);
    float t = (uDoor.z - vWorld.z) / min(r.z, -1e-4);
    vec3 hit = vWorld + r * t;
    float blur = 0.04 + 0.006 * t;
    vec2 q = abs(hit.xy - uDoor.xy) - uDoorSize;
    float mirror = (1.0 - smoothstep(-blur, blur, q.x)) * (1.0 - smoothstep(-blur * 3.0, blur * 3.0, q.y));
    mirror *= step(uDoor.z, vWorld.z);
    float fresnel = 0.05 + 0.95 * pow(1.0 - max(dot(-view, n), 0.0), 4.0);
    col += uGlow * mirror * fresnel * 1.5 * seam;

    // Light spilled on the stone in front of the door.
    vec2 fromDoor = vWorld.xz - uDoor.xz;
    float spill = exp(-length(fromDoor * vec2(1.6, 0.55)) * 0.42) * smoothstep(-0.2, 0.6, fromDoor.y);
    col += uGlow * spill * 0.16 * (0.75 + 0.25 * vnoise(vWorld.xz * 9.0)) * (0.5 + 0.5 * seam);

    col *= exp(-dist * 0.016);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const columnFragment = /* glsl */ `
  uniform vec3 uDoor;
  uniform vec3 uGlow;

  varying vec3 vWorld;
  varying vec3 vNormal;

  ${NOISE}

  void main() {
    vec3 n = normalize(vNormal);
    vec3 toDoor = uDoor - vWorld;
    float d = length(toDoor);

    // Fluting: shallow grooves running the height of the shaft.
    float around = atan(n.z, n.x);
    float flute = cos(around * 22.0);
    n = normalize(n + vec3(-sin(around), 0.0, cos(around)) * flute * 0.22);

    float facing = max(dot(n, toDoor / d), 0.0);
    // Only the camera's side of the door is lit by it.
    float lit = smoothstep(-1.0, 2.5, vWorld.z - uDoor.z);
    float grain = 0.85 + 0.15 * vnoise(vec2(around * 3.0, vWorld.y * 1.5));

    vec3 col = SRGB(0.012, 0.013, 0.022);
    col += uGlow * facing * lit * grain * 11.0 / (6.0 + d * d);

    // Lost in the dark overhead, and in the distance.
    col *= 1.0 - smoothstep(2.0, 12.0, vWorld.y) * 0.94;
    col *= exp(-length(cameraPosition - vWorld) * 0.012);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const haloVertex = /* glsl */ `
  varying vec3 vWorld;

  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const haloFragment = /* glsl */ `
  uniform vec3 uDoor;
  uniform vec2 uDoorSize;
  uniform vec3 uGlow;

  varying vec3 vWorld;

  void main() {
    // Distance from the edge of the opening.
    vec2 q = abs(vWorld.xy - uDoor.xy) - uDoorSize;
    float outside = length(max(q, 0.0));
    float inside = min(max(q.x, q.y), 0.0);
    float glow = 0.05 / (1.0 + outside * outside * 0.45) + exp(-outside * 4.5) * 0.5;
    // Nothing over the opening itself: that is the next world.
    glow *= step(0.0, inside + outside);
    gl_FragColor = vec4(uGlow * glow, 1.0);
  }
`;

const dustDrift = /* glsl */ `
  vec3 drift(vec3 p, float seed) {
    float t = uTime * 0.12;
    return vec3(
      sin(t + seed * 31.0) * 0.8,
      t * (0.3 + seed) + sin(t * 1.7 + seed * 17.0) * 0.3,
      cos(t * 0.8 + seed * 23.0) * 0.8
    );
  }
`;

const dustFragment = /* glsl */ `
  uniform vec3 uDoor;
  uniform vec3 uGlow;

  varying vec3 vWorld;
  varying float vSeed;
  varying float vDist;

  void main() {
    float r = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.0, r);
    a *= a;

    float d = length(uDoor - vWorld);
    float lit = smoothstep(-0.5, 1.5, vWorld.z - uDoor.z) * 2.2 / (1.0 + d * d * 0.02);
    vec3 col = uGlow * lit + vec3(0.012, 0.016, 0.03);

    float fade = smoothstep(0.4, 2.5, vDist) * (1.0 - smoothstep(16.0, 28.0, vDist));
    gl_FragColor = vec4(col * a * fade * (0.4 + 0.6 * vSeed), 1.0);
  }
`;

const DUST_RANGE: [number, number, number] = [26, 14, 44];

const COLUMN_ROWS = [-16, -7, 7, 16];
const COLUMN_SPACING = 6;
const COLUMNS_PER_ROW = 14;
/** Tall enough that no column's top is ever in frame. */
const COLUMN_HEIGHT = 60;

function Columns({ doorZ, uniforms }: { doorZ: number; uniforms: Record<string, THREE.IUniform> }) {
	const ref = useRef<THREE.InstancedMesh>(null);

	useLayoutEffect(() => {
		const mesh = ref.current;
		if (!mesh) return;
		const matrix = new THREE.Matrix4();
		let i = 0;
		for (const x of COLUMN_ROWS) {
			for (let n = 0; n < COLUMNS_PER_ROW; n++) {
				// Centred on the door so a pair of columns always flanks it.
				const z = doorZ + COLUMN_SPACING / 2 + (2 - n) * COLUMN_SPACING;
				matrix.makeTranslation(x, GROUND_Y + COLUMN_HEIGHT / 2, z);
				mesh.setMatrixAt(i++, matrix);
			}
		}
		mesh.instanceMatrix.needsUpdate = true;
	}, [doorZ]);

	return (
		<instancedMesh
			ref={ref}
			args={[undefined, undefined, COLUMN_ROWS.length * COLUMNS_PER_ROW]}
			frustumCulled={false}
		>
			<cylinderGeometry args={[0.85, 0.85, COLUMN_HEIGHT, 40, 1, true]} />
			<Shader
				vertexShader={SOLID_VERTEX}
				fragmentShader={columnFragment}
				uniforms={uniforms}
			/>
		</instancedMesh>
	);
}

export default function Threshold({ index }: { index: number }) {
	const door = DOORWAYS[index];
	const z = doorwayZ(index);

	const uniforms = useMemo(
		() => ({
			uTime: shared.uTime,
			uGround: { value: GROUND_Y },
			uDoor: { value: new THREE.Vector3(0, door.y, z) },
			uDoorSize: { value: new THREE.Vector2(door.halfWidth, door.halfHeight) },
			uGlow: { value: new THREE.Color(GLOW) },
		}),
		[door, z],
	);

	const floor = useMemo(() => new THREE.PlaneGeometry(220, 220).rotateX(-Math.PI / 2), []);
	useLayoutEffect(() => () => floor.dispose(), [floor]);

	const frame = 0.07;
	const frameColor: [number, number, number] = [1.0, 0.86, 0.66];

	return (
		<>
			<Sky fragmentShader={skyFragment} uniforms={uniforms} />

			<mesh geometry={floor} frustumCulled={false}>
				<Shader
					vertexShader={floorVertex}
					fragmentShader={floorFragment}
					uniforms={uniforms}
				/>
			</mesh>

			<Columns doorZ={z} uniforms={uniforms} />

			{/* The door: a bright frame, the opening, and the glow around it. */}
			<group position={[0, door.y, z]}>
				<DoorwaySurface tint="#ff9a4f">
					<planeGeometry args={[door.halfWidth * 2, door.halfHeight * 2]} />
				</DoorwaySurface>
				{[-1, 1].map((side) => (
					<mesh key={side} position={[side * (door.halfWidth + frame / 2), frame / 2, 0]}>
						<boxGeometry args={[frame, door.halfHeight * 2 + frame, frame]} />
						<meshBasicMaterial color={frameColor} />
					</mesh>
				))}
				<mesh position={[0, door.halfHeight + frame / 2, 0]}>
					<boxGeometry args={[door.halfWidth * 2, frame, frame]} />
					<meshBasicMaterial color={frameColor} />
				</mesh>
				<mesh position={[0, 0, 0.06]}>
					<planeGeometry args={[26, 26]} />
					<Shader
						vertexShader={haloVertex}
						fragmentShader={haloFragment}
						uniforms={uniforms}
						transparent
						depthWrite={false}
						blending={THREE.AdditiveBlending}
					/>
				</mesh>
			</group>

			<Dust
				count={900}
				range={DUST_RANGE}
				size={0.035}
				seed={11}
				drift={dustDrift}
				fragmentShader={dustFragment}
				uniforms={uniforms}
			/>
		</>
	);
}
