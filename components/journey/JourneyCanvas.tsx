"use client";

import React, { useEffect, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { PerformanceMonitor } from "@react-three/drei";
import Director from "./Director";

/**
 * The WebGL half of the journey. Loaded on the client only (see Journey).
 *
 * Every frame draws up to three worlds into off-screen buffers, so the
 * resolution is budgeted rather than left to the display: capped per device
 * pixel, capped in total pixels for very large windows, and scaled down
 * further if the frame rate cannot hold.
 */

const MAX_DPR = 1.5;
const MAX_PIXELS = 3.4e6;

function pickDpr(): number {
	const cssPixels = window.innerWidth * window.innerHeight;
	return Math.min(window.devicePixelRatio || 1, MAX_DPR, Math.sqrt(MAX_PIXELS / cssPixels));
}

export default function JourneyCanvas() {
	const [dpr, setDpr] = useState(pickDpr);
	const [quality, setQuality] = useState(1);
	const [ready, setReady] = useState(false);

	useEffect(() => {
		const onResize = () => setDpr(pickDpr());
		window.addEventListener("resize", onResize);
		return () => window.removeEventListener("resize", onResize);
	}, []);

	return (
		<div className="journey-canvas" data-ready={ready} aria-hidden>
			<Canvas
				dpr={Math.max(0.5, dpr * quality)}
				// Colour is graded in Director's final pass; no tone mapping here.
				flat
				// The canvas itself only ever receives one full-screen quad, so it
				// needs neither depth nor its own antialiasing.
				gl={{
					antialias: false,
					alpha: false,
					depth: false,
					stencil: false,
					powerPreference: "high-performance",
				}}
				camera={{ fov: 50, near: 0.1, far: 900, position: [0, 0, 0] }}
				style={{ pointerEvents: "none" }}
			>
				<PerformanceMonitor
					factor={1}
					step={0.25}
					onChange={({ factor }) => setQuality(0.6 + 0.4 * factor)}
				/>
				<Director onReady={() => setReady(true)} />
			</Canvas>
		</div>
	);
}
