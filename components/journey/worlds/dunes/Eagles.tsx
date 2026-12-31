"use client";

import React, { useLayoutEffect, useMemo } from "react";
import * as THREE from "three";
import Shader from "../../Shader";
import { NOISE } from "../../glsl";
import { DUSK } from "./glsl";

/**
 * Eagles on the evening air. One model, drawn once per bird; each turns a
 * slow circle of its own, banked into it, gliding with its wingtips spread
 * and taking a few heavy beats now and then. All of the motion is in the
 * vertex shader, driven by the clock.
 */

/**
 * Each bird's circle: [x, height, z of its middle (z measured from the gate),
 * radius, seconds per turn (negative turns the other way), where on the
 * circle it starts (0..1), size].
 */
const FLIGHTS: [number, number, number, number, number, number, number][] = [
	// Three sharing a thermal, well beyond the gate.
	[6, 15, -44, 11, 27, 0.0, 1.25],
	[4, 18.5, -46, 15, -33, 0.35, 1.15],
	[2, 12.5, -39, 7.5, 21, 0.7, 1.2],
	// One over the dunes to the left, one out toward the sun.
	[-33, 12, -10, 17, -29, 0.2, 1.3],
	[40, 9.5, -32, 22, 36, 0.55, 1.3],
	// One low over the avenue, close enough to see its feathers.
	[-21, 7.6, 15, 26, 40, 0.85, 1.35],
	// Two a long way off.
	[-62, 21, -74, 30, 47, 0.1, 1.45],
	[72, 25, -95, 36, -55, 0.45, 1.45],
];

/** Where the wing leaves the body, and how far out from there the wrist is. */
const SHOULDER = 0.06;
const WRIST = 0.5;

/** The wing from body to hand: [distance out, leading edge, trailing edge]. */
const WING: [number, number, number][] = [
	[0.05, 0.14, -0.17],
	[0.16, 0.17, -0.22],
	[0.3, 0.19, -0.25],
	[0.44, 0.205, -0.26],
	[0.58, 0.21, -0.25],
	[0.7, 0.19, -0.23],
	[0.8, 0.15, -0.2],
];

/**
 * The primaries, spread like fingers: [where on the hand each starts,
 * degrees it points forward of straight out, length].
 */
const FINGERS: [number, number, number][] = [
	[0.125, 24, 0.24],
	[0.075, 13, 0.3],
	[0.025, 3, 0.33],
	[-0.025, -9, 0.33],
	[-0.075, -23, 0.3],
	[-0.125, -39, 0.25],
	[-0.172, -57, 0.19],
];

/** A flight feather: [how far along, half its width there]. */
const FEATHER: [number, number][] = [
	[0, 0.031],
	[0.4, 0.029],
	[0.75, 0.023],
	[0.93, 0.013],
	[1, 0.003],
];

/** The body from tail to beak: [z, half width, half height, height of its middle]. */
const BODY: [number, number, number, number][] = [
	[-0.3, 0.032, 0.02, 0.0],
	[-0.2, 0.065, 0.045, -0.005],
	[-0.05, 0.09, 0.068, -0.012],
	[0.08, 0.095, 0.072, -0.012],
	[0.18, 0.075, 0.06, -0.004],
	[0.25, 0.052, 0.046, 0.006],
	[0.31, 0.05, 0.046, 0.012],
	[0.36, 0.036, 0.034, 0.01],
	[0.395, 0.016, 0.018, 0.002],
];
const BEAK: [number, number] = [0.435, -0.014];

const BODY_PART = 0;
const WING_PART = 1;
const TAIL_PART = 2;

