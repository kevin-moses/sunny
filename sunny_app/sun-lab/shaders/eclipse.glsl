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
