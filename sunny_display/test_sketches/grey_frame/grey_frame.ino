#include <SPI.h>

#include "frame_data.h"
#include "grey_panel.h"
#include "packed_frame.h"

constexpr int8_t PIN_SCLK = 13;
constexpr int8_t PIN_MOSI = 14;
constexpr int8_t PIN_CS = 15;
constexpr int8_t PIN_DC = 27;
constexpr int8_t PIN_RST = 26;
constexpr int8_t PIN_BUSY = 25;

constexpr uint32_t SERIAL_BAUD = 115200;
constexpr uint32_t SPI_HZ = 4000000;
constexpr uint16_t RESET_PULSE_MS = 2;
constexpr uint32_t LOOK_AT_BARS_MS = 15000;

SPIClass panelSpi(HSPI);
GreyPanel panel(PIN_CS, PIN_DC, PIN_RST, PIN_BUSY);

void readBarsRow(uint16_t, uint8_t *row) {
  constexpr uint8_t FOUR_PIXELS_OF_LEVEL[] = {0x00, 0x55, 0xAA, 0xFF};
  constexpr size_t BAR_BYTES = GreyPanel::ROW_BYTES / 4;
  for (size_t at = 0; at < GreyPanel::ROW_BYTES; at++) row[at] = FOUR_PIXELS_OF_LEVEL[at / BAR_BYTES];
}

bool isIntact(PackedFrame &frame) {
  if (!frame.matches(GreyPanel::WIDTH, GreyPanel::HEIGHT)) return false;
  uint8_t row[GreyPanel::ROW_BYTES];
  frame.rewind();
  for (uint16_t y = 0; y < GreyPanel::HEIGHT; y++) {
    if (!frame.read(row, sizeof(row))) return false;
  }
  return frame.atEnd();
}

void showFrame(PackedFrame &frame) {
  const uint32_t started = millis();
  panel.show([&frame](uint16_t y, uint8_t *row) {
    if (y == 0) frame.rewind();
    frame.read(row, GreyPanel::ROW_BYTES);
  });
  Serial.printf("Sunny frame shown after %lu ms\n", (unsigned long)(millis() - started));
}

void setup() {
  panelSpi.begin(PIN_SCLK, -1, PIN_MOSI, -1);
  panel.selectSPI(panelSpi, SPISettings(SPI_HZ, MSBFIRST, SPI_MODE0));
  panel.init(SERIAL_BAUD, false, RESET_PULSE_MS, false);
  Serial.println("\nSunny grey test: black, dark grey, light grey, white from left to right");
  panel.show(readBarsRow);
  panel.sleep();
  delay(LOOK_AT_BARS_MS);

  PackedFrame frame(FRAME_DATA, sizeof(FRAME_DATA));
  if (!isIntact(frame)) {
    Serial.println("FAIL: frame_data.h is not a valid 960 x 680 frame with 4 greys");
    return;
  }
  showFrame(frame);
  panel.sleep();
  Serial.println("Done. The panel is asleep.");
}

void loop() {}
