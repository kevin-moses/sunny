# Sun background

Dec 28, 2026. A set of animated sun backgrounds for the phone's intro and setup screens: black screen, light coming up from the bottom edge. Eclipse in the All yellow colours is the chosen design, and its settings are the defaults in `designs.js`. The designs are tuned in a web page built from `sunny_app/sun-lab`.

## Designs

| Design | What it draws |
|---|---|
| Eclipse | A black disc with a ring, a corona and one bright bead |
| Limb | The edge of the solar disc: granules, dark filaments, a thin rim, spicules, glowing air above |
| First light | Beams from a point on the horizon, with a floor reflection |
| Lens | A low sun with a starburst and a chain of aperture ghosts |
| Surface | A close view of plasma that breaks up into black |
| Prominence | Plasma moving along magnetic arches above a dark limb |
| Halo | A flat sun in the app's yellows, with rings that move outward |

Every design also takes `rise` (0 is before dawn, 1 is fully up), `energy` (0 to 1, meant for the voice level), four palette colours, exposure, and `calm`, which darkens the upper screen behind text. Each has a "quiet" preset.

## Colours

The build reads the background, accents and dark amber from `src/theme/colors.ts`, so the page follows the app's theme after a rebuild. The page has three sets of sun colours, listed in `designs.js`:

- All yellow, the default: only colours from the app's theme.
- Amber dusk: the app's yellow and cream over a burnt orange that is not in the app's palette. It gives some designs more depth, most of all Surface.
- Red sun: the colours from before the app moved to yellow.

## Commands

From `sunny_app/sun-lab`:

- `npm run build` writes `dist/index.html` (the tuning page, one file) and `dist/SunShaders.metal`.
- `npm run verify` checks the Metal port. Both need Node 22.18 or later, which can load the TypeScript theme file. The check also needs `clang++` and Playwright (`npm install`, then `npx playwright install chromium`).

To add a slider or change a range or default, edit `designs.js`; the build generates the parameter struct for both languages from it.

## Shared shader files and the Metal port

Each design is one `.glsl` file that is valid in both GLSL ES 3.00 and the Metal Shading Language. `generate.js` puts a different prelude and entry point around the same text for each target.

Rules for the shared files:

- Vector types are `vec2`, `vec3`, `vec4`. The Metal prelude defines them as `float2`, `float3`, `float4`.
- Use `atan2(y, x)`. The GLSL prelude maps it to `atan`.
- No `mod` (the two languages differ for negative numbers), matrices, `out` parameters, derivatives, textures or global constants. The build stops if one appears.
- Pass a vector to every argument of `max`, `min`, `clamp` and `pow` when the first is a vector.
- The host passes everything in. Functions read no uniforms.

Buffer layout:

- `SunFrame` is 96 bytes: `size` (2 floats), `time`, `rise`, `energy`, `lift`, `exposure`, `calm`, then four `float4` colours.
- A design's parameters are packed floats in the order that `designs.js` lists them.
- `time` is in seconds, already multiplied by the speed setting, so changing the speed does not make the picture jump.
- `lift` raises the horizon. It is a fraction of the screen height, so the app passes keyboard height divided by screen height.
- Metal's pixel origin is the top left and WebGL's is the bottom left. The Metal entry point flips `y`.

`verify/parity.js` compiles the generated Metal text as C++ through a small vector shim (`metal_on_cpu.h`), renders every design on the CPU at two times, and compares the pixels with WebGL. This checks the maths and the buffer layout. It does not replace Apple's compiler: the `.metal` file has not been compiled with Xcode or run on a phone.

## In the app

`src/components/EclipseBackdrop.tsx` puts Eclipse behind the setup screens. `SignedOutFlow` has one behind the welcome, caregiver sign-in and join code screens, and `CaregiverOnboardingScreen` has its own. The local Expo module `modules/sunny-sun` does the drawing:

| File | What it does |
|---|---|
| `ios/EclipseView.swift` | An `MTKView` at 30 frames a second and 0.75 of the screen's resolution. It follows the keyboard, and pauses when it is off screen |
| `ios/EclipseMotion.swift` | Where the horizon is and how it moves when the keyboard opens |
| `ios/EclipseRenderer.swift` | Compiles the shader once per launch, off the main thread, and draws |
| `ios/Eclipse.generated.swift` | The shader, the two buffer structs and the tuned settings. `npm run build` in `sun-lab` writes it, so do not edit it by hand |

- After a change to `designs.js`, an Eclipse shader or a theme colour, run `npm run build` in `sun-lab`. A Jest test fails while the generated file is out of date. The change reaches a phone only with a new native build.
- The shader is compiled from source on the phone. CocoaPods adds a pod's `.metal` files as resources, and Xcode 26 needs a separate Metal toolchain download to compile them. The screen is black until the shader is ready. If compiling fails, the screen stays black, the form still works, and the error is in the device log under the category `EclipseView`.
- One view stays mounted while the signed-out screens change, so the corona does not jump or flash.
- The picture stops moving when Reduce Motion is on, and always on the join code screen (`still`), because that screen is on the senior's phone.
- The layer's colour space is sRGB, to match the web page.
- A dev client built before this module was added cannot draw it, so rebuild with `npx expo prebuild --platform ios --clean`.

The Swift was checked on Linux: the motion code and buffer layout were compiled and run, and the view and renderer were type-checked against stand-ins for Apple's frameworks. It has not been built with Xcode or run on a phone, so its look, speed and battery use there are unknown.

## Findings that affect the app

- The join code and email screens open with the keyboard up, which hides the bottom 40% of the phone. The page moves the horizon to the top of the keyboard and lowers the sun, so that only its crest shows. With the sun at full height, the subtitle's lowest contrast was 2.9:1 on Surface and 3.6:1 on First light. Lowered, every design is at 7.6:1 or more.
- These figures come from the brightest pixel behind the text in one frame per design, so a moving design can go a little lower. On the welcome screen the subtitle's lowest contrast is 6.9:1 (Lens) with `energy` at 0 and 3.6:1 (Lens) with `energy` at 1.
- Eclipse was also measured over about a minute of its motion. The subtitle's lowest contrast was 12.5:1 on the welcome screen, 8.3:1 there with `energy` at 1, and 11.1:1 on the join code screen.
- Text that can sit over the corona (labels, errors, inputs and text buttons) has a black backing at 70%. Its contrast stays at 4.5:1 or more over the brightest colour of the sun, and `colors.test.ts` checks this.
- `SENIOR_UI_RESEARCH.md` recommends a light ground and no animation for seniors. Most setup screens are read by a caregiver, but the join code screen is on the senior's phone.
- Yellow buttons are close in colour to a yellow sun. The page can show the buttons in any of the app's four accents or in the cream of the background.
- The page starts paused when Reduce Motion is on.
