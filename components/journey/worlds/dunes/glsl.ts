import { GROUND_Y } from "../../timeline";
import { CLIMB, OCCLUDER_COUNT, PANEL, SUNWARD } from "./layout";
import { STONE_NOISE } from "./stoneNoise";

/**
 * GLSL shared by everything in the dunes. Each chunk says which others it
 * needs in front of it; NOISE (from ../../glsl) comes before all of them.
 */

const GROUND = GROUND_Y.toFixed(2);

/**
 * The sky. `haze` is its colour without cloud or sun, which the sand fades
 * toward with distance; `dusk` is the whole sky, which the farthest sand
 * dissolves into so the horizon has no edge.
 */
export const DUSK = /* glsl */ `
  uniform vec3 uSun;
  uniform float uTime;

  vec3 haze(vec3 dir) {
    float h = dir.y;
    float sun = max(dot(dir, uSun), 0.0);

    vec3 col = mix(SRGB(1.0, 0.63, 0.34), SRGB(0.96, 0.40, 0.27), smoothstep(-0.02, 0.09, h));
    col = mix(col, SRGB(0.56, 0.19, 0.40), smoothstep(0.05, 0.30, h));
    col = mix(col, SRGB(0.15, 0.09, 0.32), smoothstep(0.22, 0.75, h));

    // The air glows around the sun.
    col += SRGB(1.0, 0.50, 0.18) * pow(sun, 5.0) * 0.55;
    col += SRGB(1.0, 0.78, 0.45) * pow(sun, 48.0) * 0.7;
    return col;
  }

  vec3 dusk(vec3 dir) {
    float h = dir.y;
    float sun = max(dot(dir, uSun), 0.0);
    vec3 col = haze(dir);

    // Long, thin cloud, lit from underneath.
    vec2 cuv = vec2(atan(dir.x, -dir.z) * 2.6, h * 20.0);
    float n = fbm(cuv + vec2(uTime * 0.006, 0.0));
    float band = smoothstep(0.015, 0.10, h) * (1.0 - smoothstep(0.22, 0.48, h));
    float cloud = smoothstep(0.50, 0.80, n) * band;
    vec3 cloudCol = mix(SRGB(0.36, 0.14, 0.33), SRGB(1.0, 0.46, 0.26), 0.25 + 0.75 * pow(sun, 2.0));
    col = mix(col, cloudCol, cloud * 0.8);

    // The sun itself.
    col = mix(col, SRGB(1.0, 0.95, 0.80) * 1.4, smoothstep(0.99905, 0.99935, sun));
    return col;
  }

  // What distance does to the colour of something on the ground.
  vec3 distant(vec3 col, vec3 world) {
    vec3 toCamera = cameraPosition - world;
    float dist = length(toCamera);
    vec3 view = -toCamera / dist;
    vec3 air = haze(normalize(vec3(view.x, 0.015, view.z)));
    col = mix(col, air, 1.0 - exp(-dist * 0.0105));
    if (dist > 95.0) col = mix(col, dusk(view), smoothstep(95.0, 180.0, dist));
    return col;
  }
`;

/** The shape of the sand. */
export const DUNE_HEIGHT = /* glsl */ `
  float duneHeight(vec2 p) {
    float warp = fbm3(p * 0.016) * 8.0;
    // Sharp crests with long backs, like wind-built dunes.
    float crest = 1.0 - abs(sin(p.x * 0.05 + p.y * 0.023 + warp));
    crest = pow(crest, 1.7);
    float roll = vnoise(p * 0.011 + 4.0);
    float h = crest * 6.0 * (0.3 + roll) + roll * 5.0;
    // Leave a clear way through for the camera.
    float away = smoothstep(3.0, 30.0, abs(p.x));
    return h * away + (vnoise(p * 0.13) - 0.5) * 0.35;
  }
`;

/** One call for each shadow-caster. */
const CASTS = Array.from(
	{ length: OCCLUDER_COUNT },
	(_, i) => `    if (self != ${i}) occlude(uOccA[${i}], uOccB[${i}], uOccC[${i}], p, q, lit, sun, sky);`,
).join("\n");

/**
 * Who stands in whose light. Needs DUSK.
 *
 * The sun is almost level, so everything upright throws a shadow many times
 * its own height. There are only a dozen such things, each close to a square
 * post, so their shadows are worked out exactly instead of with a shadow map.
 * Each has three vec4s:
 *   A  where its foot is, measured along the way to the sun and across it;
 *      height of the foot and of the top of its shaft
 *   B  half its width at the foot and at the top; height of its apex; half
 *      the width of its plinth
 *   C  how it leans across the way to the sun (per unit of height); height
 *      of its plinth's top; x and z of its foot
 * uOccReach bounds where any of their shadows can fall, in the same measure:
 * the farthest along, and the two sides. uGate is the gate: height and z of
 * its middle, radius of the ring, radius of the opening.
 */
