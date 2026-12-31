# Display proof of concept

Sunny helps an older person with memory loss through their day. This Arduino sketch shows Sunny's pages on the Waveshare 13.3 inch e-ink panel: Now, with the task that is due, Today, with the day's list, Good to know, with the family's notes and phone numbers, and Coming up, with the next appointments. The backend draws the pages and the sketch downloads them.

The board is Waveshare's e-Paper ESP32 Driver Board (classic ESP32). It has no buttons or sound, so tasks are marked done from the senior's phone or from the caregiver's app. The full device described in `notes/SPEC.md` has Done and Talk keys and runs ESP-IDF firmware on an ESP32-S3.

## Setup

You need `arduino-cli` with the `esp32:esp32` core and the GxEPD2 and Adafruit GFX libraries. Set the board's switches and check the panel with the [test sketches](../test_sketches/README.md) first.

1. From `sunny_backend`, run the backend. It can be stopped once it has pushed the code; the display talks to the deployment, not to your computer.

   ```bash
   npx convex dev
   ```

2. Still in `sunny_backend`, pair the display with your dev household. If you have no dev household, run `npx tsx scripts/caregiver.ts setup` first.

   ```bash
   npx tsx scripts/caregiver.ts pair-display
   ```

   This registers a new display and writes the backend's address and the display's token to `device_credentials.h` in this folder. To use another household on the dev deployment, add `--household <id>`, with the id from the `households` table in the Convex dashboard.

3. Copy `wifi_credentials.example.h` to `wifi_credentials.h` in this folder and fill it in. The ESP32 only joins 2.4 GHz networks.

4. From the repo root, upload the sketch and watch the log. Replace the port with yours, which `arduino-cli board list` shows.

   ```bash
   arduino-cli compile -b esp32:esp32:esp32 -u -p /dev/cu.usbmodem5B910715561 sunny_display/display_poc
   ```

   ```bash
   arduino-cli monitor -p /dev/cu.usbmodem5B910715561 -c baudrate=115200
   ```

The log shows `device info: 204` and `now: 200`, and the panel changes from "Starting up" to the Now page.

Git ignores both credentials files. Pairing again registers another display with a new token, so upload the sketch again afterwards. The old display stays in the household until a caregiver removes it.

## Power

Plug the board into a USB wall charger. It stays on Wi-Fi all the time, so a battery would not last, and many power banks switch off when a device draws this little.

## Screen updates and errors

- The sketch asks the backend for changes once a minute and repaints when the page changed or it is time to turn. When Now is the only page, it is repainted every 10 minutes.
- It shows Now for 10 minutes, then Today for 3 minutes if the day has at least two items. When the household has notes or phone numbers for the display, it goes back to Now for 10 minutes and then shows Good to know for 3. If there are appointments in the next 30 days, Now and then Coming up follow in the same way. The backend names the pages in the `Sunny-Pages` header of each page. While a page other than Now is up, a task that becomes due can take up to 3 minutes to appear on Now. If a page change fails, the sketch tries it again after a minute.
- These times are constants in `display_poc.ino`. The backend also sends timings (`tuning` in `GET /device/state`), which the sketch does not read.
- Each check costs three Convex function calls and about 7 KB of database traffic, measured on 2026-12-30. Once a minute comes to about 130,000 calls and 0.3 GB in 30 days.
- Waveshare recommends at least 180 seconds between refreshes. Page changes are at least 180 seconds apart. A change to the page being shown is painted at the next check, so two refreshes can be closer than that.
- Pages are black and white and change with a partial refresh, which does not flash. After every 5 partial refreshes, one full refresh clears any ghosting. The panel is reset before each full refresh, so a panel that stops responding gets another start within about 40 minutes.
- When the backend can't be reached, the last page stays up. After 10 minutes (1 minute after a restart) the panel says that Sunny can't connect, and the sketch keeps trying. It retries every 5 seconds for the first 2 minutes, then once a minute.
- After 30 minutes without the backend, the board restarts and tries again. It also restarts when the sketch has been frozen for 5 minutes. After such a restart the panel keeps what it showed until the sketch has something new to show.
- When the backend refuses the token, the panel says that the display needs to be paired again. The sketch keeps trying once a minute. If the message stays, repeat steps 2 and 4.

## Memory

The picture buffer (81,600 bytes, one black and white screen) must be allocated in `setup()`, before Wi-Fi starts. As a global object it is allocated before FreeRTOS starts, which leaves too little memory for the system's first task, and the board restarts in a loop (`vApplicationGetIdleTaskMemory` assert). With Wi-Fi and HTTPS connected, about 93 KB stays free on the classic ESP32.
