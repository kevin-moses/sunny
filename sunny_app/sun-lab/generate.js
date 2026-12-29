const fs = require('fs');
const path = require('path');

const { DESIGNS, FRAME_CONTROLS, FRAME_FIELDS, PALETTE } = require('./designs');

const SHADERS = path.join(__dirname, 'shaders');
const read = (name) => fs.readFileSync(path.join(SHADERS, name), 'utf8');

const OUTSIDE_DIALECT =
  /\b(uniform|inout|out|const|mat[234]|mod|texture|thread|device|constant|half|kernel|vertex|fragment|atan|dFdx|dFdy|fwidth|gl_\w+)\b/;

function readShared(name) {
  const source = read(name);
  const match = OUTSIDE_DIALECT.exec(source);
  if (match !== null) {
    throw new Error(`${name} uses "${match[0]}", which does not mean the same in GLSL and Metal`);
  }
  return source;
}

const capital = (id) => id[0].toUpperCase() + id.slice(1);
const paramsType = (design) => `${capital(design.id)}Params`;
const entryPoint = (design) => `sun${capital(design.id)}`;

function paramsStruct(design) {
  const fields = design.params.map(({ key }) => `  float ${key};`).join('\n');
  return `struct ${paramsType(design)} {\n${fields}\n};\n`;
}

function frameStruct() {
  if ((2 + FRAME_FIELDS.length) % 4 !== 0) {
    throw new Error(
      'Metal aligns the colours to 16 bytes: size and FRAME_FIELDS must fill whole float4s',
    );
  }
  const fields = FRAME_FIELDS.map((key) => `  float ${key};`);
  const colours = Object.keys(PALETTE).map((key) => `  vec4 ${key};`);
  return `struct SunFrame {\n${['  vec2 size;', ...fields, ...colours].join('\n')}\n};\n`;
}

const loopLimits = (design) =>
  design.params
    .filter(({ step }) => step === 1)
    .map(({ key, max }) => `#define ${key.toUpperCase()}_MAX ${max}\n`)
    .join('');

const designBody = (design) =>
  `${loopLimits(design)}${paramsStruct(design)}\n${readShared(`${design.id}.glsl`)}`;

const fillHost = (host, design) =>
  host.replaceAll('PARAMS_TYPE', paramsType(design)).replaceAll('DESIGN', entryPoint(design));

const COMMON = `${frameStruct()}\n${readShared('common.glsl')}`;

const webglFragment = (design) =>
  [read('prelude.glsl'), COMMON, designBody(design), fillHost(read('host.frag'), design)].join(
    '\n',
  );

const metalLibrary = (designs = DESIGNS) =>
  [
    read('prelude.metal'),
    COMMON,
    read('host.metal'),
    ...designs.flatMap((design) => [
      designBody(design),
      fillHost(read('host.fragment.metal'), design),
    ]),
  ].join('\n');

const startValue = (controls, key) => controls.find((control) => control.key === key)?.value ?? 0;
const swiftFloat = (name, value) => `    var ${name}: Float = ${value}`;
const swiftColour = ([name, hex]) => {
  const channels = [1, 3, 5].map((at) => `0x${hex.slice(at, at + 2)}`);
  return `    var ${name} = SIMD4<Float>(${channels.join(', ')}, 0xFF) / 0xFF`;
};

const swiftModule = (design) => `struct SunFrame {
    var size = SIMD2<Float>(1, 1)
${FRAME_FIELDS.map((key) => swiftFloat(key, startValue(FRAME_CONTROLS, key))).join('\n')}
${Object.entries(PALETTE).map(swiftColour).join('\n')}
}

struct ${paramsType(design)} {
${design.params.map(({ key, value }) => swiftFloat(key, value)).join('\n')}
}

enum ${capital(design.id)}Tuning {
    static let crest: Float = ${startValue(FRAME_CONTROLS, 'crest')}
    static let speed: Float = ${startValue(FRAME_CONTROLS, 'speed')}
}

let ${design.id}ShaderSource = #"""
${metalLibrary([design])}
"""#
`;

module.exports = { webglFragment, metalLibrary, swiftModule, entryPoint, paramsType };
