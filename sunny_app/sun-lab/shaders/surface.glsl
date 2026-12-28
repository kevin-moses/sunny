vec3 sunSurface(vec2 p, SunFrame f, SurfaceParams q) {
  float level = sunLevel(f, q.height);
  float t = f.time * 0.05;
  vec2 u = p * q.scale + vec2(0.0, -0.6 * t);
  float first = sunCloud(u + vec2(0.0, t));
  vec3 haze = f.ember.rgb * 0.3 * q.glow * exp(-max(p.y - level, 0.0) / 0.4) * (0.6 + 0.6 * first);
  if (p.y - level - 0.375 * q.fray >= 0.3 * q.fade) {
    return haze;
  }

  vec2 a = vec2(first, sunCloud(u + vec2(5.2, 1.3 - t)));
  vec2 w = u + q.warp * 2.0 * (a - vec2(0.5));
  vec2 b = vec2(sunCloud(w * 1.7 + vec2(1.7, 9.2 + t)), sunCloud(w * 1.7 + vec2(8.3, 2.8 - t)));
  float body = sunCloud(w + q.warp * 1.6 * (b - vec2(0.5)));
  float fibres = sunCloud(vec2(4.5, 4.5) * w + 5.0 * q.warp * (b - vec2(0.5)));

  float mottle = sunCloud(w * 9.0 + 3.0 * b);
  float heat = 0.34 + q.contrast * (0.7 * (body - 0.5) + 1.0 * (fibres - 0.5) + 0.8 * (mottle - 0.5));
  float filament = sunRidge(sunNoise(w * 0.8 + vec2(31.0, 7.0) + 0.7 * b));
  heat -= q.filaments * 0.26 * smoothstep(0.88, 1.0, filament);
  float plages = smoothstep(0.6, 0.95, sunNoise(u * 0.75 + vec2(3.0, 12.0) + 0.5 * a));
  heat += q.plage * plages * (0.2 + 0.9 * fibres) * (1.0 + 0.8 * f.energy);

  float eaten = p.y - level + q.fray * 0.55 * (body - 0.5) + q.fray * 0.2 * (fibres - 0.5);
  float cover = 1.0 - smoothstep(-0.55 * q.fade, 0.3 * q.fade, eaten);
  float lip = cover * (1.0 - cover) * 4.0;
  heat = heat * (0.35 + 0.65 * cover) + 0.1 * f.energy;
  vec3 light = sunHeat(f, max(heat, 0.0)) * cover * cover;
  light += f.ember.rgb * 0.25 * lip;
  return light + haze;
}
