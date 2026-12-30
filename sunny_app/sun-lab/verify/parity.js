const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');

const { DESIGNS, FRAME_CONTROLS, FRAME_FIELDS, PALETTE } = require('../designs');
const { entryPoint, metalLibrary, paramsType, webglFragment } = require('../generate');

const WIDTH = 197;
const HEIGHT = 426;
const TIMES = [3.7, 61.3];
const ENERGY = 0.4;
const LIFT = 0.1;
const MEAN_LIMIT = 0.25;
const OUTLIER_LIMIT = 0.002;
const OUTLIER_STEP = 8;

const RENDERER = path.join(__dirname, '..', 'page', 'renderer.js');
const PALETTE_KEYS = Object.keys(PALETTE);
const FRAME_FLOATS = 2 + FRAME_FIELDS.length + 4 * PALETTE_KEYS.length;

const startValues = (specs) => Object.fromEntries(specs.map(({ key, value }) => [key, value]));
const valuesFor = (design, time) => ({
  ...startValues(FRAME_CONTROLS),
  ...startValues(design.params),
  ...PALETTE,
  energy: ENERGY,
  lift: LIFT,
  time,
});

const channels = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
const packed = (design, values) => [
  WIDTH,
  HEIGHT,
  ...FRAME_FIELDS.map((key) => values[key]),
  ...PALETTE_KEYS.flatMap((key) => [...channels(values[key]), 1]),
  ...design.params.map(({ key }) => values[key]),
];

function asCpuSource(metal) {
  return metal
    .replace('#include <metal_stdlib>\nusing namespace metal;', '#include "metal_on_cpu.h"')
    .replace(/\[\[[^\]]+\]\]/g, '')
    .replace(/(\d+\.\d+)(?!\d)/g, '$1f');
}

function cpuMain() {
  const cases = DESIGNS.map(
    (design, index) =>
      `if (design == ${index}) { ${paramsType(design)} q; std::memcpy(&q, params, sizeof q); ` +
      `static_assert(sizeof(q) == ${design.params.length * 4}, "params are packed"); ` +
      `c = ${entryPoint(design)}Fragment(at, f, q); }`,
  ).join('\n');
  return `
int main(int argc, char** argv) {
  static_assert(sizeof(SunFrame) == ${FRAME_FLOATS * 4}, "frame layout");
  int design = std::atoi(argv[1]);
  std::vector<float> numbers;
  for (int i = 2; i < argc; i++) numbers.push_back(std::strtof(argv[i], nullptr));
  SunFrame f;
  std::memcpy(&f, numbers.data(), sizeof f);
  const float* params = numbers.data() + ${FRAME_FLOATS};
  int w = numbers[0], h = numbers[1];
  std::vector<unsigned char> out;
  for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
    SunVertex at;
    at.position = make4(x + 0.5f, y + 0.5f, 0.0f, 1.0f);
    float4 c = make4(0.0f, 0.0f, 0.0f, 0.0f);
    ${cases}
    for (int k = 0; k < 3; k++) out.push_back(std::lround(c[k] * 255.0f));
  }
  std::fwrite(out.data(), 1, out.size(), stdout);
}
`;
}

function buildCpu(dir) {
  const source = path.join(dir, 'parity.cpp');
  const binary = path.join(dir, 'parity');
  fs.writeFileSync(source, `#include <cstring>\n${asCpuSource(metalLibrary())}${cpuMain()}`);
  execFileSync('clang++', ['-std=c++17', '-O2', '-I', __dirname, source, '-o', binary], {
    stdio: 'inherit',
  });
  return binary;
}

function drawInPage({ design, values, frameFields, paletteKeys, width, height }) {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const gl = canvas.getContext('webgl2');
  sunRenderer(gl, { frameFields, paletteKeys })(design, values, width, height);
  const pixels = new Uint8Array(width * height * 4);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  return Array.from(pixels);
}

function compare(cpu, web) {
  let total = 0;
  let outliers = 0;
  let brightness = 0;
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      for (let k = 0; k < 3; k++) {
        const a = cpu[(y * WIDTH + x) * 3 + k];
        const b = web[((HEIGHT - 1 - y) * WIDTH + x) * 4 + k];
        total += Math.abs(a - b);
        brightness += b;
        if (Math.abs(a - b) > OUTLIER_STEP) outliers++;
      }
    }
  }
  const count = WIDTH * HEIGHT * 3;
  return { mean: total / count, outliers: outliers / count, brightness: brightness / count };
}

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sun-parity-'));
  const binary = buildCpu(dir);
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.addScriptTag({ path: RENDERER });
  let failed = false;
  for (const [index, design] of DESIGNS.entries()) {
    for (const time of TIMES) {
      const values = valuesFor(design, time);
      const args = [index, ...packed(design, values)].map(String);
      const cpu = execFileSync(binary, args, { maxBuffer: 1 << 24 });
      const web = await page.evaluate(drawInPage, {
        design: { ...design, fragment: webglFragment(design) },
        values,
        frameFields: FRAME_FIELDS,
        paletteKeys: PALETTE_KEYS,
        width: WIDTH,
        height: HEIGHT,
      });
      const { mean, outliers, brightness } = compare(cpu, web);
      const ok = mean < MEAN_LIMIT && outliers < OUTLIER_LIMIT && brightness > 1;
      failed ||= !ok;
      console.log(
        `${ok ? 'ok  ' : 'FAIL'} ${design.id.padEnd(8)} t=${time} mean ${mean.toFixed(4)}/255, ` +
          `${(outliers * 100).toFixed(3)}% off by more than ${OUTLIER_STEP}, brightness ${brightness.toFixed(1)}`,
      );
    }
  }
  await browser.close();
  fs.rmSync(dir, { recursive: true });
  process.exitCode = failed ? 1 : 0;
}

main();
