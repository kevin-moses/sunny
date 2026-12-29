struct SunFrame {
    var size = SIMD2<Float>(1, 1)
    var time: Float = 0
    var rise: Float = 1
    var energy: Float = 0
    var lift: Float = 0
    var exposure: Float = 1
    var calm: Float = 0.5
    var ember = SIMD4<Float>(0x8A, 0x5A, 0x00, 0xFF) / 0xFF
    var flame = SIMD4<Float>(0xFF, 0xB2, 0x00, 0xFF) / 0xFF
    var gold = SIMD4<Float>(0xFF, 0xC3, 0x00, 0xFF) / 0xFF
    var core = SIMD4<Float>(0xFF, 0xF9, 0xE6, 0xFF) / 0xFF
}

struct EclipseParams {
    var height: Float = 0.31
    var radius: Float = 0.92
    var ring: Float = 0.8
    var corona: Float = 1.28
    var reach: Float = 1.16
    var detail: Float = 1
    var bead: Float = 1.45
    var beadPlace: Float = 0.36
}

enum EclipseTuning {
    static let crest: Float = 0.3
    static let speed: Float = 1
}

let eclipseShaderSource = #"""
#include <metal_stdlib>
using namespace metal;

typedef float2 vec2;
typedef float3 vec3;
typedef float4 vec4;

struct SunFrame {
  vec2 size;
  float time;
  float rise;
  float energy;
  float lift;
  float exposure;
  float calm;
  vec4 ember;
  vec4 flame;
  vec4 gold;
  vec4 core;
};

float sunHash(vec2 p) {
  vec3 q = fract(vec3(p.x, p.y, p.x) * 0.1031);
  q += vec3(dot(q, q.yzx + vec3(33.33)));
  return fract((q.x + q.y) * q.z);
}

float sunHash3(vec3 p) {
  vec3 q = fract(p * 0.1031);
  q += vec3(dot(q, q.zyx + vec3(31.32)));
  return fract((q.x + q.y) * q.z);
}

float sunNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 w = fract(p);
  vec2 u = w * w * (vec2(3.0) - 2.0 * w);
  float a = mix(sunHash(i), sunHash(i + vec2(1.0, 0.0)), u.x);
  float b = mix(sunHash(i + vec2(0.0, 1.0)), sunHash(i + vec2(1.0, 1.0)), u.x);
  return mix(a, b, u.y);
}

float sunNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 w = fract(p);
  vec3 u = w * w * (vec3(3.0) - 2.0 * w);
  float a = mix(sunHash3(i), sunHash3(i + vec3(1.0, 0.0, 0.0)), u.x);
  float b = mix(sunHash3(i + vec3(0.0, 1.0, 0.0)), sunHash3(i + vec3(1.0, 1.0, 0.0)), u.x);
  float c = mix(sunHash3(i + vec3(0.0, 0.0, 1.0)), sunHash3(i + vec3(1.0, 0.0, 1.0)), u.x);
  float d = mix(sunHash3(i + vec3(0.0, 1.0, 1.0)), sunHash3(i + vec3(1.0, 1.0, 1.0)), u.x);
  return mix(mix(a, b, u.y), mix(c, d, u.y), u.z);
}

vec2 sunTurn(vec2 p) {
  return vec2(0.8 * p.x - 0.6 * p.y, 0.6 * p.x + 0.8 * p.y);
}

float sunCloud(vec2 p) {
  float sum = 0.0;
  float weight = 0.5;
  for (int i = 0; i < 4; i++) {
    sum += weight * sunNoise(p);
    p = sunTurn(p) * 2.03 + vec2(17.1, 9.2);
    weight *= 0.5;
  }
  return sum / 0.9375;
}

float sunCloud3(vec3 p) {
  float sum = 0.5714 * sunNoise3(p);
  p = p.yzx * 2.03 + vec3(3.1, 7.7, 1.3);
  sum += 0.2857 * sunNoise3(p);
  p = p.yzx * 2.01 + vec3(5.3, 2.9, 8.1);
  return sum + 0.1429 * sunNoise3(p);
}

float sunRidge(float n) {
  return 1.0 - abs(2.0 * n - 1.0);
}

float sunSquare(float x) {
  return x * x;
}

float sunUnit(SunFrame f) {
  return min(f.size.x, 0.6 * f.size.y);
}

vec2 sunPoint(vec2 frag, SunFrame f) {
  return vec2(frag.x - 0.5 * f.size.x, frag.y) / sunUnit(f);
}

float sunLevel(SunFrame f, float height) {
  return f.lift * f.size.y / sunUnit(f) + mix(-0.16, height, f.rise);
}

