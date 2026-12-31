# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev     # Start dev server at http://localhost:3000 (Next.js, hot reload)
npm run build   # Production build
npm run start   # Serve the production build
npm run lint    # ESLint (flat config in eslint.config.mjs, eslint-config-next rules)
```

There is no test suite configured.

## Architecture

Personal portfolio built with **Next.js 16 (App Router) + React 19 + TypeScript + Tailwind CSS v4**, with **three.js + React Three Fiber** for the home page.

- **Routing** lives in `app/`. Each route is a folder with a `page.tsx` (e.g. `app/projects/`, `app/blog/`). `app/layout.tsx` is the root layout — it wires up the Geist Sans/Mono fonts (exposed as `--font-geist-sans` / `--font-geist-mono` CSS variables) and imports `globals.css`.
- **Page-specific components** that aren't reusable UI live alongside their route or at the top of `app/`. Shared/cross-page components live in `components/` (e.g. `components/WorkInProgress.tsx` — used as the placeholder for unfinished routes). The home page is large enough to have its own folder, `components/journey/`; `app/page.tsx` only renders `<Journey />`.
- Components are **React Server Components by default** (`rsc: true`). Add `"use client"` only when a component needs browser APIs, state, or effects (this matters for Three.js / React Three Fiber components, which must be client components).

### Home page: the journey (`components/journey/`)

A scroll-driven flight through five worlds, each entered through a doorway in the one before.

- **`Journey.tsx`** — the page. One tall, empty scroll track with a fixed stage: the WebGL canvas at the back, the copy (plain DOM) over it. Its rAF loop turns scroll into `journey.u` (position in chapters, 0–4, eased) and fades each chapter's copy in and out. The canvas is loaded with `next/dynamic` (`ssr: false`); if WebGL is unavailable an error boundary drops the scene and the copy stands on a per-world background colour.
- **`timeline.ts`** — everything both halves share: `CHAPTERS`, world length, `travel(u)` (the camera lingers mid-world and rushes at doorways), the doorway openings (`DOORWAYS`), and the mutable `journey` state. Not React state: it changes every frame.
- **`Director.tsx`** — moves the camera and renders. Each world is its own `THREE.Scene` sharing one camera. Every frame the worlds in view are drawn farthest first, each into its own render target and only inside the screen rectangle of the doorway it is seen through; a doorway's surface (`Doorway.tsx`) samples the next world's target in screen space. Crossing a doorway is then just a change of which scene is "current". A final full-screen pass grades the picture (streaks while rushing, vignette, sRGB, grain).
- **`worlds/*.tsx`** — one file per world; almost all of the look is GLSL in that file. Shared chunks are in `glsl.ts`. To add a world: add it to `CHAPTERS`, `DOORWAYS` and `WORLDS` (in `Director.tsx`), and give the previous world a `DoorwaySurface`. A doorway shows the next world as it is unless it is given a `fragmentShader` of its own built on `DOORWAY_VIEW` (the dunes' gate has one); whatever that adds must be gone by the time the camera reaches the surface.
- **`worlds/dunes/`** — the one world too big for a file: `Dunes.tsx` is the sky and the arrangement, the folder holds its parts (`Sand`, `Obelisks`, `Gate`, `Eagles`, `Motes`). `layout.ts` says where everything stands, and both the geometry and the shaders read it: the long shadows are worked out per pixel from those numbers (`LIGHT` in `dunes/glsl.ts`), not with a shadow map. `masonry.ts` builds the worn blocks; `stoneNoise.ts` bakes the noise the stone's surface is made of into a small 3D texture.

Things that are easy to get wrong here:

- **Use `<Shader>` (`Shader.tsx`), never a bare `<shaderMaterial uniforms={…}>`.** R3F copies each uniform passed as a prop, which silently disconnects the shared uniform objects in `uniforms.ts` (time, the next world's texture) that `Director` rewrites every frame.
- **Per-frame state lives outside React**: module-level objects (`journey`, `shared`, a world's own uniforms) or refs, mutated inside `useFrame`. That keeps `react-hooks/immutability` satisfied without overrides; `eslint.config.mjs` has none, keep it that way.
- Layouts use the seeded PRNG in `random.ts`, not `Math.random()` (render purity).
- Colours in shaders are authored in sRGB through the `SRGB()` macro and lit in linear space; the render targets are sRGB-encoded 8-bit.
- GLSL ES 3.00 reserves ordinary-looking words (`half`, `flat`, `cast`, `sample`, `filter`, `input`, `output`, …). A shader that uses one as a name does not compile and its mesh simply is not drawn; the error is only in the browser console.
- **Don't loop over a uniform array in a fragment shader.** On ANGLE/Metal a 12-pass loop over the shadow-casters cost several times what the same code costs written out; `dunes/glsl.ts` generates one call per caster instead (`CASTS`). For the same reason of cost, layers of noise worked out per pixel belong in a texture (`dunes/stoneNoise.ts`).

### UI system

- **shadcn/ui** (New York style, `neutral` base color, CSS variables) — primitives generated into `components/ui/` (card, button, drawer). Config in `components.json`. To add more, use the shadcn CLI rather than hand-writing.
- Icons: **lucide-react**.
- Class merging: use `cn()` from `lib/utils.ts` (clsx + tailwind-merge) for conditional/merged Tailwind classes.
- Theme tokens (colors, radius, dark-mode variant) are defined as CSS variables in `app/globals.css` via Tailwind v4's `@theme inline`. Tailwind v4 has **no `tailwind.config.js`** — configuration is CSS-first in `globals.css`.

### Conventions

- **Import alias**: `@/*` maps to the project root (e.g. `@/components/ui/button`, `@/lib/utils`).
- Static assets (tech-stack SVG logos, icons) live in `public/` and are rendered with `next/image`.
- TypeScript is in `strict` mode.
