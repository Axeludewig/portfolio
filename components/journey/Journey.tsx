"use client";

import React, { useEffect, useRef } from "react";
import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import {
	CHAPTERS,
	SCROLL_PER_CHAPTER,
	WORLD_COUNT,
	clamp,
	journey,
	smoothstep,
	worldInView,
} from "./timeline";

/**
 * The home page: a scroll-driven flight through five worlds, each entered
 * through a doorway in the one before.
 *
 * The page is one tall, empty scroll track. Everything visible lives in a
 * fixed stage: the WebGL scene at the back, the copy over it. The copy is
 * ordinary DOM (selectable, linkable, readable without WebGL); this component
 * only fades each chapter in and out as the scroll position passes it.
 */

// Three.js is the heavy part of the page and is useless on the server, so it
// loads after the copy has painted.
const JourneyCanvas = dynamic(() => import("./JourneyCanvas"), { ssr: false });

// Hidden for now: set to true to show the LinkedIn links again.
const SHOW_LINKEDIN = false;
const LINKEDIN = "https://www.linkedin.com/in/axeludewig/";

const STACK = [
	{ src: "/php.svg", label: "PHP" },
	{ src: "/laravel.svg", label: "Laravel" },
	{ src: "/js.svg", label: "JavaScript" },
	{ src: "/vue.svg", label: "Vue" },
	{ src: "/react.svg", label: "React" },
	{ src: "/tailwind.svg", label: "Tailwind CSS" },
	{ src: "/nextjs.svg", label: "Next.js" },
	{ src: "/nodejs.svg", label: "Node.js" },
	{ src: "/aws.svg", label: "AWS" },
];

const APPROACH = [
	"End-to-end web apps, frontend through deploy",
	"Laravel and Node APIs on AWS",
	"React, Next.js, and Vue interfaces",
	"Shipping small, iterating fast",
];

const maxScroll = () => document.documentElement.scrollHeight - window.innerHeight;

function scrollToChapter(index: number) {
	window.scrollTo({
		top: (maxScroll() * index) / (WORLD_COUNT - 1),
		behavior: journey.reducedMotion ? "auto" : "smooth",
	});
}

/** If WebGL is unavailable the scene is dropped and the copy carries the page. */
class SceneBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
	state = { failed: false };

	static getDerivedStateFromError() {
		return { failed: true };
	}

	render() {
		return this.state.failed ? null : this.props.children;
	}
}

function Chapter({
	index,
	label,
	children,
}: {
	index: number;
	label?: string;
	children: React.ReactNode;
}) {
	return (
		<section className="journey-chapter" aria-label={CHAPTERS[index].name}>
			<div
				data-chapter
				className="journey-block"
				// Server-rendered state: only the opening chapter is visible until
				// the scroll position is known.
				style={{ opacity: index === 0 ? 1 : 0 }}
				// A link reached by keyboard may sit in a chapter that is currently
				// faded out, so bring its chapter on screen.
				onFocus={() => {
					if (Math.abs(journey.target - index) > 0.2) scrollToChapter(index);
				}}
			>
				<div aria-hidden className="journey-scrim" />
				{label && (
					<p className="journey-eyebrow">
						<span className="opacity-50">{String(index).padStart(2, "0")}</span>
						<span aria-hidden className="mx-3 inline-block h-px w-8 bg-current align-middle opacity-40" />
						{label}
					</p>
				)}
				{children}
			</div>
		</section>
	);
}