export const LIGHT = /* glsl */ `
  #define OCCLUDERS ${OCCLUDER_COUNT}
  // Light from the water beyond the gate.
  #define SPILL (SRGB(0.10, 0.80, 0.86) * 1.5)

  uniform vec4 uOccA[OCCLUDERS];
  uniform vec4 uOccB[OCCLUDERS];
  uniform vec4 uOccC[OCCLUDERS];
  uniform vec4 uOccReach;
  uniform vec4 uGate;

  // The way to the sun over the ground; how far its light climbs for each
  // unit of ground it crosses; and how much wider than its face a square
  // post is, seen from that side.
  #define SUNWARD vec2(${SUNWARD.x.toFixed(6)}, ${SUNWARD.y.toFixed(6)})
  #define CLIMB ${CLIMB.toFixed(6)}
  #define SPREAD ${(Math.abs(SUNWARD.x) + Math.abs(SUNWARD.y)).toFixed(6)}

  // What one shadow-caster takes from a point: \`sun\` and \`sky\` are what
  // was left before it, and what is left after. \`q\` is where the point is,
  // measured as the casters are: along the way to the sun, and across it.
  void occlude(vec4 a, vec4 b, vec4 c, vec3 p, vec2 q, bool lit, inout float sun, inout float sky) {
    float along = a.x - q.x;
    float beside = a.y - q.y;

    // Close to its foot, it hides some of the sky.
    float around = b.w + 4.0;
    if (abs(along) < around && abs(beside) < around && p.y < c.y + 1.5) {
      vec2 to = c.zw - p.xz;
      float gap = max(abs(to.x), abs(to.y)) - b.w;
      sky *= 1.0 - 0.45 * exp(-max(gap, 0.0) * 2.2) * (1.0 - smoothstep(c.y, c.y + 1.5, p.y));
    }

    // Its shadow is long and narrow: most points are nowhere near it, and
    // those are done with here. (0.8 is as far as leaning can move it.)
    if (!lit || along <= 0.0) return;
    if (abs(beside) > b.w * SPREAD + 0.8 + along * 0.02) return;
    // The height at which the ray to the sun passes it.
    float y = p.y + along * CLIMB;
    if (y >= b.z) return;
    float across = abs(beside + c.x * (y - a.z));
    float shaft = mix(b.x, b.y, clamp((y - a.z) / (a.w - a.z), 0.0, 1.0));
    float cap = 1.0 - clamp((y - a.w) / max(b.z - a.w, 0.001), 0.0, 1.0);
    float reach = (y < a.z ? b.w : shaft * cap) * SPREAD;
    // The edge softens with distance, and a shadow narrower than its own
    // soft edge fades out.
    float soft = 0.02 + along * 0.02;
    sun *= 1.0 - smoothstep(reach + soft, reach - soft, across) * min(reach / soft, 1.0);
  }

  // What reaches a point: x, how much of the sun; y, how much of the sky
  // (less in the corner where something meets the ground). \`self\` is the
  // shadow-caster the point is part of, or -1. \`lit\` says whether the
  // surface there is turned to the sun at all: if not, nobody looks for
  // what might stand in the way.
  vec2 exposure(vec3 p, int self, bool lit) {
    float sun = 1.0;
    float sky = 1.0;
    vec2 q = vec2(dot(p.xz, SUNWARD), p.x * SUNWARD.y - p.z * SUNWARD.x);

    // Most of the ground is out of reach of all of them. For the rest they
    // are written out one by one: a loop over the arrays is many times slower.
    if (q.x < uOccReach.x && q.y > uOccReach.y && q.y < uOccReach.z) {
${CASTS}
    }

    // The gate: its ring stops the sun; what fills it lets most of it by.
    float t = (uGate.y - p.z) / uSun.z;
    if (lit && t > 0.0) {
      float r = length(p.xy + uSun.xy * t - vec2(0.0, uGate.x));
      float soft = 0.03 + t * 0.02;
      if (r < uGate.z + soft) {
        float stone = smoothstep(uGate.w - 0.07 - soft, uGate.w - 0.07 + soft, r);
        sun *= 1.0 - smoothstep(uGate.z + soft, uGate.z - soft, r) * mix(0.2, 1.0, stone);
      }
    }
    float beside = abs(p.z - uGate.y) - 0.5;
    if (beside < 2.5) {
      sky *= 1.0 - 0.4 * exp(-max(beside, 0.0) * 2.0)
        * smoothstep(uGate.z + 0.9, uGate.z - 0.3, abs(p.x))
        * (1.0 - smoothstep(0.0, 1.5, p.y - (${GROUND})));
    }

    return vec2(sun, sky);
  }

  // Light from the world beyond the gate, falling on a surface in front of it.
  vec3 spill(vec3 p, vec3 n) {
    vec3 to = vec3(0.0, uGate.x, uGate.y) - p;
    float front = -to.z;
    if (front <= 0.0) return vec3(0.0);
    float d2 = dot(to, to);
    float d = sqrt(d2);
    float r2 = uGate.w * uGate.w;
    return SPILL * max(dot(n, to) / d, 0.0) * (front / d) * r2 / (d2 + r2);
  }
`;

