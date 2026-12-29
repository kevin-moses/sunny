const {
  ACCENT_TEXT_ON_LIGHT,
  BACKGROUND,
  CORE_YELLOW,
  PALETTE: ACCENTS,
} = require('../src/theme/colors.ts');

const param = (key, label, min, max, value) => ({ key, label, min, max, value, step: 0.01 });
const count = (key, label, min, max, value) => ({ key, label, min, max, value, step: 1 });

const FRAME_CONTROLS = [
  param('rise', 'Sunrise', 0, 1, 1),
  param('crest', 'Sunrise while typing', 0, 1, 0.3),
  param('energy', 'Voice energy', 0, 1, 0),
  param('speed', 'Speed', 0, 3, 1),
  param('exposure', 'Exposure', 0.2, 2.5, 1),
  param('calm', 'Darken behind text', 0, 1, 0.5),
];

const DEEP_AMBER = ACCENTS.find(({ name }) => name === 'Deep amber').color;

const SUN_COLOURS = [
  {
    name: 'All yellow',
    colours: {
      ember: ACCENT_TEXT_ON_LIGHT,
      flame: DEEP_AMBER,
      gold: CORE_YELLOW,
      core: BACKGROUND,
    },
  },
  {
    name: 'Amber dusk',
    colours: { ember: '#8F3A00', flame: '#F58A00', gold: CORE_YELLOW, core: BACKGROUND },
  },
  {
    name: 'Red sun',
    colours: { ember: '#A81C06', flame: '#F0620F', gold: '#FABF39', core: '#FFF3D6' },
  },
];
const PALETTE = SUN_COLOURS[0].colours;