const vertexShader = /* glsl */ `
  uniform float uTime;

  // x: body, wing or tail; y: how far out along a flight feather; z: from the
  // front of the wing (0) to the back (1).
  attribute vec3 aPart;
  // The circle it flies: middle and radius.
  attribute vec4 aPath;
  // Radians per second (its sign is the way round), where it starts, size, seed.
  attribute vec4 aFlight;

  varying vec3 vWorld;
  varying vec3 vNormal;
  varying vec3 vPart;
  varying vec3 vModel;

  void main() {
    float seed = aFlight.w;
    float turn = aFlight.y + uTime * aFlight.x;
    float way = sign(aFlight.x);

    // It glides; now and then it takes a few slow beats.
    float beating = smoothstep(0.80, 0.95, sin(uTime * 0.29 + seed * 43.0));
    float beat = uTime * 12.5 + seed * 20.0;
    float inner = 0.13 + 0.03 * sin(uTime * 0.8 + seed * 17.0) + beating * 0.60 * sin(beat);
    float outer = 0.09 + beating * 0.50 * sin(beat - 1.1);

    vec3 p = position;
    vec3 n = normal;
    if (aPart.x > 0.5 && aPart.x < 1.5) {
      // The wing folds at two places: the shoulder and the wrist.
      float side = sign(p.x);
      float x = abs(p.x) - ${SHOULDER.toFixed(3)};
      float hand = max(x - ${WRIST.toFixed(3)}, 0.0);
      float arm = x - hand;
      float a = hand > 0.0 ? inner + outer : inner;
      // The tips of the feathers bend up under the load.
      float bent = aPart.y * aPart.y * (0.07 + 0.05 * beating * sin(beat - 2.0));
      p = vec3(
        side * (${SHOULDER.toFixed(3)} + arm * cos(inner) + hand * cos(inner + outer)),
        p.y + arm * sin(inner) + hand * sin(inner + outer) + bent,
        p.z
      );
      n = vec3(-side * sin(a), cos(a), 0.0);
    } else {
      // The body rides the beat.
      p.y -= beating * 0.03 * sin(beat - 0.5);
    }
    vModel = position;
    p *= aFlight.z;

    // Where it is on its circle, which way it is heading, and how it banks.
    vec3 inward = -vec3(cos(turn), 0.0, sin(turn));
    vec3 ahead = way * vec3(-sin(turn), 0.0, cos(turn));
    float bank = clamp(0.2 + 5.0 / aPath.w, 0.2, 0.55) + 0.05 * sin(uTime * 0.6 + seed * 31.0);
    vec3 up = normalize(vec3(0.0, cos(bank), 0.0) + inward * sin(bank));
    vec3 right = cross(up, ahead);
    vec3 at = aPath.xyz - inward * aPath.w;
    at.y += 1.5 * sin(turn * 0.31 + seed * 9.0);

    vWorld = at + right * p.x + up * p.y + ahead * p.z;
    vNormal = right * n.x + up * n.y + ahead * n.z;
    vPart = aPart;
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying vec3 vPart;
  varying vec3 vModel;

  ${NOISE}
  ${DUSK}

  void main() {
    vec3 toCamera = cameraPosition - vWorld;
    float dist = length(toCamera);
    vec3 view = toCamera / dist;
    // Wings and tail are single sheets, seen from either side.
    vec3 n = normalize(vNormal);
    if (dot(n, view) < 0.0) n = -n;

    float feathers = step(0.5, vPart.x);
    float wing = feathers * (1.0 - step(1.5, vPart.x));
    // Flight feathers lie side by side along the wing: a dark line between
    // one and the next, and each turned a little from its neighbour.
    float along = abs(vModel.x) * 95.0;
    float flight = smoothstep(0.38, 0.6, vPart.z) * wing * (1.0 - step(0.01, vPart.y));
    float gap = smoothstep(0.75, 1.0, abs(sin(along))) * flight;
    n = normalize(n + cross(n, vec3(0.0, 0.0, 1.0)) * cos(along) * 0.12 * flight);

    // Dark brown: darkest over the coverts at the front of the wing, paler
    // on the flight feathers; gold on the nape, and a pale band across the
    // root of the tail.
    vec3 plumage = mix(SRGB(0.105, 0.070, 0.055), SRGB(0.20, 0.135, 0.095), smoothstep(0.3, 0.55, vPart.z) * feathers);
    plumage *= 1.0 - 0.28 * gap;
    plumage = mix(plumage, SRGB(0.46, 0.31, 0.15), (1.0 - feathers) * smoothstep(0.17, 0.27, vModel.z) * smoothstep(-0.02, 0.03, vModel.y));
    plumage = mix(plumage, SRGB(0.42, 0.34, 0.27), step(1.5, vPart.x) * (1.0 - smoothstep(0.2, 0.55, vPart.z)));

    vec3 col = plumage * (
      SRGB(1.0, 0.62, 0.30) * 8.0 * max(dot(n, uSun), 0.0)
      + mix(SRGB(0.56, 0.42, 0.62), SRGB(0.45, 0.33, 0.72), smoothstep(0.0, 1.0, n.y))
      + SRGB(1.0, 0.50, 0.23) * (0.5 - 0.5 * n.y) * 0.5
    );
    // Feathers are thin: with the sun behind them, their tips glow.
    float behind = pow(max(dot(-view, uSun), 0.0), 5.0);
    col += SRGB(1.0, 0.42, 0.13) * behind * feathers * smoothstep(0.35, 1.0, max(vPart.z, vPart.y)) * (1.0 - 0.6 * gap) * 0.45;

    // Distance takes it into the sky it is seen against.
    col = mix(col, haze(-view), 1.0 - exp(-dist * 0.007));
    gl_FragColor = vec4(col, 1.0);
  }
`;

