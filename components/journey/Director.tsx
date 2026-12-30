"use client";

import React, { useEffect, useMemo, useRef } from "react";
import { createPortal, useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { NOISE } from "./glsl";
import {
	DOORWAYS,
	WORLD_COUNT,
	WORLD_LENGTH,
	clamp,
	doorwayZ,
	journey,
	travel,
	worldAt,
} from "./timeline";
import { shared } from "./uniforms";
import Threshold from "./worlds/Threshold";
import Dunes from "./worlds/Dunes";
import DeepWater from "./worlds/DeepWater";
import WhiteHall from "./worlds/WhiteHall";
import Orbit from "./worlds/Orbit";

/**
 * Moves the camera along the journey and draws it.
 *
 * Each world is its own scene. All of them share one camera, flying down -Z,
 * so "the next world" is simply the next scene drawn from the same viewpoint.
 * Every frame the worlds in view are drawn farthest first, each one only into
 * the patch of screen its doorway covers, and each showing the one drawn
 * before it through its own doorway. The world the camera is in comes last
 * and fills the screen; the result is graded and put on screen.
 *
 * Passing through a doorway is then just a change of which scene counts as
 * "current": the picture is identical on both sides of the switch.
 */

/**
 * How many worlds are drawn beyond the one the camera is in. With five
 * worlds, three reaches the end of the chain from almost anywhere, so a
 * doorway never has to fall back to a flat tint that would pop later.
 */
const MAX_DEPTH = 3;

const WORLDS = [Threshold, Dunes, DeepWater, WhiteHall, Orbit];

const gradeVertex = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const gradeFragment = /* glsl */ `
  uniform sampler2D uScene;
  uniform float uTime;
  uniform float uRush;

  varying vec2 vUv;

  ${NOISE}

  void main() {
    vec2 c = vUv - 0.5;
    vec3 col;

    if (uRush > 0.002) {
      // Streak the image outward from the centre, with red and blue pulled
      // slightly apart. Only on while rushing a doorway.
      vec3 sum = vec3(0.0);
      float jitter = hash21(gl_FragCoord.xy + fract(uTime) * 61.0);
      for (int i = 0; i < 8; i++) {
        float f = (float(i) + jitter) / 8.0;
        float s = 1.0 - uRush * 0.11 * f;
        sum.r += texture2D(uScene, 0.5 + c * (s - uRush * 0.007)).r;
        sum.g += texture2D(uScene, 0.5 + c * s).g;
        sum.b += texture2D(uScene, 0.5 + c * (s + uRush * 0.007)).b;
      }
      col = sum / 8.0;
    } else {
      col = texture2D(uScene, vUv).rgb;
    }

    // Lens falloff.
    col *= 1.0 - smoothstep(0.32, 0.86, length(c)) * 0.36;

    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>

    // Film grain, added after encoding so it is even across shadows and
    // highlights. It also hides banding in the dark gradients.
    float grain = hash21(gl_FragCoord.xy + fract(uTime * 7.31) * 173.0) - 0.5;
    float luma = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
    gl_FragColor.rgb += grain * mix(0.04, 0.016, luma);
  }
`;

/** The buffers and the final full-screen pass. */
function createRig() {
	const options = {
		depthBuffer: true,
		stencilBuffer: false,
		type: THREE.UnsignedByteType,
		// 8-bit, but stored sRGB-encoded: shaders still read and write linear
		// values, and the bits are spent where the eye can see them.
		colorSpace: THREE.SRGBColorSpace,
		generateMipmaps: false,
	};
	// One buffer per world in view, nearest first. The two the eye can study
	// are multisampled; the ones seen through two or more doorways are small
	// on screen and are not.
	const chain = Array.from(
		{ length: MAX_DEPTH + 1 },
		(_, depth) => new THREE.WebGLRenderTarget(1, 1, { ...options, samples: depth < 2 ? 4 : 0 }),
	);
	const main = chain[0];

	const grade = new THREE.ShaderMaterial({
		vertexShader: gradeVertex,
		fragmentShader: gradeFragment,
		depthTest: false,
		depthWrite: false,
		uniforms: {
			uScene: { value: main.texture },
			uTime: shared.uTime,
			uRush: { value: 0 },
		},
	});
	const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), grade);
	quad.frustumCulled = false;
	const screen = new THREE.Scene();
	screen.add(quad);
	const screenCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

	return {
		chain,
		grade,
		screen,
		screenCamera,
		resize(width: number, height: number, samples: number) {
			chain.forEach((target, depth) => {
				if (depth < 2 && target.samples !== samples) {
					target.samples = samples;
					target.dispose();
				}
				target.setSize(width, height);
			});
		},
		dispose() {
			chain.forEach((target) => target.dispose());
			grade.dispose();
			quad.geometry.dispose();
		},
	};
}

