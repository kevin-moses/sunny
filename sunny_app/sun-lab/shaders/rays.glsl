vec3 sunRays(vec2 p, SunFrame f, RaysParams q) {
  vec2 v = p - vec2(0.0, sunLevel(f, q.height));
  float below = step(v.y, 0.0);
  float depth = abs(v.y);
  v = vec2(v.x, depth * mix(1.0, 1.7, below));
  float r = length(v);
  float power = 1.0 + 0.8 * f.energy;

  vec3 light = vec3(0.0);
  for (int i = 0; i < BEAMS_MAX; i++) {
    float id = float(i);
    if (id >= q.beams) {
      break;
    }
    float a = sunHash(vec2(id, 3.0));
    float b = sunHash(vec2(id, 17.0));
    float c = sunHash(vec2(id, 29.0));
    float slot = (id + 0.5 + 0.8 * (a - 0.5)) / q.beams * 2.0 - 1.0;
    float angle = slot * q.spread + 0.05 * sin(f.time * (0.15 + 0.25 * b) + 6.28 * c);
    vec2 dir = vec2(sin(angle), cos(angle));
    float along = max(dot(v, dir), 0.0);
    float across = abs(v.x * dir.y - v.y * dir.x);
    float width = 0.0015 + along * q.thickness * (0.006 + 0.09 * b * b * b);
    float beam = exp(-sunSquare(across / width));
    float veil = 0.35 * exp(-across / (width * 2.2 + 0.004));
    float flicker = 0.45 + 0.9 * sunNoise(vec2(f.time * 0.3 + 40.0 * c, id));
    float part = mix(1.0, smoothstep(0.0, 0.6, abs(angle)), q.part);
    float fade = exp(-along / (q.reach * (0.35 + 0.9 * c) * power));
    float lit = (beam + veil) * flicker * part * fade * smoothstep(0.0, 0.03, along);
    float tone = 0.42 + 0.35 * a + 0.5 * exp(-along / 0.3);
    light += sunHeat(f, tone) * lit * (0.35 + 0.5 * b);
  }

  float smoke = 0.6 + 0.8 * sunCloud(p * 2.2 - vec2(0.0, 0.08 * f.time));
  light += f.flame.rgb * q.haze * smoke * 0.42 * exp(-r / 0.42);
  light *= mix(1.0, q.mirror * exp(-depth / 0.16), below);

  float glint = exp(-depth / 0.004) * exp(-abs(v.x) / 0.22) + 0.3 * exp(-depth / 0.02) * exp(-abs(v.x) / 0.4);
  light += f.gold.rgb * q.streak * glint * power;
  light += f.core.rgb * q.source * power * (0.9 * exp(-sunSquare(r / 0.045)) + 0.25 * exp(-r / 0.09));
  return light;
}
