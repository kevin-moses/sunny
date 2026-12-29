const fs = require('fs');
const path = require('path');

const theme = require('../src/theme/colors.ts');
const { DESIGNS, FRAME_CONTROLS, FRAME_FIELDS, PALETTE, SUN_COLOURS } = require('./designs');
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
  sunColours: SUN_COLOURS,
  buttons: [...theme.PALETTE, { name: 'Cream', color: theme.BACKGROUND }],
});

const fill = (page, marker, text) => page.replace(marker, () => text);
const source = (name) => fs.readFileSync(path.join(__dirname, 'page', name), 'utf8');

const themeCss = `:root {
  --paper: ${theme.BACKGROUND};
  --ink: ${theme.colors.text};
  --grey: ${theme.colors.secondaryText};
  --panel: ${theme.colors.separator};
  --on-accent: ${theme.colors.onAccent};
  --accent: ${theme.CORE_YELLOW};
  --amber: ${theme.ACCENT_TEXT_ON_LIGHT};
}
`;

const page = [
  ['/*STYLE*/', `${themeCss}${source('lab.css')}`],
  ['/*DATA*/', data.replaceAll('<', '\\u003c')],
  ['/*SCRIPT*/', `${source('renderer.js')}\n${source('lab.js')}`],
].reduce((html, [marker, text]) => fill(html, marker, text), source('index.html'));

fs.mkdirSync(DIST, { recursive: true });
fs.writeFileSync(path.join(DIST, 'index.html'), page);
fs.writeFileSync(path.join(DIST, 'SunShaders.metal'), metalLibrary());
console.log(`Wrote ${DIST}/index.html and SunShaders.metal`);
