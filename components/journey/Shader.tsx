"use client";

import React, { useMemo } from "react";
import type { ThreeElements } from "@react-three/fiber";
import * as THREE from "three";

/**
 * A shader material that keeps the uniform objects it is handed.
 *
 * R3F's `uniforms` prop copies each uniform, which would cut a material off
 * from the uniforms in uniforms.ts that Director rewrites every frame. Passing
 * them to the constructor instead keeps the very same objects.
 */
export default function Shader({
	vertexShader,
	fragmentShader,
	uniforms,
	...props
}: {
	vertexShader: string;
	fragmentShader: string;
	uniforms: Record<string, THREE.IUniform>;
} & Omit<ThreeElements["shaderMaterial"], "args" | "uniforms" | "vertexShader" | "fragmentShader">) {
	const args = useMemo<[THREE.ShaderMaterialParameters]>(
		() => [{ vertexShader, fragmentShader, uniforms }],
		[vertexShader, fragmentShader, uniforms],
	);

	return <shaderMaterial args={args} {...props} />;
}