type Rig = ReturnType<typeof createRig>;

const corner = new THREE.Vector3();

/**
 * Where on screen doorway `k` is, as a pixel rectangle in a buffer of the
 * given size. Returns false when it is entirely out of view.
 */
function doorwayRect(
	k: number,
	camera: THREE.PerspectiveCamera,
	width: number,
	height: number,
	out: THREE.Vector4,
): boolean {
	const opening = DOORWAYS[k];
	const z = doorwayZ(k);
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;

	// A little wider than the opening, so its frame never shows a stale edge.
	const halfWidth = opening.halfWidth + 0.2;
	const halfHeight = opening.halfHeight + 0.2;

	for (let i = 0; i < 4; i++) {
		corner.set(
			i & 1 ? halfWidth : -halfWidth,
			opening.y + (i & 2 ? halfHeight : -halfHeight),
			z,
		);
		corner.applyMatrix4(camera.matrixWorldInverse);
		if (corner.z > -camera.near * 2) {
			// Close enough that a corner is beside or behind the camera: the
			// opening may cover anything, so take the whole screen.
			out.set(0, 0, width, height);
			return true;
		}
		corner.applyMatrix4(camera.projectionMatrix);
		minX = Math.min(minX, corner.x);
		maxX = Math.max(maxX, corner.x);
		minY = Math.min(minY, corner.y);
		maxY = Math.max(maxY, corner.y);
	}

	const pad = 2;
	const x0 = clamp(Math.floor((minX * 0.5 + 0.5) * width) - pad, 0, width);
	const x1 = clamp(Math.ceil((maxX * 0.5 + 0.5) * width) + pad, 0, width);
	const y0 = clamp(Math.floor((minY * 0.5 + 0.5) * height) - pad, 0, height);
	const y1 = clamp(Math.ceil((maxY * 0.5 + 0.5) * height) + pad, 0, height);
	if (x1 <= x0 || y1 <= y0) return false;

	out.set(x0, y0, x1 - x0, y1 - y0);
	return true;
}

/** Shrinks `rect` to the part of it inside `bounds`. False if nothing is left. */
function clip(rect: THREE.Vector4, bounds: THREE.Vector4): boolean {
	const x0 = Math.max(rect.x, bounds.x);
	const y0 = Math.max(rect.y, bounds.y);
	const x1 = Math.min(rect.x + rect.z, bounds.x + bounds.z);
	const y1 = Math.min(rect.y + rect.w, bounds.y + bounds.w);
	if (x1 <= x0 || y1 <= y0) return false;
	rect.set(x0, y0, x1 - x0, y1 - y0);
	return true;
}

