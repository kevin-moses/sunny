const fs = require('fs');
const path = require('path');

const { DESIGNS, FRAME_CONTROLS, FRAME_FIELDS, PALETTE } = require('./designs');
const { metalLibrary, webglFragment } = require('./generate');

const DIST = path.join(__dirname, 'dist');

const designs = DESIGNS.map((design) => ({
  ...design,
  fragment: webglFragment(design),
  metal: metalLibrary([design]),
}));
const data = JSON.stringify({
  designs,
  controls: FRAME_CONTROLS,
  frameFields: FRAME_FIELDS,
  palette: PALETTE,
});

const fill = (page, marker, text) => page.replace(marker, () => text);
const source = (name) => fs.readFileSync(path.join(__dirname, 'page', name), 'utf8');

const page = [
  ['/*STYLE*/', source('lab.css')],
  ['/*DATA*/', data.replaceAll('<', '\\u003c')],
  ['/*SCRIPT*/', `${source('renderer.js')}\n${source('lab.js')}`],
].reduce((html, [marker, text]) => fill(html, marker, text), source('index.html'));

fs.mkdirSync(DIST, { recursive: true });
fs.writeFileSync(path.join(DIST, 'index.html'), page);
fs.writeFileSync(path.join(DIST, 'SunShaders.metal'), metalLibrary());
console.log(`Wrote ${DIST}/index.html and SunShaders.metal`);
