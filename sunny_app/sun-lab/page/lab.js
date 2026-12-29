{
  const $ = (id) => document.getElementById(id);
  const STORE = 'sunny.sunLab';
  const KEYBOARD = 0.394;
  const TAU = Math.PI * 2;
  const canvas = $('view');
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false });
  const calmMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const form = (title, subtitle, middle) =>
    `<div class="form"><b>${title}</b><p>${subtitle}</p>${middle}</div>`;
  const button = (label) => `<i><span>${label}</span></i>`;
  const field = (text) => `<u><span>${text}</span></u>`;
  const keys = (letters) => [...letters].map((key) => `<s><span>${key}</span></s>`).join('');
  const keyboard = `<div class="keyboard">${['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM']
    .map((letters) => `<div>${keys(letters)}</div>`)
    .join('')}</div>`;
  const SCREENS = {
    welcome: {
      label: 'Welcome',
      html: form(
        'Welcome to Sunny',
        'Who is using this phone?',
        button("I'm a family caregiver") + button("Set up a senior's device"),
      ),
    },
    code: {
      label: 'Join code',
      typing: true,
      html: form(
        'Connect to your family',
        'Enter the code from the Sunny caregiver app.',
        field('K7QM 4T') + button('Connect'),
      ),
    },
    bare: { label: 'Background only', html: '' },
  };

  const startValues = (specs) => Object.fromEntries(specs.map(({ key, value }) => [key, value]));
  const freshSettings = (design) => ({
    ...startValues(design.params),
    ...startValues(LAB.controls),
  });
  const state = {
    design: LAB.designs[0].id,
    screen: 'welcome',
    button: LAB.buttons[0].name,
    colours: { ...LAB.palette },
    defaultColours: LAB.palette,
    sharpness: matchMedia('(max-width:699px)').matches ? 0.5 : 0.75,
    settings: Object.fromEntries(LAB.designs.map((design) => [design.id, freshSettings(design)])),
  };

  function restore() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE));
      if (saved === null) return;
      for (const design of LAB.designs) {
        const target = state.settings[design.id];
        for (const [key, value] of Object.entries(saved.settings?.[design.id] ?? {})) {
          if (typeof target[key] === typeof value) target[key] = value;
        }
      }
      if (state.settings[saved.design]) state.design = saved.design;
      if (SCREENS[saved.screen]) state.screen = saved.screen;
      if (JSON.stringify(saved.defaultColours) === JSON.stringify(LAB.palette))
        Object.assign(state.colours, saved.colours);
      if (LAB.buttons.some(({ name }) => name === saved.button)) state.button = saved.button;
      if (saved.sharpness >= 0.25 && saved.sharpness <= 1) state.sharpness = saved.sharpness;
    } catch (error) {
      console.warn('Saved settings could not be read', error);
    }
  }

  function save() {
    try {
      localStorage.setItem(STORE, JSON.stringify(state));
    } catch (error) {
      console.warn('Settings could not be saved', error);
    }
  }

  const current = () => LAB.designs.find(({ id }) => id === state.design);
  const settings = () => state.settings[state.design];

  const paletteKeys = Object.keys(LAB.palette);
  const draw = sunRenderer(gl, { frameFields: LAB.frameFields, paletteKeys });

  const motion = {
    time: 20,
    last: 0,
    typing: 0,
    sunriseAt: null,
    talking: false,
    paused: calmMotion,
  };
  const ease = (x) => 1 - (1 - x) ** 3;

  function riseNow(now, target) {
    if (motion.sunriseAt === null) return target;
    const progress = Math.min((now - motion.sunriseAt) / 4500, 1);
    if (progress === 1) motion.sunriseAt = null;
    return target * ease(progress);
  }

  function energyNow(now, base) {
    if (!motion.talking) return base;
    const seconds = now / 1000;
    const phrase = Math.max(0, Math.sin(seconds * 0.9) + 0.45);
    const syllable =
      0.55 + 0.3 * Math.sin(seconds * TAU * 1.1) + 0.15 * Math.sin(seconds * TAU * 1.9);
    return Math.min(1, base + phrase * syllable * 0.7);
  }

  function fail(error) {
    $('failure').hidden = false;
    $('failure').textContent = error.message;
  }

  const rate = { frames: 0, since: 0 };
  function measure(now, width, height) {
    rate.frames++;
    if (now - rate.since < 1000) return;
    const fps = Math.round((rate.frames * 1000) / (now - rate.since));
    $('rate').textContent = `${fps} frames a second at ${width} by ${height} pixels`;
    Object.assign(rate, { frames: 0, since: now });
  }

  function thumbnails() {
    motion.picture = null;
    const width = 108;
    const height = 204;
    for (const design of LAB.designs) {
      canvas.width = width;
      canvas.height = height;
      draw(
        design,
        { ...freshSettings(design), ...state.colours, time: 20, lift: 0, calm: 0 },
        width,
        height,
      );
      const thumb = $(`pick-${design.id}`).firstElementChild;
      thumb.width = width;
      thumb.height = height;
      thumb.getContext('2d').drawImage(canvas, 0, 0);
    }
  }

  function tick(now) {
    const elapsed = Math.min((now - motion.last) / 1000, 0.1);
    motion.last = now;
    const values = settings();
    if (!motion.paused) motion.time += elapsed * values.speed;
    const box = canvas.getBoundingClientRect();
    const scale = Math.min(devicePixelRatio, 3) * state.sharpness;
    const width = Math.max(1, Math.round(box.width * scale));
    const height = Math.max(1, Math.round(box.height * scale));
    if (canvas.width !== width || canvas.height !== height)
      Object.assign(canvas, { width, height });
    const typing = SCREENS[state.screen].typing ? 1 : 0;
    motion.typing += (typing - motion.typing) * (calmMotion ? 1 : 1 - Math.exp(-elapsed * 7));
    const risen = values.rise * (1 - motion.typing) + values.rise * values.crest * motion.typing;
    const frame = {
      ...values,
      ...state.colours,
      time: motion.time,
      lift: motion.typing * KEYBOARD,
      rise: riseNow(now, risen),
      energy: energyNow(now, values.energy),
    };
    const picture = JSON.stringify([state.design, width, height, frame]);
    if (picture === motion.picture) {
      requestAnimationFrame(tick);
      return;
    }
    motion.picture = picture;
    try {
      draw(current(), frame, width, height);
    } catch (error) {
      fail(error);
      return;
    }
    measure(now, width, height);
    requestAnimationFrame(tick);
  }

  const shown = (value, step) => (step >= 1 ? String(value) : value.toFixed(2));
  function slider({ key, label, min, max, step }, values) {
    const row = document.createElement('label');
    row.className = 'slider';
    row.htmlFor = `set-${key}`;
    row.innerHTML = `<span>${label}</span><output>${shown(values[key], step)}</output><input id="set-${key}" type="range" min="${min}" max="${max}" step="${step}" value="${values[key]}">`;
    row.lastElementChild.addEventListener('input', ({ target }) => {
      values[key] = target.valueAsNumber;
      row.children[1].textContent = shown(target.valueAsNumber, step);
      save();
    });
    return row;
  }

  function swatch(key) {
    const row = document.createElement('label');
    row.innerHTML = `${key[0].toUpperCase()}${key.slice(1)}<input id="set-${key}" type="color" value="${state.colours[key]}">`;
    row.lastElementChild.addEventListener('input', ({ target }) => {
      state.colours[key] = target.value;
      markSunColours();
      save();
    });
    return row;
  }

  function showDesign() {
    const design = current();
    $('name').textContent = design.name;
    $('about').textContent = design.about;
    $('params').replaceChildren(...design.params.map((spec) => slider(spec, settings())));
    $('controls').replaceChildren(...LAB.controls.map((spec) => slider(spec, settings())));
    $('colours').replaceChildren(...paletteKeys.map(swatch));
    markSunColours();
    for (const { id } of LAB.designs)
      $(`pick-${id}`).setAttribute('aria-current', String(id === design.id));
  }

  function markPressed(group, chosen) {
    for (const button of $(group).children)
      button.setAttribute('aria-pressed', String(button.value === chosen));
  }

  function swatchButton(name, colours, onClick) {
    const button = document.createElement('button');
    button.className = 'swatch';
    button.value = name;
    button.innerHTML = colours.map((colour) => `<i style="background:${colour}"></i>`).join('');
    button.append(name);
    button.addEventListener('click', onClick);
    return button;
  }

  function markSunColours() {
    const match = LAB.sunColours.find(({ colours }) =>
      paletteKeys.every((key) => colours[key] === state.colours[key]),
    );
    markPressed('sunColours', match?.name);
  }

  function showScreen() {
    const { html, typing } = SCREENS[state.screen];
    $('screen').innerHTML = typing ? html + keyboard : html;
    $('screen').classList.toggle('typing', typing === true);
    const chosen = LAB.buttons.find(({ name }) => name === state.button);
    $('screen').style.setProperty('--button', chosen.color);
    markPressed('buttons', state.button);
    markPressed('screens', state.screen);
  }

  function choose(id) {
    state.design = id;
    history.replaceState(null, '', `#${id}`);
    showDesign();
    save();
  }

  function followHash() {
    const id = location.hash.slice(1);
    if (!state.settings[id]) return;
    state.design = id;
    showDesign();
  }

  function toggle(id, key) {
    const show = () => $(id).setAttribute('aria-pressed', String(motion[key]));
    show();
    $(id).addEventListener('click', () => {
      motion[key] = !motion[key];
      show();
    });
  }

  function applyPreset(preset) {
    Object.assign(settings(), freshSettings(current()), preset);
    showDesign();
    save();
  }

  async function copy(text, done) {
    try {
      await navigator.clipboard.writeText(text);
      $('status').textContent = done;
    } catch {
      $('status').textContent = 'The browser refused to copy. Try again after clicking the page.';
    }
  }

  function changed(design) {
    const fresh = freshSettings(design);
    return Object.fromEntries(
      Object.entries(settings()).filter(([key, value]) => value !== fresh[key]),
    );
  }

  $('designs').innerHTML = LAB.designs
    .map(
      ({ id, name }) =>
        `<button id="pick-${id}" aria-label="${name}" title="${name}"><canvas></canvas></button>`,
    )
    .join('');
  $('screens').innerHTML = Object.entries(SCREENS)
    .map(([id, { label }]) => `<button id="screen-${id}" value="${id}">${label}</button>`)
    .join('');
  for (const { id } of LAB.designs) $(`pick-${id}`).addEventListener('click', () => choose(id));
  for (const id of Object.keys(SCREENS))
    $(`screen-${id}`).addEventListener('click', () => {
      state.screen = id;
      showScreen();
      save();
    });
  $('buttons').replaceChildren(
    ...LAB.buttons.map(({ name, color }) =>
      swatchButton(name, [color], () => {
        state.button = name;
        showScreen();
        save();
      }),
    ),
  );
  $('sunColours').replaceChildren(
    ...LAB.sunColours.map(({ name, colours }) =>
      swatchButton(name, [colours.ember, colours.flame, colours.gold], () => {
        Object.assign(state.colours, colours);
        thumbnails();
        showDesign();
        save();
      }),
    ),
  );
  $('sunrise').addEventListener('click', () => {
    motion.sunriseAt = performance.now();
  });
  toggle('talk', 'talking');
  toggle('pause', 'paused');
  $('quiet').addEventListener('click', () => applyPreset(current().quiet));
  $('reset').addEventListener('click', () => applyPreset({}));
  $('copySettings').addEventListener('click', () =>
    copy(
      JSON.stringify(
        {
          design: state.design,
          changed: changed(current()),
          all: settings(),
          colours: state.colours,
        },
        null,
        2,
      ),
      'Settings copied. Paste them into the chat.',
    ),
  );
  $('copyMetal').addEventListener('click', () => copy(current().metal, 'Metal source copied.'));
  $('tune').addEventListener('click', () => {
    const open = document.body.classList.toggle('tuning');
    $('tune').textContent = open ? 'Close' : 'Tune';
    $('tune').setAttribute('aria-expanded', String(open));
  });
  addEventListener('hashchange', followHash);

  restore();
  $('sharpness').append(
    slider({ key: 'sharpness', label: 'Render scale', min: 0.25, max: 1, step: 0.05 }, state),
  );
  document.documentElement.style.setProperty('--keyboard', `${KEYBOARD * 100}%`);
  showDesign();
  showScreen();
  followHash();
  if (gl === null) fail(new Error('This browser has no WebGL 2.'));
  else {
    try {
      thumbnails();
      requestAnimationFrame(tick);
    } catch (error) {
      fail(error);
    }
  }
}