export default function Director({ onReady }: { onReady: () => void }) {
	const scenes = useMemo(() => WORLDS.map(() => new THREE.Scene()), []);

	// The buffers live as long as the canvas does: made on mount, freed on
	// unmount, and written to every frame in between.
	const rigRef = useRef<Rig | null>(null);
	useEffect(() => {
		const rig = createRig();
		rigRef.current = rig;
		return () => {
			rigRef.current = null;
			rig.dispose();
		};
	}, []);

	const scratch = useRef({
		size: new THREE.Vector2(),
		rects: Array.from({ length: MAX_DEPTH + 1 }, () => new THREE.Vector4()),
		pointerX: 0,
		pointerY: 0,
		ready: false,
	});

	useFrame((state, delta) => {
		const rig = rigRef.current;
		if (!rig) return;
		const gl = state.gl;
		const camera = state.camera as THREE.PerspectiveCamera;
		const s = scratch.current;
		const dt = Math.min(delta, 0.1);
		const calm = journey.reducedMotion;
		const u = journey.u;

		shared.uTime.value += dt;
		shared.uU.value = u;
		const time = shared.uTime.value;

		// --- Camera --------------------------------------------------------

		const ease = 1 - Math.exp(-dt * 2.5);
		s.pointerX += (journey.pointerX - s.pointerX) * ease;
		s.pointerY += (journey.pointerY - s.pointerY) * ease;
		const sway = calm ? 0 : 1;

		camera.position.set(
			(s.pointerX * 0.3 + Math.sin(time * 0.23) * 0.05) * sway,
			(s.pointerY * 0.16 + Math.sin(time * 0.31) * 0.04) * sway,
			-WORLD_LENGTH * travel(u),
		);

		// 1 at a doorway, 0 mid-world.
		const phase = u - Math.floor(u) - 0.5;
		const atDoorway = Math.exp(-((phase / 0.17) ** 2));

		// Mid-world the doorway is framed off-centre to leave room for the
		// copy, and comes back to the middle as the camera flies in. On wide
		// screens the copy is beside it, so the camera looks a little to the
		// left; on tall ones the copy is below it, so the picture is shifted up
		// (a lens shift, which keeps the verticals upright).
		const midWorld = 0.5 + 0.5 * Math.cos(2 * Math.PI * u);
		const aside = midWorld * clamp((camera.aspect - 0.9) / 0.5, 0, 1);
		const lift = 0.17 * midWorld * (1 - clamp((camera.aspect - 0.75) / 0.5, 0, 1));
		camera.rotation.set(
			s.pointerY * 0.035 * sway,
			0.13 * aside - s.pointerX * 0.05 * sway,
			0,
			"YXZ",
		);
		const rush = calm ? 0 : atDoorway * clamp(Math.abs(journey.velocity) / 0.8, 0, 1);

		// Narrow screens get a wider lens so the doorways stay in frame.
		const baseFov = camera.aspect < 1 ? 50 + (1 - camera.aspect) * 26 : 50;
		const fov = baseFov + (calm ? 0 : atDoorway * 9);
		// The shift is a fraction of the frame, so the view is described in
		// units of one frame and the aspect ratio stays the canvas's own.
		const view = (camera.view ??= {
			enabled: true,
			fullWidth: 1,
			fullHeight: 1,
			offsetX: 0,
			offsetY: 0,
			width: 1,
			height: 1,
		});
		if (Math.abs(camera.fov - fov) > 0.01 || Math.abs(view.offsetY - lift) > 1e-4) {
			camera.fov = fov;
			view.offsetY = lift;
			camera.updateProjectionMatrix();
		}
		camera.updateMatrixWorld();

		// --- Buffers -------------------------------------------------------

		gl.getDrawingBufferSize(s.size);
		const width = s.size.x;
		const height = s.size.y;
		// Dense screens need less multisampling to look clean.
		rig.resize(width, height, gl.getPixelRatio() > 1.25 ? 2 : 4);

		// --- Passes --------------------------------------------------------

		const current = worldAt(u);

		// Which worlds are in view, and through which patch of screen: each
		// doorway's outline, clipped to the doorway it is seen through.
		let depth = 0;
		s.rects[0].set(0, 0, width, height);
		while (depth < MAX_DEPTH && current + depth + 1 < WORLD_COUNT) {
			const rect = s.rects[depth + 1];
			if (!doorwayRect(current + depth, camera, width, height, rect)) break;
			if (!clip(rect, s.rects[depth])) break;
			depth++;
		}

		shared.uResolution.value.set(width, height);
		shared.uPixelScale.value = height / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2));

		// Farthest first, so every doorway has its view ready when it is drawn.
		for (let d = depth; d >= 0; d--) {
			const target = rig.chain[d];
			const drawn = d < depth;
			shared.uNext.value = drawn ? rig.chain[d + 1].texture : null;
			shared.uNextReady.value = drawn ? 1 : 0;
			target.viewport.set(0, 0, width, height);
			target.scissor.copy(s.rects[d]);
			target.scissorTest = true;
			gl.setRenderTarget(target);
			gl.render(scenes[current + d], camera);
		}

		rig.grade.uniforms.uRush.value = rush;
		gl.setRenderTarget(null);
		gl.render(rig.screen, rig.screenCamera);

		if (!s.ready) {
			s.ready = true;
			onReady();
		}
	}, 1);

	return (
		<>
			{WORLDS.map((World, i) => (
				<React.Fragment key={i}>{createPortal(<World index={i} />, scenes[i])}</React.Fragment>
			))}
		</>
	);
}
