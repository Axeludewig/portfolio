"use client";

import React from "react";
import * as THREE from "three";
import { SKY_VERTEX } from "./glsl";
import Shader from "./Shader";

/**
 * A world's backdrop. Drawn at infinity, after everything solid, so it only
 * costs the pixels nothing else covered.
 */
export default function Sky({
	fragmentShader,
	uniforms,
}: {
	fragmentShader: string;
	uniforms: Record<string, THREE.IUniform>;
}) {
	return (
		<mesh frustumCulled={false} renderOrder={100}>
			<boxGeometry args={[2, 2, 2]} />
			<Shader
				vertexShader={SKY_VERTEX}
				fragmentShader={fragmentShader}
				uniforms={uniforms}
				side={THREE.BackSide}
				depthWrite={false}
			/>
		</mesh>
	);
}