const DESIGNS = [
  {
    id: 'eclipse',
    name: 'Eclipse',
    about: 'The black screen is the moon: a thin ring, a combed corona, one diamond bead.',
    params: [
      param('height', 'Horizon height', 0, 1.2, 0.31),
      param('radius', 'Disc radius', 0.3, 3, 0.92),
      param('ring', 'Ring', 0, 2, 0.8),
      param('corona', 'Corona', 0, 3, 1.28),
      param('reach', 'Streamer length', 0.1, 3, 1.16),
      param('detail', 'Combed detail', 0, 1, 1),
      param('bead', 'Diamond bead', 0, 2, 1.45),
      param('beadPlace', 'Bead position', -0.8, 0.8, 0.36),
    ],
    quiet: { ring: 0.4, corona: 0.6, detail: 0.4, bead: 0.2, speed: 0.5 },
  },
  {
    id: 'limb',
    name: 'Limb',
    about:
      'The edge of the sun through a solar telescope: granulated disc, hairline rim, glowing air.',
    params: [
      param('height', 'Horizon height', 0, 1.2, 0.5),
      param('radius', 'Disc radius', 0.4, 3, 0.78),
      param('grain', 'Granule scale', 6, 90, 60),
      param('contrast', 'Surface contrast', 0, 2, 0.75),
      param('rim', 'Rim light', 0, 2, 0.8),
      param('spicules', 'Spicules', 0, 3, 1),
      param('glow', 'Atmosphere', 0, 2.5, 1),
    ],
    quiet: { contrast: 0.45, rim: 0.4, glow: 0.7, height: 0.32, exposure: 0.7, speed: 0.5 },
  },
  {
    id: 'rays',
    name: 'First light',
    about: 'Beams thrown up from a point on the horizon, with a faint reflection on the floor.',
    params: [
      param('height', 'Horizon height', 0, 1.2, 0.34),
      count('beams', 'Beams', 4, 32, 24),
      param('spread', 'Spread', 0.2, 1.57, 1.25),
      param('thickness', 'Beam width', 0.2, 3, 1),
      param('reach', 'Beam length', 0.1, 2, 0.75),
      param('part', 'Part in the middle', 0, 1, 0.6),
      param('haze', 'Haze', 0, 2, 0.7),
      param('source', 'Source', 0, 2, 1),
      param('streak', 'Horizon streak', 0, 2, 0.8),
      param('mirror', 'Floor reflection', 0, 1, 0.4),
    ],
    quiet: {
      beams: 12,
      thickness: 2.2,
      reach: 0.5,
      source: 0.5,
      streak: 0.3,
      exposure: 0.7,
      speed: 0.5,
    },
  },
  {
    id: 'flare',
    name: 'Lens',
    about: 'A low sun shot into the lens: fine starburst and aperture ghosts climbing the screen.',
    params: [
      param('height', 'Sun height', 0, 1.2, 0.3),
      param('side', 'Sun position', -0.5, 0.5, 0.26),
      param('disc', 'Sun size', 0, 3, 0.8),
      param('burst', 'Starburst', 0, 3, 1.2),
      param('reach', 'Starburst length', 0.1, 2, 0.9),
      param('glow', 'Glow', 0, 2, 0.8),
      param('streak', 'Anamorphic streak', 0, 2, 0.5),
      param('ghosts', 'Ghosts', 0, 2, 0.4),
      param('ghostSize', 'Ghost size', 0.2, 2.5, 1.4),
      count('sides', 'Aperture blades', 5, 9, 6),
    ],
    quiet: { burst: 0.6, ghosts: 0.35, streak: 0.1, disc: 0.5, exposure: 0.7, speed: 0.5 },
  },
  {
    id: 'surface',
    name: 'Surface',
    about:
      'Close enough to fill the frame: churning plasma with bright regions, burning off into black.',
    params: [
      param('height', 'Fill height', 0, 2, 0.8),
      param('scale', 'Scale', 0.8, 8, 3.4),
      param('warp', 'Turbulence', 0, 2, 0.5),
      param('contrast', 'Contrast', 0, 2, 1),
      param('filaments', 'Dark filaments', 0, 2, 1),
      param('plage', 'Bright regions', 0, 2, 0.9),
      param('fray', 'Frayed edge', 0, 2, 0.8),
      param('fade', 'Fade length', 0.05, 1.5, 0.6),
      param('glow', 'Glow above', 0, 2, 0.5),
    ],
    quiet: { contrast: 0.55, plage: 0.4, filaments: 0.4, height: 0.5, exposure: 0.65, speed: 0.5 },
  },
  {
    id: 'loops',
    name: 'Prominence',
    about: 'Plasma running along magnetic arches that stand on a dark, glowing limb.',
    params: [
      param('height', 'Horizon height', 0, 1.2, 0.3),
      param('radius', 'Disc radius', 0.4, 4, 1.4),
      count('count', 'Arches', 1, 7, 5),
      param('size', 'Arch size', 0.2, 3, 1.7),
      param('strands', 'Strands', 1, 24, 9),
      param('flow', 'Plasma flow', 0, 3, 1),
      param('lean', 'Lean', 0, 2, 0.8),
      param('bright', 'Arch brightness', 0, 3, 1.5),
      param('rim', 'Rim light', 0, 2, 0.8),
      param('glow', 'Atmosphere', 0, 2, 0.7),
    ],
    quiet: { count: 3, bright: 0.8, flow: 0.4, rim: 0.4, exposure: 0.8, speed: 0.5 },
  },
  {
    id: 'halo',
    name: 'Halo',
    about: 'A flat paper sun in the app colours, with slow rings of warm air moving outward.',
    params: [
      param('height', 'Horizon height', 0, 1.2, 0.4),
      param('radius', 'Disc radius', 0.2, 2, 0.46),
      param('softness', 'Softness', 0, 1, 0.12),
      param('rings', 'Rings', 0, 1, 0.7),
      param('spacing', 'Ring spacing', 0.03, 0.5, 0.15),
      param('reach', 'Air reach', 0.1, 3, 1),
      param('breath', 'Breathing', 0, 2, 0.6),
      param('grain', 'Paper grain', 0, 1, 0.25),
    ],
    quiet: { rings: 0.25, softness: 0.4, exposure: 0.7, reach: 0.8, speed: 0.5 },
  },
];

const FRAME_FIELDS = ['time', 'rise', 'energy', 'lift', 'exposure', 'calm'];

const APP_DESIGN = DESIGNS.find(({ id }) => id === 'eclipse');

module.exports = {
  APP_DESIGN,
  FRAME_FIELDS,
  FRAME_CONTROLS,
  SUN_COLOURS,
  PALETTE,
  DESIGNS,
};