/**
 * Worn stone: its grain, its relief and how the dusk lights it. Needs DUSK,
 * and the texture from stoneNoise() as uStoneNoise.
 */
export const STONE = /* glsl */ `
${STONE_NOISE}

  // smoothstep from a to b, with its slope.
  vec2 ramp(float a, float b, float x) {
    float t = clamp((x - a) / (b - a), 0.0, 1.0);
    return vec2(t * t * (3.0 - 2.0 * t), 6.0 * t * (1.0 - t) / (b - a));
  }

  // Weathered stone at \`q\` (in metres): x is its tone, yzw the slope of its
  // surface, and \`pits\` how hollow it is there (0.5 on the level).
  // \`px\` is the width of a pixel: relief too fine to draw is left out,
  // where it would only shimmer.
  vec4 weather(vec3 q, float px, out float pits) {
    float fb = smoothstep(1.5, 4.0, 0.23 / px);
    float fc = smoothstep(1.5, 4.0, 0.071 / px);
    float fd = smoothstep(1.5, 4.0, 0.022 / px);
    vec4 a = gnoise(q * 1.3);
    vec4 b = gnoise(q * 4.3 + 13.1);
    pits = 0.5 + (b.x - 0.5) * 0.5 * fb;
    vec3 slope = a.yzw * 0.03 + b.yzw * 0.05 * fb;
    if (fc > 0.0) {
      vec4 c = gnoise(q * 14.0 + 31.7);
      pits += (c.x - 0.5) * 0.8 * fc;
      slope += c.yzw * 0.085 * fc;
    }
    if (fd > 0.0) {
      vec4 d = gnoise(q * 45.0 + 57.3);
      pits += (d.x - 0.5) * 0.6 * fd;
      slope += d.yzw * 0.10 * fd;
    }
    return vec4(0.55 * a.x + 0.45 * b.x, slope);
  }

  // Where the stone has split. x is how far into a crack a point is (1 at
  // its middle), yzw the way up out of it, per metre of its depth. A crack
  // follows a level of the noise, so it runs on around a corner as a break
  // through the block would; and they come in patches, not everywhere.
  // Each tapers out where the noise goes level, and one narrower than a
  // pixel is drawn a pixel wide and fainter.
  vec4 crack(vec3 q, float px) {
    float here = smoothstep(0.50, 0.66, gnoise(q * 0.6 + 40.0).x);
    if (here <= 0.0) return vec4(0.0);
    vec3 grid = vec3(1.7, 1.1, 1.7);
    vec4 a = gnoise(q * grid + 21.3);
    vec4 b = gnoise(q * 6.3 + 7.7);
    float level = a.x - 0.5 + (b.x - 0.5) * 0.07;
    vec3 rise = a.yzw * grid + b.yzw * (6.3 * 0.07);
    float steep = max(length(rise), 0.05);
    float width = 0.011 * here * smoothstep(0.35, 1.0, steep);
    if (width <= 0.0) return vec4(0.0);
    float reach = max(width, px);
    vec2 cut = ramp(reach, 0.0, abs(level) / steep);
    float shown = width / reach;
    return vec4(cut.x, rise * (-sign(level) * cut.y / steep)) * shown;
  }

  // How a quantity changes across a surface, in space, given how it and the
  // surface change from one pixel to the next (after Morten Mikkelsen).
  vec3 across(vec3 n, vec3 dpdx, vec3 dpdy, float dx, float dy) {
    vec3 r1 = cross(dpdy, n);
    vec3 r2 = cross(n, dpdx);
    float det = dot(dpdx, r1);
    return (r1 * dx + r2 * dy) * (sign(det) / max(abs(det), 1e-12));
  }

  // The normal of a surface whose height changes by \`slope\`.
  vec3 relief(vec3 n, vec3 slope) {
    return normalize(n - (slope - n * dot(slope, n)));
  }

  // A face turned this far from the sun gets none of it.
  #define SUNLESS (-0.02)

  // Stone in this light. \`n\` is the surface with its relief, \`face\` the
  // surface without: a face turned from the sun stays dark however its
  // relief leans. \`seen\` is from exposure(); \`cavity\` darkens what lies in
  // a joint, a cut or a hollow.
  vec3 stoneLight(vec3 albedo, vec3 n, vec3 face, vec3 p, vec2 seen, float cavity) {
    float direct = max(dot(n, uSun), 0.0) * smoothstep(SUNLESS, 0.12, dot(face, uSun)) * seen.x;
    vec3 col = albedo * SRGB(1.0, 0.62, 0.30) * 8.0 * direct;
    // The sky fills in the rest: violet from overhead, mauve from the sides,
    // warmer from the side the sun is going down on.
    float sunside = max(dot(n.xz, normalize(uSun.xz)), 0.0);
    vec3 fill = mix(SRGB(0.56, 0.42, 0.62), SRGB(0.45, 0.33, 0.72), smoothstep(0.0, 1.0, n.y));
    fill += SRGB(1.0, 0.55, 0.30) * sunside * sunside * 0.45;
    // And the sand, from below.
    float low = exp(-max(p.y - (${GROUND}), 0.0) * 0.35);
    fill += SRGB(1.0, 0.50, 0.23) * (0.5 - 0.5 * n.y) * (0.12 + 0.55 * low);
    return col + albedo * fill * seen.y * cavity;
  }
`;