export default function Journey() {
	const stageRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const stage = stageRef.current;
		if (!stage) return;

		const blocks = Array.from(stage.querySelectorAll<HTMLElement>("[data-chapter]"));
		const ticks = Array.from(stage.querySelectorAll<HTMLElement>("[data-tick]"));
		const hint = stage.querySelector<HTMLElement>("[data-hint]");
		const brand = stage.querySelector<HTMLElement>("[data-brand]");
		const count = stage.querySelector<HTMLElement>("[data-count]");
		const place = stage.querySelector<HTMLElement>("[data-place]");
		const fill = stage.querySelector<HTMLElement>("[data-fill]");

		const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
		const onMotion = () => {
			journey.reducedMotion = motion.matches;
		};
		onMotion();
		motion.addEventListener("change", onMotion);

		const onPointer = (e: PointerEvent) => {
			journey.pointerX = (e.clientX / window.innerWidth) * 2 - 1;
			journey.pointerY = -((e.clientY / window.innerHeight) * 2 - 1);
		};
		window.addEventListener("pointermove", onPointer, { passive: true });

		const readTarget = () => {
			const max = maxScroll();
			return max > 0 ? clamp(window.scrollY / max, 0, 1) * (WORLD_COUNT - 1) : 0;
		};

		// Start where the scrollbar already is (reload, back navigation, #anchor)
		// instead of flying there from the top.
		journey.target = journey.u = readTarget();
		journey.velocity = 0;

		let painted = NaN;
		let shownWorld = -1;

		const paint = (u: number) => {
			if (u === painted) return;
			painted = u;

			blocks.forEach((el, i) => {
				const offset = u - i;
				const opacity = 1 - smoothstep(0.17, 0.33, Math.abs(offset));
				el.style.opacity = opacity.toFixed(3);
				// The copy rises as the camera moves on, and falls back into
				// place on the way in.
				el.style.transform = `translate3d(0, ${(-offset * 90).toFixed(1)}px, 0)`;
				el.style.pointerEvents = opacity > 0.5 ? "auto" : "none";
			});

			if (hint) hint.style.opacity = (1 - smoothstep(0.02, 0.14, u)).toFixed(3);
			if (brand) {
				// On the opening chapter the name is the headline, so the small
				// one is hidden, and out of the tab order while it is.
				const shown = smoothstep(0.25, 0.45, u);
				brand.style.opacity = shown.toFixed(3);
				brand.style.visibility = shown > 0.01 ? "visible" : "hidden";
			}
			if (fill) fill.style.transform = `scaleY(${(u / (WORLD_COUNT - 1)).toFixed(4)})`;

			const world = worldInView(u);
			if (world !== shownWorld) {
				shownWorld = world;
				stage.dataset.world = String(world);
				stage.dataset.tone = CHAPTERS[world].tone;
				if (place) place.textContent = CHAPTERS[world].name;
				if (count) count.textContent = String(world + 1).padStart(2, "0");
				ticks.forEach((el, i) => {
					if (i === world) el.setAttribute("aria-current", "true");
					else el.removeAttribute("aria-current");
				});
			}
		};

		let raf = 0;
		let last = performance.now();

		const frame = (now: number) => {
			const dt = Math.min((now - last) / 1000, 0.1);
			last = now;

			journey.target = readTarget();
			const before = journey.u;
			const gap = journey.target - journey.u;
			// Ease toward the scrollbar so wheel steps and flicks become one
			// continuous camera move.
			journey.u =
				journey.reducedMotion || Math.abs(gap) < 1e-4
					? journey.target
					: journey.u + gap * (1 - Math.exp(-dt * 4.5));
			journey.velocity = dt > 0 ? (journey.u - before) / dt : 0;

			paint(journey.u);
			raf = requestAnimationFrame(frame);
		};
		raf = requestAnimationFrame(frame);

		return () => {
			cancelAnimationFrame(raf);
			motion.removeEventListener("change", onMotion);
			window.removeEventListener("pointermove", onPointer);
		};
	}, []);

	const jump = (index: number) => (e: React.MouseEvent) => {
		e.preventDefault();
		scrollToChapter(index);
	};

	return (
		<div
			className="journey"
			style={{ height: `calc(${(WORLD_COUNT - 1) * SCROLL_PER_CHAPTER}vh + 100vh)` }}
		>
			{/* Scroll targets, so /#stack and friends land on their chapter. */}
			{CHAPTERS.map((chapter, i) => (
				<span
					key={chapter.id}
					id={chapter.id}
					aria-hidden
					className="absolute left-0 size-px"
					style={{ top: `${i * SCROLL_PER_CHAPTER}vh` }}
				/>
			))}

			<div ref={stageRef} className="journey-stage" data-tone="light" data-world="0">
				<SceneBoundary>
					<JourneyCanvas />
				</SceneBoundary>

				<main>
					<Chapter index={0}>
						<p className="journey-eyebrow">Full-Stack Software Engineer · Mexico</p>
						<h1 className="journey-name">
							Axel
							<br />
							Ludewig
						</h1>
					</Chapter>

					<Chapter index={1} label="About">
						<h2 className="journey-title">Building web apps that ship</h2>
						<p className="journey-body">
							Full-stack software engineer based in Mexico, focused on fast,
							reliable web applications built end to end.
						</p>
					</Chapter>

					<Chapter index={2} label="Stack">
						<h2 className="journey-title">What I build with</h2>
						<ul className="mt-8 grid max-w-md grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
							{STACK.map((tech) => (
								<li key={tech.label} className="flex items-center gap-3 text-sm">
									<span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-white/95">
										<Image aria-hidden src={tech.src} alt="" width={18} height={18} />
									</span>
									{tech.label}
								</li>
							))}
						</ul>
					</Chapter>

					<Chapter index={3} label="Approach">
						<h2 className="journey-title">How I work</h2>
						<ul className="mt-8 max-w-md border-t border-current/15">
							{APPROACH.map((item, i) => (
								<li
									key={item}
									className="flex items-baseline gap-5 border-b border-current/15 py-3 text-[0.95rem]"
								>
									<span className="font-mono text-[11px] opacity-50">
										{String(i + 1).padStart(2, "0")}
									</span>
									{item}
								</li>
							))}
						</ul>
					</Chapter>

					<Chapter index={4} label="Elsewhere">
						<h2 className="journey-title">Where to find me</h2>
						<ul className="mt-8 max-w-md border-t border-current/20">
							{SHOW_LINKEDIN && (
								<li>
									<a
										href={LINKEDIN}
										target="_blank"
										rel="noopener noreferrer"
										className="journey-link"
									>
										LinkedIn
										<ArrowUpRight aria-hidden className="size-5" />
									</a>
								</li>
							)}
							<li>
								<Link href="/blog" className="journey-link">
									Blog
									<ArrowUpRight aria-hidden className="size-5" />
								</Link>
							</li>
							<li>
								<Link href="/projects" className="journey-link">
									Projects
									<ArrowUpRight aria-hidden className="size-5" />
								</Link>
							</li>
						</ul>
					</Chapter>
				</main>

				<header className="journey-hud journey-hud-top">
					<a
						href="#threshold"
						onClick={jump(0)}
						data-brand
						style={{ opacity: 0, visibility: "hidden" }}
					>
						Axel Ludewig
					</a>
					<nav aria-label="Site" className="ml-auto flex gap-6 sm:gap-8">
						<Link href="/blog">Blog</Link>
						{SHOW_LINKEDIN && (
							<a href={LINKEDIN} target="_blank" rel="noopener noreferrer">
								LinkedIn
							</a>
						)}
					</nav>
				</header>

				<nav aria-label="Chapters" className="journey-rail">
					<span aria-hidden className="journey-rail-track">
						<span data-fill className="journey-rail-fill" />
					</span>
					{CHAPTERS.map((chapter, i) => (
						<a
							key={chapter.id}
							href={`#${chapter.id}`}
							onClick={jump(i)}
							data-tick
							className="journey-tick"
							aria-current={i === 0 ? "true" : undefined}
						>
							<span className="journey-tick-label">{chapter.name}</span>
							<span aria-hidden className="journey-tick-mark" />
						</a>
					))}
				</nav>

				<footer className="journey-hud journey-hud-bottom">
					<span data-hint className="flex items-center gap-3">
						<span aria-hidden className="journey-scroll-line" />
						Scroll
					</span>
					<span className="ml-auto" aria-hidden>
						<span data-count>01</span>
						<span className="mx-2 opacity-40">/</span>
						{String(WORLD_COUNT).padStart(2, "0")}
						<span className="mx-3 inline-block h-px w-6 bg-current align-middle opacity-40" />
						<span data-place>{CHAPTERS[0].name}</span>
					</span>
				</footer>
			</div>
		</div>
	);
}
