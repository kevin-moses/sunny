#include <Adafruit_GFX.h>
#include <Fonts/FreeSansBold18pt7b.h>
#include <Fonts/FreeSansBold24pt7b.h>
#include <GxEPD2_BW.h>
#include <SPI.h>

constexpr int8_t PIN_SCLK = 13;
constexpr int8_t PIN_MOSI = 14;
constexpr int8_t PIN_CS = 15;
constexpr int8_t PIN_DC = 27;
constexpr int8_t PIN_RST = 26;
constexpr int8_t PIN_BUSY = 25;

constexpr uint32_t SERIAL_BAUD = 115200;
constexpr uint32_t SPI_HZ = 4000000;
constexpr uint16_t RESET_PULSE_MS = 2;

constexpr int ROUNDS = 3;
constexpr int PARTIALS_PER_ROUND = 5;
constexpr uint32_t BETWEEN_PARTIALS_MS = 2000;
constexpr uint32_t INSPECT_GHOSTING_MS = 8000;

constexpr uint16_t BLACK = 0;
constexpr uint16_t WHITE = 1;

using Panel = GxEPD2_1330_GDEM133T91;
constexpr int16_t W = Panel::WIDTH;
constexpr int16_t H = Panel::HEIGHT;

struct Area {
  int16_t x, y, w, h;
};

constexpr Area CLOCK_AREA = {160, 160, 640, 200};
constexpr Area TRACK_AREA = {160, 440, 640, 80};
constexpr Area CHANGED_AREA = {160, 160, 640, 360};
constexpr int16_t BLOCK_STEP = TRACK_AREA.w / (PARTIALS_PER_ROUND + 1);
static_assert(CHANGED_AREA.x % 8 == 0 && CHANGED_AREA.w % 8 == 0, "partial areas must be byte aligned");

SPIClass panelSpi(HSPI);
Panel panel(PIN_CS, PIN_DC, PIN_RST, PIN_BUSY);

void drawClock(GFXcanvas1 &canvas, int minute) {
  constexpr uint8_t SCALE = 4;
  char text[6];
  snprintf(text, sizeof(text), "12:%02d", minute);
  int16_t left, top;
  uint16_t width, height;
  canvas.setFont(&FreeSansBold24pt7b);
  canvas.setTextSize(SCALE);
  canvas.getTextBounds(text, 0, 0, &left, &top, &width, &height);
  canvas.setCursor(CLOCK_AREA.x + (CLOCK_AREA.w - width) / 2 - left,
                   CLOCK_AREA.y + (CLOCK_AREA.h - height) / 2 - top);
  canvas.print(text);
  canvas.setTextSize(1);
}

void drawScene(GFXcanvas1 &canvas, int minute, int step) {
  canvas.fillScreen(WHITE);
  canvas.setTextColor(BLACK);
  canvas.setTextWrap(false);
  canvas.drawRect(0, 0, W, H, BLACK);
  canvas.setFont(&FreeSansBold18pt7b);
  canvas.setCursor(40, 70);
  canvas.print("Partial refresh: look for ghosts of old digits");
  drawClock(canvas, minute);
  canvas.fillRect(TRACK_AREA.x + step * BLOCK_STEP, TRACK_AREA.y, BLOCK_STEP, TRACK_AREA.h, BLACK);
}

void fullRefresh(GFXcanvas1 &canvas) {
  panel.writeImageForFullRefresh(canvas.getBuffer(), 0, 0, W, H);
  const uint32_t started = millis();
  panel.refresh(false);
  Serial.printf("full refresh: %lu ms\n", (unsigned long)(millis() - started));
}

void partialRefresh(GFXcanvas1 &canvas, const Area &area) {
  const uint8_t *pixels = canvas.getBuffer();
  const uint32_t started = millis();
  panel.writeImagePart(pixels, area.x, area.y, W, H, area.x, area.y, area.w, area.h);
  const uint32_t written = millis();
  panel.refresh(area.x, area.y, area.w, area.h);
  const uint32_t refreshed = millis();
  panel.writeImagePartAgain(pixels, area.x, area.y, W, H, area.x, area.y, area.w, area.h);
  Serial.printf("  partial refresh: %lu ms (transfer %lu ms)\n", (unsigned long)(refreshed - written),
                (unsigned long)(written - started));
}

void runRounds(GFXcanvas1 &canvas) {
  int minute = 30;
  for (int round = 1; round <= ROUNDS; round++) {
    Serial.printf("round %d of %d\n", round, ROUNDS);
    drawScene(canvas, minute, 0);
    fullRefresh(canvas);
    for (int step = 1; step <= PARTIALS_PER_ROUND; step++) {
      delay(BETWEEN_PARTIALS_MS);
      minute++;
      drawScene(canvas, minute, step);
      partialRefresh(canvas, CHANGED_AREA);
    }
    panel.powerOff();
    Serial.println("  look for ghosting now, before the next full refresh");
    delay(INSPECT_GHOSTING_MS);
  }
  drawScene(canvas, minute, PARTIALS_PER_ROUND);
  fullRefresh(canvas);
}

void setup() {
  Serial.begin(SERIAL_BAUD);
  Serial.println("\nSunny partial refresh test");
  GFXcanvas1 canvas(W, H);
  if (canvas.getBuffer() == nullptr) {
    Serial.println("FAIL: not enough memory for the picture.");
    return;
  }
  panelSpi.begin(PIN_SCLK, -1, PIN_MOSI, -1);
  panel.selectSPI(panelSpi, SPISettings(SPI_HZ, MSBFIRST, SPI_MODE0));
  panel.init(0, false, RESET_PULSE_MS, false);
  runRounds(canvas);
  panel.hibernate();
  Serial.println("Done. The panel is asleep.");
}

void loop() {}
