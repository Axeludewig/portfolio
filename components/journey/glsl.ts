/**
 * GLSL shared by the worlds. Every world shader writes linear colour; the
 * final pass in Director converts to the display's colour space once.
 */

/** Hashes, value noise and fbm. No textures, so nothing to load. */
export const NOISE = /* glsl */ `
  // Colours are authored in sRGB and converted here to the linear space the
  // shaders work in.
  #define SRGB(r, g, b) pow(vec3(r, g, b), vec3(2.2))

  float hash11(float p) {
    p = fract(p * 0.1031);
    p *= p + 33.33;
    p *= p + p;
    return fract(p);
  }

  float hash21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }

  vec3 hash33(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.xxy + p.yxx) * p.zyx);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 w = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), w.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), w.x),
      w.y
    );
  }

  float vnoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 w = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(
        mix(hash31(i), hash31(i + vec3(1.0, 0.0, 0.0)), w.x),
        mix(hash31(i + vec3(0.0, 1.0, 0.0)), hash31(i + vec3(1.0, 1.0, 0.0)), w.x),
        w.y
      ),
      mix(
        mix(hash31(i + vec3(0.0, 0.0, 1.0)), hash31(i + vec3(1.0, 0.0, 1.0)), w.x),
        mix(hash31(i + vec3(0.0, 1.0, 1.0)), hash31(i + vec3(1.0, 1.0, 1.0)), w.x),
        w.y
      ),
      w.z
    );
  }

  float fbm(vec2 p) {
    float sum = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 5; i++) {
      sum += amp * vnoise(p);
      p = p * 2.03 + vec2(17.3, 9.1);
      amp *= 0.5;
    }
    return sum;
  }

  float fbm3(vec2 p) {
    float sum = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 3; i++) {
      sum += amp * vnoise(p);
      p = p * 2.03 + vec2(17.3, 9.1);
      amp *= 0.5;
    }
    return sum;
  }
`;

/**
 * Light focused by waves overhead, as it falls on whatever is under water
 * (after Dave Hoskins' water turbulence). Deep water is lit by it; so is
 * whatever stands in front of a doorway that opens onto deep water.
 */
export const CAUSTIC = /* glsl */ `
  float caustic(vec2 uv, float t) {
    vec2 p = mod(uv * 6.2831853, 6.2831853) - 250.0;
    vec2 i = p;
    float c = 1.0;
    const float inten = 0.005;
    for (int n = 0; n < 4; n++) {
      float tt = t * (1.0 - 3.5 / float(n + 1));
      i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
      c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / inten), p.y / (cos(i.y + tt) / inten)));
    }
    c /= 4.0;
    c = 1.17 - pow(c, 1.4);
    return pow(abs(c), 8.0);
  }
`;

/**
 * A backdrop at infinity: follows the camera's rotation but never its
 * position, and always sits on the far plane.
 */
export const SKY_VERTEX = /* glsl */ `
  varying vec3 vDir;

  void main() {
    vDir = position;
    vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
    gl_Position = clip.xyww;
  }
`;

/** World-space position and normal for anything solid, instanced or not. */
export const SOLID_VERTEX = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying vec2 vUv;

  void main() {
    vUv = uv;
    mat4 m = modelMatrix;
    #ifdef USE_INSTANCING
      m = modelMatrix * instanceMatrix;
    #endif
    vec4 world = m * vec4(position, 1.0);
    vWorld = world.xyz;
    vNormal = normalize(mat3(m) * normal);
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

/**
 * Points that fill a box which wraps around the camera, so there is always
 * dust nearby however far the camera has travelled.
 *
 * Expects: uniform vec3 uRange; uniform float uSize, uPixelScale;
 *          attribute float aSeed; varying vec3 vWorld; varying float vSeed,
 *          vDist; and a vec3 drift(vec3 p, float seed). Dust.tsx supplies them.
 */
export const DUST_VERTEX_MAIN = /* glsl */ `
  void main() {
    vec3 p = position + drift(position, aSeed);
    // Wrap into a box centred on the camera.
    p = mod(p - cameraPosition + 0.5 * uRange, uRange) - 0.5 * uRange + cameraPosition;
    vWorld = p;
    vSeed = aSeed;

    vec4 mv = viewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;

    float dist = -mv.z;
    vDist = dist;
    gl_PointSize = uSize * uPixelScale * (0.5 + aSeed) / max(dist, 0.1);
  }
`;
