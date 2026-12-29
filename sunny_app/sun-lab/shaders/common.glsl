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
