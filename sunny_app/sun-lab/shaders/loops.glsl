vec3 sunLoops(vec2 p, SunFrame f, LoopsParams q) {
  float level = sunLevel(f, q.height);
  vec2 v = p - vec2(0.0, level - q.radius);
  float r = length(v);
  float edge = r - q.radius;
  float turn = atan2(v.x, v.y) * q.radius;
  float pixel = 1.5 / sunUnit(f);
  float skin = 1.0 - smoothstep(-pixel, pixel, edge);

  vec3 light = f.ember.rgb * q.glow * 0.5 * exp(-max(edge, 0.0) / 0.22);
  light += f.flame.rgb * q.glow * 0.35 * exp(-max(edge, 0.0) / 0.05);

  for (int i = 0; i < COUNT_MAX; i++) {
    float id = float(i);
    if (id >= q.count || skin >= 1.0) {
      break;
    }
    float a = sunHash(vec2(id, 2.0));
    float b = sunHash(vec2(id, 13.0));
    float c = sunHash(vec2(id, 31.0));
    float slot = (id + 0.5) / q.count - 0.5;
    float place = slot * 1.05 + 0.12 * (a - 0.5) + 0.01 * sin(0.2 * f.time + 6.28 * b);
    float foot = q.size * (0.06 + 0.1 * b);
    float sway = q.lean * (a - 0.5) * 1.4 + 0.05 * sin(0.17 * f.time + 6.28 * c);
    float y = max(edge, 0.0) + 0.0005;
    float x = turn - place - sway * y;
    x += 0.012 * (sunNoise(vec2(y * 14.0 + id * 9.0, x * 14.0 + 0.15 * f.time)) - 0.5);
    float k = (x * x + y * y - foot * foot) / (2.0 * y);
    float apex = k + sqrt(k * k + foot * foot);
    float tall = apex / foot;

    float life = 0.55 + 0.45 * sin(f.time * (0.08 + 0.08 * c) + 6.28 * a);
    float top = (1.7 + 2.0 * c) * (0.75 + 0.35 * life + 0.5 * f.energy);
    float band = smoothstep(0.35, 0.8, tall) * (1.0 - smoothstep(top * 0.6, top * 1.15, tall));
    if (band <= 0.0) {
      continue;
    }
    float strands = sunNoise(vec2(tall * q.strands, id * 7.0 + 0.1 * f.time));
    strands = pow(strands, 3.0) * 1.6 + 0.35 * sunNoise(vec2(tall * q.strands * 3.1, id * 3.0));
    float way = atan2(y, x);
    float plasma = sunNoise(vec2(way * 5.0 - f.time * q.flow * (0.5 + 0.5 * b), floor(tall * 5.0) + id * 11.0));
    float lit = band * strands * (0.45 + 1.1 * plasma) * (0.5 + 0.6 * life);
    lit *= 0.55 + 0.8 * exp(-y / (0.6 * foot));
    light += sunHeat(f, 0.38 + 0.65 * lit) * lit * q.bright * step(0.0, edge);
    light += f.ember.rgb * band * 0.1 * q.bright;
  }

  if (skin > 0.0) {
    float cells = sunCloud3(vec3(v * 16.0 + vec2(0.1 * f.time, 0.0), 0.12 * f.time));
    float deep = exp(min(edge, 0.0) / 0.16);
    vec3 body = sunHeat(f, 0.12 + 0.5 * cells * deep + 0.3 * deep * deep) * (0.25 + 0.75 * deep);
    light = mix(light, body, skin);
  }
  light += f.core.rgb * q.rim * exp(-abs(edge) / 0.004) * (0.7 + 0.5 * f.energy);
  return light;
}