function eagleGeometry(gateZ: number): THREE.InstancedBufferGeometry {
	const position: number[] = [];
	const normal: number[] = [];
	const part: number[] = [];
	const index: number[] = [];

	const vertex = (
		x: number,
		y: number,
		z: number,
		n: [number, number, number],
		kind: number,
		along: number,
		back: number,
	): number => {
		position.push(x, y, z);
		normal.push(...n);
		part.push(kind, along, back);
		return position.length / 3 - 1;
	};
	const quad = (a: number, b: number, c: number, d: number) => index.push(a, b, c, a, c, d);
	const up: [number, number, number] = [0, 1, 0];

	for (const side of [-1, 1]) {
		// Arm and hand: one sheet, a little arched from front to back.
		const ribs = WING.map(([x, lead, trail]) => [
			vertex(side * x, 0, lead, up, WING_PART, 0, 0),
			vertex(side * x, 0.014, lead + (trail - lead) * 0.42, up, WING_PART, 0, 0.42),
			vertex(side * x, 0, trail, up, WING_PART, 0, 1),
		]);
		for (let i = 0; i < ribs.length - 1; i++) {
			quad(ribs[i][0], ribs[i + 1][0], ribs[i + 1][1], ribs[i][1]);
			quad(ribs[i][1], ribs[i + 1][1], ribs[i + 1][2], ribs[i][2]);
		}

		// The primaries, each a little under the one in front of it.
		FINGERS.forEach(([start, degrees, length], k) => {
			const angle = THREE.MathUtils.degToRad(degrees);
			const dx = Math.cos(angle);
			const dz = Math.sin(angle);
			const back = 0.35 + (0.65 * k) / (FINGERS.length - 1);
			const strip = FEATHER.map(([along, half]) => {
				const x = 0.77 + dx * length * along;
				const z = start + dz * length * along;
				return [
					vertex(side * (x - dz * half), -0.003 * k, z + dx * half, up, WING_PART, along, back),
					vertex(side * (x + dz * half), -0.003 * k, z - dx * half, up, WING_PART, along, back),
				];
			});
			for (let i = 0; i < strip.length - 1; i++) {
				quad(strip[i][0], strip[i + 1][0], strip[i + 1][1], strip[i][1]);
			}
		});
	}

	// The tail, fanned.
	const root = vertex(0, 0, -0.24, up, TAIL_PART, 0, 0);
	const fan: number[] = [];
	for (let i = 0; i <= 8; i++) {
		const angle = THREE.MathUtils.degToRad(-33 + (66 * i) / 8);
		const reach = 0.37 - 0.03 * Math.abs(i - 4) / 4;
		fan.push(vertex(Math.sin(angle) * reach, 0, -0.24 - Math.cos(angle) * reach, up, TAIL_PART, 0, 1));
	}
	for (let i = 0; i < 8; i++) index.push(root, fan[i], fan[i + 1]);

	// The body: a spindle, head and hooked beak at the front.
	const AROUND_BODY = 8;
	const rings = BODY.map(([z, halfWidth, halfHeight, middle]) => {
		const ring: number[] = [];
		for (let j = 0; j < AROUND_BODY; j++) {
			const angle = (j / AROUND_BODY) * Math.PI * 2;
			const c = Math.cos(angle);
			const s = Math.sin(angle);
			const out = new THREE.Vector3(c * halfHeight, s * halfWidth, 0).normalize();
			ring.push(vertex(c * halfWidth, middle + s * halfHeight, z, [out.x, out.y, out.z], BODY_PART, 0, 0));
		}
		return ring;
	});
	for (let i = 0; i < rings.length - 1; i++) {
		for (let j = 0; j < AROUND_BODY; j++) {
			const next = (j + 1) % AROUND_BODY;
			quad(rings[i][j], rings[i][next], rings[i + 1][next], rings[i + 1][j]);
		}
	}
	const beak = vertex(0, BEAK[1], BEAK[0], [0, 0, 1], BODY_PART, 0, 0);
	const last = rings[rings.length - 1];
	for (let j = 0; j < AROUND_BODY; j++) index.push(last[j], last[(j + 1) % AROUND_BODY], beak);

	const geometry = new THREE.InstancedBufferGeometry();
	geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
	geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
	geometry.setAttribute("aPart", new THREE.Float32BufferAttribute(part, 3));
	geometry.setIndex(index);

	const path = new Float32Array(FLIGHTS.length * 4);
	const flight = new Float32Array(FLIGHTS.length * 4);
	FLIGHTS.forEach(([x, y, z, radius, period, start, size], i) => {
		path.set([x, y, gateZ + z, radius], i * 4);
		// The seed only has to differ from bird to bird.
		flight.set([(Math.PI * 2) / period, start * Math.PI * 2, size, (i * 0.618034) % 1], i * 4);
	});
	geometry.setAttribute("aPath", new THREE.InstancedBufferAttribute(path, 4));
	geometry.setAttribute("aFlight", new THREE.InstancedBufferAttribute(flight, 4));
	geometry.instanceCount = FLIGHTS.length;
	return geometry;
}

export default function Eagles({
	gateZ,
	uniforms,
}: {
	gateZ: number;
	uniforms: Record<string, THREE.IUniform>;
}) {
	const geometry = useMemo(() => eagleGeometry(gateZ), [gateZ]);
	useLayoutEffect(() => () => geometry.dispose(), [geometry]);

	return (
		<mesh geometry={geometry} frustumCulled={false}>
			<Shader
				vertexShader={vertexShader}
				fragmentShader={fragmentShader}
				uniforms={uniforms}
				side={THREE.DoubleSide}
			/>
		</mesh>
	);
}
