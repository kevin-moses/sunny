vec3 sunHalo(vec2 p, SunFrame f, HaloParams q) {
  float level = sunLevel(f, q.height);
  float breath = 1.0 + q.breath * 0.05 * sin(0.7 * f.time) + 0.05 * f.energy;
  vec2 v = p - vec2(0.0, level - q.radius);
  float size = q.radius * breath;
  float edge = length(v) - size;
  float y = max(edge, 0.0);

  float soft = 0.004 + 0.12 * q.softness;
  float disc = 1.0 - smoothstep(-soft, soft, edge);
  float shade = clamp(-edge / size, 0.0, 1.0);
  vec3 body = mix(f.gold.rgb, f.flame.rgb, smoothstep(0.0, 0.75, shade));
  body = mix(body, f.core.rgb, 0.3 * exp(-shade / 0.1)) * 1.1;

  float phase = y / q.spacing - 0.12 * f.time;
  float cell = fract(phase);
  float tread = smoothstep(0.0, 0.06 + 0.5 * q.softness, cell) * (1.0 - cell);
  float falloff = exp(-y / (0.34 * q.reach * (1.0 + 0.6 * f.energy)));
  float wave = mix(0.55, 0.15 + 1.25 * tread, q.rings);
  wave = mix(wave, 1.3, exp(-y / 0.04));
  vec3 air = mix(f.ember.rgb, f.flame.rgb, falloff * falloff) * falloff * wave * 0.75;

  float dust = sunHash(floor(p * 420.0) + vec2(floor(f.time * 8.0), 0.0)) - 0.5;
  vec3 light = mix(air, body, disc);
  return light * (1.0 + q.grain * 0.7 * dust);
}
