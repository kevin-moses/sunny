# Panel test sketches

These sketches check that a Waveshare 13.3 inch e-Paper (K) works on the Waveshare e-Paper ESP32 Driver Board (classic ESP32), before the [display proof of concept](../display_poc/README.md) is uploaded. Run them in this order:

1. `panel_check` shows white, black, then a test pattern. Serial prints PASS or FAIL for each refresh.
2. `partial_refresh` changes a clock with 3 rounds of 5 partial refreshes, and prints how long each takes. The clock should change without a flash and leave no trace of the old digits.
3. `grey_frame` shows four grey bars, then after 15 seconds a sample Sunny page. The bars should be four clearly different shades.

## Setup

- Set switch 1 on the board to A (3R) and switch 2 to ON. Uploads fail when switch 2 is off.
- Unplug the board before you connect or remove the panel cable.
- The libraries are GxEPD2 and Adafruit GFX. In the Arduino IDE, the board is ESP32 Dev Module. `arduino-cli` needs the `esp32:esp32` core.

## Run

From this folder, with the sketch name changed as needed and the port replaced with yours (`arduino-cli board list` shows it):

```bash
arduino-cli compile -b esp32:esp32:esp32 -u -p /dev/cu.usbmodem5B910715561 panel_check
```

```bash
arduino-cli monitor -p /dev/cu.usbmodem5B910715561 -c baudrate=115200
```

Each sketch runs once and puts the panel to sleep. Press the EN button to run it again.

## Panel limits

- Waveshare asks for a full refresh after about 5 partial refreshes, or ghosting builds up and can become permanent.
- It also asks for at least 180 seconds between refreshes in normal use. These sketches go faster, so don't leave one restarting in a loop.
- Do not leave the panel powered without sleeping it. The high voltage damages it.

## Choosing which Sunny screen `grey_frame` shows

`grey_frame/frame_data.h` holds one of the backend's sample pages. To change it, run this from `sunny_backend`, then upload `grey_frame` again:

```bash
npx tsx scripts/buildDisplayTestFrame.ts due today
```

`due` is the name of the sample and `today` is the page (`now` or `today`). A wrong name prints the list.

## Code sources

`grey_frame/packed_frame.h` decodes the packed format described in `notes/HANDOFF.md`. `grey_frame/grey_panel.h` uses the 4 grey waveform from Waveshare's `EPD_13in3k.c`.
