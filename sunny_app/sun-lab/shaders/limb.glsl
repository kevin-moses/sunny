vec3 sunLimb(vec2 p, SunFrame f, LimbParams q) {
  float level = sunLevel(f, q.height);
  vec2 v = (p - vec2(0.0, level - q.radius)) / q.radius;
  float r = length(v);
  float edge = (r - 1.0) * q.radius;
  float pixel = 1.5 / sunUnit(f);
  float turn = atan2(v.x, v.y) * q.radius;

  float blades = sunNoise3(vec3(turn * 70.0, edge * 9.0 - f.time * 0.35, f.time * 0.25));
  float tufts = sunNoise3(vec3(turn * 9.0, 4.0, f.time * 0.12));
  float reach = q.spicules * (0.35 + f.energy) * (0.006 + 0.075 * tufts * tufts * blades);
  float skin = 1.0 - smoothstep(-pixel, pixel + reach, edge);

  float rim = exp(-abs(edge) / (0.002 + 0.003 * q.rim));
  vec3 body = vec3(0.0);
  if (skin > 0.0) {
    float z = sqrt(max(1.0 - r * r, 0.0));
    vec3 n = vec3(v.x + 0.012 * f.time, v.y, z) * q.radius;
    float drift = 0.1 * f.time;
    vec3 warp = vec3(sunNoise3(n * 5.0 + vec3(drift)), sunNoise3(n * 5.0 + vec3(9.0 - drift)), 0.5);
    vec3 cell = n * q.grain + (warp - vec3(0.5)) * 2.0;
    float fine = sunCloud3(cell + vec3(0.0, 0.0, 2.0 * drift));
    float veins = sunRidge(sunNoise3(cell * 0.32 + vec3(20.0)));
    float dark = smoothstep(0.93, 1.0, sunRidge(sunNoise3(n * 4.6 + warp * 2.6))) * smoothstep(0.45, 0.7, warp.x);
    float spots = smoothstep(0.62, 0.9, sunNoise3(n * 4.0 + vec3(41.0)));

    float heat = 0.6 + q.contrast * (1.15 * (fine - 0.5) + 0.16 * (veins - 0.5) - 0.28 * dark);
    heat += 0.3 * spots * fine + 0.12 * f.energy;
    heat *= mix(1.0, 0.8 + 0.2 * z, q.contrast);
    float bank = 0.22 * exp(min(edge, 0.0) / 0.03);
    body = sunHeat(f, heat) * 0.85 + mix(f.gold.rgb, f.core.rgb, 0.5) * (rim + bank) * q.rim;
  }

  vec3 halo = vec3(0.0);
  if (skin < 1.0) {
    float away = max(edge, 0.0);
    float air = 0.4 * exp(-away / 0.03) + 0.34 * exp(-away / (0.32 * q.glow + 0.01));
    float murk = 0.65 + 0.7 * sunCloud(p * 1.6 + vec2(0.03 * f.time, -0.05 * f.time));
    halo = mix(f.ember.rgb, f.flame.rgb, exp(-away / 0.08)) * air * murk;
    halo += f.gold.rgb * rim * q.rim * 0.8;
    halo *= 1.0 + 0.6 * f.energy;
  }

  return mix(halo, body, skin);
}