/** Signs cut into the stone. Needs NOISE. */
export const RUNES = /* glsl */ `
  // Distance to the line from a to b (x), and the way out from it (yz).
  vec3 stroke(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a;
    vec2 ba = b - a;
    vec2 q = pa - ba * clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
    float d = length(q);
    return vec3(d, q / max(d, 1e-4));
  }

  // The same for a circle.
  vec3 loop(vec2 p, vec2 c, float r) {
    vec2 q = p - c;
    float l = length(q);
    return vec3(abs(l - r), sign(l - r) * q / max(l, 1e-4));
  }

  vec3 nearer(vec3 a, vec3 b) {
    return a.x < b.x ? a : b;
  }

  // One sign of a script nobody reads any more, in a cell that spans -1..1:
  // a stem, a bar, and sometimes a slant or a ring, laid out on a 3 x 3 grid.
  vec3 rune(vec2 g, float id) {
    vec3 h = hash33(vec3(id, id * 0.37 + 2.0, 7.0));
    vec3 k = hash33(vec3(id * 1.31 + 5.0, 3.0, id));
    float x0 = floor(h.x * 3.0) * 0.5 - 0.5;
    float y0 = floor(h.y * 3.0) * 0.6 - 0.6;

    vec3 d = stroke(g, vec2(x0, -0.6), vec2(x0, 0.6));
    float left = k.x < 0.67 ? -0.5 : x0;
    float right = k.x > 0.33 ? 0.5 : x0;
    d = nearer(d, stroke(g, vec2(left, y0), vec2(right, y0)));
    if (h.z < 0.5) {
      float s = k.y < 0.5 ? -1.0 : 1.0;
      d = nearer(d, stroke(g, vec2(-0.5 * s, 0.6), vec2(0.5 * s, k.z < 0.5 ? 0.0 : -0.6)));
    } else if (h.z > 0.72) {
      d = nearer(d, loop(g, vec2(-x0 * 0.6, -y0 * 0.55), 0.22));
    }
    return d;
  }
`;

/** Vertex shader for everything built with Masonry. */
export const MASONRY_VERTEX = /* glsl */ `
  attribute vec3 aLocal;
  attribute vec4 aStone;
  attribute vec4 aShape;

  varying vec3 vWorld;
  varying vec3 vNormal;
  varying vec3 vLocal;
  varying vec4 vStone;
  varying vec4 vShape;

  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    vLocal = aLocal;
    vStone = aStone;
    vShape = aShape;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

/** Declarations to match, for the fragment shaders. */
export const MASONRY_VARYINGS = /* glsl */ `
  uniform float uPixelScale;

  varying vec3 vWorld;
  varying vec3 vNormal;
  varying vec3 vLocal;
  varying vec4 vStone;
  varying vec4 vShape;
`;

export const PANEL_GLSL = PANEL.toFixed(3);
