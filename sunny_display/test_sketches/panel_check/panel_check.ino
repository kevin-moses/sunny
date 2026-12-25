#include <Adafruit_GFX.h>
#include <Fonts/FreeSansBold12pt7b.h>
#include <Fonts/FreeSansBold18pt7b.h>
#include <Fonts/FreeSansBold24pt7b.h>
#include <Fonts/FreeSansBold9pt7b.h>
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
constexpr uint32_t SHORTEST_REAL_REFRESH_MS = 1000;
constexpr uint32_t BUSY_TIMEOUT_MS = 10000;
constexpr uint32_t LOOK_MS = 3000;

constexpr uint16_t BLACK = 0;
constexpr uint16_t WHITE = 1;

using Panel = GxEPD2_1330_GDEM133T91;
constexpr int16_t W = Panel::WIDTH;
constexpr int16_t H = Panel::HEIGHT;

SPIClass panelSpi(HSPI);
Panel panel(PIN_CS, PIN_DC, PIN_RST, PIN_BUSY);

bool refreshAndReport(const char *stage) {
  const uint32_t started = millis();
  panel.refresh(false);
  const uint32_t elapsed = millis() - started;
  Serial.printf("[%s] full refresh took %lu ms\n", stage, (unsigned long)elapsed);
  if (elapsed < SHORTEST_REAL_REFRESH_MS) {
    Serial.println("FAIL: BUSY never went high. Reseat the panel cable, then check switch 1 is on A.");
    return false;
  }
  if (elapsed >= BUSY_TIMEOUT_MS) {
    Serial.println("FAIL: BUSY stayed high. Reseat the panel cable, then power cycle the board.");
    return false;
  }
  Serial.println("PASS: the panel controller answered.");
  return true;
}

bool showSolid(const char *stage, uint8_t fill) {
  panel.writeScreenBufferAgain(fill);
  return refreshAndReport(stage);
}

void drawLabel(GFXcanvas1 &canvas, const GFXfont *font, int16_t x, int16_t baseline, const char *text) {
  canvas.setFont(font);
  canvas.setCursor(x, baseline);
  canvas.print(text);
}

void drawRightLabel(GFXcanvas1 &canvas, const GFXfont *font, int16_t right, int16_t baseline, const char *text) {
  int16_t left, top;
  uint16_t width, height;
  canvas.setFont(font);
  canvas.getTextBounds(text, 0, baseline, &left, &top, &width, &height);
  drawLabel(canvas, font, right - left - width, baseline, text);
}

void drawChecker(GFXcanvas1 &canvas, int16_t left, int16_t top, int16_t size, int16_t cell) {
  for (int16_t y = 0; y < size; y++) {
    for (int16_t x = 0; x < size; x++) {
      if ((x / cell + y / cell) % 2 == 0) canvas.drawPixel(left + x, top + y, BLACK);
    }
  }
}

void drawPattern(GFXcanvas1 &canvas) {
  canvas.fillScreen(WHITE);
  canvas.setTextColor(BLACK);
  canvas.setTextWrap(false);

  canvas.drawRect(0, 0, W, H, BLACK);
  canvas.drawRect(8, 8, W - 16, H - 16, BLACK);

  drawLabel(canvas, &FreeSansBold18pt7b, 24, 52, "TOP LEFT");
  drawRightLabel(canvas, &FreeSansBold18pt7b, W - 24, 52, "TOP RIGHT");
  drawLabel(canvas, &FreeSansBold18pt7b, 24, H - 28, "BOTTOM LEFT");
  drawRightLabel(canvas, &FreeSansBold18pt7b, W - 24, H - 28, "BOTTOM RIGHT");

  constexpr int16_t PATCH = 160;
  constexpr int16_t PATCH_TOP = 110;
  constexpr int16_t PATCH_STEP = 224;
  constexpr int16_t CELLS[] = {1, 2, 4, 8};
  int16_t left = 64;
  for (int16_t cell : CELLS) {
    drawChecker(canvas, left, PATCH_TOP, PATCH, cell);
    char label[16];
    snprintf(label, sizeof(label), "%d px", cell);
    drawLabel(canvas, &FreeSansBold12pt7b, left, PATCH_TOP + PATCH + 32, label);
    left += PATCH_STEP;
  }

  drawLabel(canvas, &FreeSansBold9pt7b, 64, 370, "9 pt: Take your morning pills. 12:30");
  drawLabel(canvas, &FreeSansBold12pt7b, 64, 410, "12 pt: Take your morning pills. 12:30");
  drawLabel(canvas, &FreeSansBold18pt7b, 64, 462, "18 pt: Take your morning pills. 12:30");
  drawLabel(canvas, &FreeSansBold24pt7b, 64, 528, "24 pt: Morning pills. 12:30");

  canvas.fillCircle(W / 2, 590, 40, BLACK);
  canvas.drawCircle(W / 2 + 110, 590, 40, BLACK);
  canvas.fillRect(W / 2 - 150, 550, 80, 80, BLACK);
}

bool showPattern() {
  GFXcanvas1 canvas(W, H);
  if (canvas.getBuffer() == nullptr) {
    Serial.println("FAIL: not enough memory for the picture.");
    return false;
  }
  drawPattern(canvas);
  panel.writeImageForFullRefresh(canvas.getBuffer(), 0, 0, W, H);
  return refreshAndReport("pattern");
}

bool runCheck() {
  if (!showSolid("white", 0xFF)) return false;
  delay(LOOK_MS);
  if (!showSolid("black", 0x00)) return false;
  delay(LOOK_MS);
  return showPattern();
}

void setup() {
  Serial.begin(SERIAL_BAUD);
  Serial.println("\nSunny panel check: white, black, then a test pattern");
  panelSpi.begin(PIN_SCLK, -1, PIN_MOSI, -1);
  panel.selectSPI(panelSpi, SPISettings(SPI_HZ, MSBFIRST, SPI_MODE0));
  panel.init(0, false, RESET_PULSE_MS, false);
  const bool passed = runCheck();
  panel.hibernate();
  Serial.println(passed ? "Done. The panel is asleep and keeps the pattern." : "Stopped. The panel is asleep.");
}

void loop() {}
