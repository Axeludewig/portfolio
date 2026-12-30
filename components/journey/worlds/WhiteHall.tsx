"use client";

import React, { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import DoorwaySurface from "../Doorway";
import Sky from "../Sky";
import { NOISE, SOLID_VERTEX } from "../glsl";
import { DOORWAYS, GROUND_Y, doorwayZ } from "../timeline";
import Shader from "../Shader";

/**
 * World 3 — White hall. An endless cloister in full daylight: white arcades,
 * a polished floor, sun falling through the arches. At the far end hangs a
 * black disc.
 */

/** Direction to the sun: off to the right, fairly high. */
const SUN = new THREE.Vector3(1, 0.62, -0.25).normalize();

/** One bay of arcade: a slab of wall with an arched opening. */
const BAY = 6;
const WALL_HEIGHT = 14;
const WALL_THICKNESS = 0.9;
const ARCH_HALF_WIDTH = 2.3;
const ARCH_SPRING = 7.5;

/** X of the inner face of each wall. Two arcades either side of the path. */
const WALLS = [-13 - WALL_THICKNESS, -5 - WALL_THICKNESS, 5, 13];
const BAYS_PER_WALL = 19;

/**
 * The hall's light. `sunlight(p)` follows a ray from p toward the sun and
 * checks, at each wall on the way, whether it passes through an arch: that is
 * what lays the arched patches of sun across the floor and the far wall.
 */
const HALL = /* glsl */ `
  uniform vec3 uSun;
  uniform float uGround;
  uniform float uStart;

  const float BAY = ${BAY.toFixed(1)};
  const float WALL_HEIGHT = ${WALL_HEIGHT.toFixed(1)};
  const float ARCH_HALF_WIDTH = ${ARCH_HALF_WIDTH.toFixed(2)};
  const float ARCH_SPRING = ${ARCH_SPRING.toFixed(2)};
  const float HALF_THICKNESS = ${(WALL_THICKNESS / 2).toFixed(3)};

  vec3 daylight(vec3 dir) {
    vec3 col = mix(SRGB(0.82, 0.85, 0.92), SRGB(1.0, 0.992, 0.975), smoothstep(-0.6, 0.75, dot(dir, uSun)));
    return mix(col, SRGB(0.955, 0.958, 0.968), 0.3);
  }

  float throughWall(vec3 p, float wallX) {
    float t = (wallX - p.x) / uSun.x;
    // The wall is behind p, or p is part of it.
    if (t <= 0.0 || abs(p.x - wallX) < HALF_THICKNESS + 0.02) return 1.0;
    vec3 q = p + uSun * t;
    float along = mod(uStart - q.z, BAY) - BAY * 0.5;
    float y = q.y - uGround;
    float d = y < ARCH_SPRING
      ? abs(along) - ARCH_HALF_WIDTH
      : length(vec2(along, y - ARCH_SPRING)) - ARCH_HALF_WIDTH;
    // The shadow's edge softens with distance from the wall that casts it.
    float soft = 0.03 + 0.014 * t;
    float open = 1.0 - smoothstep(-soft, soft, d);
    float over = smoothstep(WALL_HEIGHT - soft, WALL_HEIGHT + soft, y);
    return max(open, over);
  }

  float sunlight(vec3 p) {
    float lit = 1.0;
    ${WALLS.map((x) => `lit *= throughWall(p, ${(x + WALL_THICKNESS / 2).toFixed(3)});`).join("\n    ")}
    return lit;
  }

  vec3 shade(vec3 p, vec3 n) {
    float direct = max(dot(n, uSun), 0.0) * sunlight(p);
    // In shadow, cool light from the open sky, strongest from above.
    vec3 col = SRGB(0.68, 0.715, 0.80) * (0.82 + 0.18 * n.y);
    return mix(col, SRGB(1.0, 0.985, 0.95), smoothstep(0.0, 0.45, direct));
  }

  vec3 fogged(vec3 col, vec3 world) {
    vec3 toCamera = cameraPosition - world;
    float dist = length(toCamera);
    return mix(col, daylight(-toCamera / dist), 1.0 - exp(-dist * 0.017));
  }
`;

const skyFragment = /* glsl */ `
  varying vec3 vDir;

  ${NOISE}
  ${HALL}

  void main() {
    gl_FragColor = vec4(daylight(normalize(vDir)), 1.0);
  }
`;

const wallFragment = /* glsl */ `
  uniform float uMirror;

  varying vec3 vWorld;
  varying vec3 vNormal;

  ${NOISE}
  ${HALL}

  void main() {
    vec3 p = vWorld;
    vec3 n = normalize(vNormal);
    // The copy under the floor is the reflection: light it as the real wall.
    if (uMirror > 0.5) {
      p.y = 2.0 * uGround - p.y;
      n.y = -n.y;
    }
    gl_FragColor = vec4(fogged(shade(p, n), vWorld), 1.0);
  }
`;

const floorVertex = /* glsl */ `
  uniform float uGround;
  varying vec3 vWorld;

  void main() {
    vWorld = vec3(position.x + cameraPosition.x, uGround, position.z + cameraPosition.z - 60.0);
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  }
`;

const floorFragment = /* glsl */ `
  varying vec3 vWorld;

  ${NOISE}
  ${HALL}

  void main() {
    vec3 toCamera = cameraPosition - vWorld;
    float dist = length(toCamera);
    vec3 view = toCamera / dist;

    vec3 col = shade(vWorld, vec3(0.0, 1.0, 0.0));

    // Large stone tiles, barely there.
    vec2 f = fract(vWorld.xz / 2.5);
    float seam = 1.0 - smoothstep(0.0, 0.012, min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)));
    col *= 1.0 - seam * 0.07 * smoothstep(40.0, 5.0, dist);

    col = fogged(col, vWorld);

    // Polished: the lower the angle of view, the more it mirrors.
    float fresnel = pow(1.0 - max(view.y, 0.0), 3.0);
    gl_FragColor = vec4(col, mix(0.90, 0.52, fresnel));
  }
`;

const auraVertex = /* glsl */ `
  varying vec2 vPos;

  void main() {
    vPos = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const auraFragment = /* glsl */ `
  uniform float uRadius;
  varying vec2 vPos;

  void main() {
    // The disc drinks the light around it.
    float d = max(length(vPos) - uRadius, 0.0);
    float a = exp(-d * 1.1) * 0.30 + exp(-d * 7.0) * 0.35;
    gl_FragColor = vec4(vec3(0.02, 0.025, 0.04), a);
  }
`;

function bayGeometry(): THREE.BufferGeometry {
	const centre = BAY / 2;
	const shape = new THREE.Shape();
	shape.moveTo(0, 0);
	shape.lineTo(centre - ARCH_HALF_WIDTH, 0);
	shape.lineTo(centre - ARCH_HALF_WIDTH, ARCH_SPRING);
	shape.absarc(centre, ARCH_SPRING, ARCH_HALF_WIDTH, Math.PI, 0, true);
	shape.lineTo(centre + ARCH_HALF_WIDTH, 0);
	shape.lineTo(BAY, 0);
	shape.lineTo(BAY, WALL_HEIGHT);
	shape.lineTo(0, WALL_HEIGHT);
	shape.closePath();

	const geometry = new THREE.ExtrudeGeometry(shape, {
		depth: WALL_THICKNESS,
		bevelEnabled: false,
		curveSegments: 28,
	});
	// Stand the bay along the path: its length down -Z, its thickness along +X.
	geometry.rotateY(Math.PI / 2);
	return geometry;
}

function Arcades({
	startZ,
	mirror,
	geometry,
	uniforms,
}: {
	startZ: number;
	mirror: boolean;
	geometry: THREE.BufferGeometry;
	uniforms: Record<string, THREE.IUniform>;
}) {
	const ref = useRef<THREE.InstancedMesh>(null);

	useLayoutEffect(() => {
		const mesh = ref.current;
		if (!mesh) return;
		const matrix = new THREE.Matrix4();
		let i = 0;
		for (const x of WALLS) {
			for (let n = 0; n < BAYS_PER_WALL; n++) {
				matrix.makeTranslation(x, GROUND_Y, startZ - n * BAY);
				mesh.setMatrixAt(i++, matrix);
			}
		}
		mesh.instanceMatrix.needsUpdate = true;
	}, [startZ]);

	const ownUniforms = useMemo(
		() => ({ ...uniforms, uMirror: { value: mirror ? 1 : 0 } }),
		[uniforms, mirror],
	);

	return (
		<instancedMesh
			ref={ref}
			args={[undefined, undefined, WALLS.length * BAYS_PER_WALL]}
			geometry={geometry}
			frustumCulled={false}
			// The reflection: the same walls, flipped through the floor.
			position={mirror ? [0, 2 * GROUND_Y, 0] : [0, 0, 0]}
			scale={mirror ? [1, -1, 1] : [1, 1, 1]}
		>
			<Shader
				vertexShader={SOLID_VERTEX}
				fragmentShader={wallFragment}
				uniforms={ownUniforms}
			/>
		</instancedMesh>
	);
}

export default function WhiteHall({ index }: { index: number }) {
	const disc = DOORWAYS[index];
	const z = doorwayZ(index);
	const entryZ = doorwayZ(index - 1);

	const uniforms = useMemo(
		() => ({
			uSun: { value: SUN },
			uGround: { value: GROUND_Y },
			uStart: { value: entryZ },
			uRadius: { value: disc.halfWidth },
		}),
		[entryZ, disc],
	);

	const bay = useMemo(() => bayGeometry(), []);
	const floor = useMemo(() => new THREE.PlaneGeometry(260, 260).rotateX(-Math.PI / 2), []);
	useLayoutEffect(
		() => () => {
			bay.dispose();
			floor.dispose();
		},
		[bay, floor],
	);

	return (
		<>
			<Sky fragmentShader={skyFragment} uniforms={uniforms} />

			<Arcades startZ={entryZ} mirror={false} geometry={bay} uniforms={uniforms} />
			<Arcades startZ={entryZ} mirror geometry={bay} uniforms={uniforms} />

			{/* The disc, the shadow it throws on the air, and its reflection. */}
			<group position={[0, disc.y, z]}>
				<DoorwaySurface tint="#03040a">
					<circleGeometry args={[disc.halfWidth, 96]} />
				</DoorwaySurface>
				<mesh position={[0, 0, 0.04]}>
					<ringGeometry args={[disc.halfWidth, 12, 96, 1]} />
					<Shader
						vertexShader={auraVertex}
						fragmentShader={auraFragment}
						uniforms={uniforms}
						transparent
						depthWrite={false}
					/>
				</mesh>
			</group>
			<mesh position={[0, 2 * GROUND_Y - disc.y, z]}>
				<circleGeometry args={[disc.halfWidth, 96]} />
				<meshBasicMaterial color="#03040a" />
			</mesh>

			{/* Drawn last, over the mirrored walls, so they read as a reflection. */}
			<mesh geometry={floor} frustumCulled={false} renderOrder={10}>
				<Shader
					vertexShader={floorVertex}
					fragmentShader={floorFragment}
					uniforms={uniforms}
					transparent
					depthWrite={false}
				/>
			</mesh>
		</>
	);
}