vec3 sunHeat(SunFrame f, float heat) {
  vec3 color = f.ember.rgb * smoothstep(0.0, 0.3, heat);
  color = mix(color, f.flame.rgb, smoothstep(0.2, 0.55, heat));
  color = mix(color, f.gold.rgb, smoothstep(0.5, 0.85, heat));
  color = mix(color, f.core.rgb, smoothstep(0.85, 1.3, heat));
  return color * (1.0 + max(heat - 1.0, 0.0));
}

vec4 sunFinish(vec3 light, vec2 frag, SunFrame f) {
  float height = frag.y / f.size.y;
  float quiet = 1.0 - f.calm * smoothstep(0.35, 0.8, height);
  vec3 glow = max(light, vec3(0.0)) * (f.exposure * quiet);
  float peak = max(max(glow.r, glow.g), max(glow.b, 0.0001));
  float shown = 1.0 - exp(-peak * (1.5 + 1.3 * peak));
  vec3 color = mix(glow * (shown / peak), vec3(shown), 0.55 * smoothstep(1.0, 3.5, peak));
  float grain = sunHash(frag + vec2(0.5, 0.25)) + sunHash(frag + vec2(37.5, 11.25)) - 1.0;
  color += vec3(grain / 255.0) * smoothstep(0.0, 0.01, color.r);
  return vec4(clamp(color, vec3(0.0), vec3(1.0)), 1.0);
}

struct SunVertex {
  float4 position [[position]];
};

vertex SunVertex sunVertex(uint id [[vertex_id]]) {
  SunVertex v;
  v.position = float4(id == 1 ? 3.0 : -1.0, id == 2 ? 3.0 : -1.0, 0.0, 1.0);
  return v;
}

struct EclipseParams {
  float height;
  float radius;
  float ring;
  float corona;
  float reach;
  float detail;
  float bead;
  float beadPlace;
};

vec3 sunEclipse(vec2 p, SunFrame f, EclipseParams q) {
  float level = sunLevel(f, q.height);
  vec2 v = p - vec2(0.0, level - q.radius);
  float r = length(v);
  float edge = r - q.radius;
  vec2 dir = v / max(r, 0.0001);
  float pixel = 1.5 / sunUnit(f);
  float y = max(edge, 0.0);
  float t = 0.05 * f.time;

  vec3 light = vec3(0.0);
  if (edge > -pixel) {
    float bend = 0.5 * (sunNoise(dir * 3.0 + vec2(0.0, y * 1.5 - t)) - 0.5) * y;
    vec2 lane = vec2(dir.x - bend * dir.y, dir.y + bend * dir.x) * q.radius;
    float wide = sunNoise3(vec3(lane * 4.5, 3.0 + t));
    float mid = sunNoise3(vec3(lane * 15.0, y * 0.8 - 2.0 * t));
    float thin = sunNoise3(vec3(lane * 60.0, y * 2.0 - 3.0 * t));
    float hair = sunNoise3(vec3(lane * 130.0, y * 3.0 - 4.0 * t));
    float comb = mix(0.6, 0.35 + 0.9 * mid * mid + 0.55 * thin * thin + 0.35 * hair * hair, q.detail);
    float plume = smoothstep(0.2, 0.85, wide);
    float stretch = q.reach * (0.05 + 0.36 * plume) * (1.0 + 0.8 * f.energy);
    float corona = comb * (0.75 * exp(-y / stretch) + 0.5 * exp(-y / 0.03));

    light = sunHeat(f, 0.3 + 0.75 * exp(-y / 0.09)) * corona * q.corona;
    light += f.ember.rgb * 0.35 * q.corona * exp(-y / 0.4);
    light += f.core.rgb * q.ring * 1.2 * exp(-y / 0.005);
    light *= smoothstep(-pixel, pixel, edge);
  }

  float beadAngle = q.beadPlace + 0.02 * sin(0.13 * f.time);
  vec2 bead = v - q.radius * vec2(sin(beadAngle), cos(beadAngle));
  float b = length(bead);
  float spark = exp(-abs(bead.y) / 0.003) * exp(-abs(bead.x) / 0.16);
  float open = smoothstep(-0.006, 0.004, edge);
  float gem = 1.6 * exp(-sunSquare(b / 0.018)) * max(open, 0.25) + (0.4 * exp(-b / 0.05) + 0.6 * spark) * open;
  return light + f.core.rgb * gem * q.bead * (1.0 + f.energy) * f.rise;
}

fragment float4 sunEclipseFragment(SunVertex in [[stage_in]],
                               constant SunFrame& frame [[buffer(0)]],
                               constant EclipseParams& params [[buffer(1)]]) {
  float2 frag = float2(in.position.x, frame.size.y - in.position.y);
  return sunFinish(sunEclipse(sunPoint(frag, frame), frame, params), frag, frame);
}

"""#
