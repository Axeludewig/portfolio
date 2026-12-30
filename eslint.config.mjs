import coreWebVitals from "eslint-config-next/core-web-vitals";
import typescript from "eslint-config-next/typescript";

// eslint-config-next ships CommonJS, so unwrap the interop default.
const unwrap = (mod) => mod.default ?? mod;

const config = [
	{
		ignores: [".next/**", "out/**", "build/**", "next-env.d.ts"],
	},
	...unwrap(coreWebVitals),
	...unwrap(typescript),
];

export default config;
