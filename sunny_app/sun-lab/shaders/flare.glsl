float sunBlades(vec2 v, float sides, float turn) {
  float slice = 6.2831853 / sides;
  float a = atan2(v.y, v.x) + turn;
  return cos(floor(0.5 + a / slice) * slice - a) * length(v);
}

vec3 sunFlare(vec2 p, SunFrame f, FlareParams q) {
  vec2 sun = vec2(q.side + 0.02 * sin(f.time * 0.11), sunLevel(f, q.height));
  vec2 v = p - sun;
  float r = length(v);
  vec2 dir = v / max(r, 0.0001);
  float power = 1.0 + 0.7 * f.energy;
  float breath = 0.06 * f.time;

  float coarse = sunNoise3(vec3(dir * 6.0, breath));
  float fine = sunNoise3(vec3(dir * 26.0, 7.0 + breath * 1.7));
  float hair = sunNoise3(vec3(dir * 70.0, 13.0 + breath));
  float burst = 0.4 * coarse * coarse + 1.1 * pow(fine, 4.0) + 0.7 * pow(hair, 7.0);
  float spokes = q.burst * burst * exp(-r / (0.5 * q.reach * power));

  vec3 light = sunHeat(f, 0.38 + 0.55 * exp(-r / 0.22)) * spokes * 1.5;
  light += f.ember.rgb * q.glow * 0.5 * exp(-r / 0.55);
  light += f.gold.rgb * q.glow * 0.7 * exp(-r / 0.13);
  light += f.core.rgb * power * 2.2 * exp(-sunSquare(sunSquare(r / (0.085 * q.disc + 0.001))));
  light += f.flame.rgb * q.streak * 0.8 * exp(-abs(v.y) / 0.006) * exp(-abs(v.x) / 0.45);

  vec2 middle = vec2(-0.25 * q.side, 0.5 * f.size.y / sunUnit(f));
  vec2 axis = middle - sun;
  vec3 ghosts = vec3(0.0);
  for (int i = 0; i < 9; i++) {
    float id = float(i);
    float a = sunHash(vec2(id, 5.0));
    float b = sunHash(vec2(id, 11.0));
    float c = sunHash(vec2(id, 23.0));
    float place = 0.35 + 0.19 * id + 0.08 * a;
    float size = q.ghostSize * mix(0.018, 0.2, b * b) * (0.7 + 0.12 * id);
    vec2 g = p - sun - axis * place;
    float shape = sunBlades(g, floor(q.sides + 0.5), 0.35 + 0.02 * f.time);
    float fill = 1.0 - smoothstep(size * 0.93, size, shape);
    float ring = exp(-sunSquare((shape - size * 0.95) / (0.04 * size + 0.002)));
    float glint = 0.65 + 0.35 * sin(f.time * (0.2 + 0.3 * c) + 6.28 * a);
    vec3 tint = mix(f.flame.rgb, f.gold.rgb, c);
    ghosts += tint * glint * (fill * (0.35 + 0.65 * shape / size) + 0.5 * ring) * mix(0.42, 0.07, b);
  }
  float shaft = exp(-sunSquare((v.x * axis.y - v.y * axis.x) / (length(axis) * (0.03 + 0.1 * r))));
  float forward = max(dot(v, axis), 0.0) / length(axis);
  ghosts += f.ember.rgb * shaft * 0.35 * smoothstep(0.0, 0.2, forward) * exp(-forward / 0.7);
  return light + ghosts * q.ghosts * power * f.rise;
}
