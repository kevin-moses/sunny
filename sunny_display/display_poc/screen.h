#pragma once

#include <Adafruit_GFX.h>
#include <Fonts/FreeSansBold18pt7b.h>
#include <Fonts/FreeSansBold24pt7b.h>
#include <GxEPD2_BW.h>
#include <SPI.h>

#include <memory>

#include "board.h"

class Screen {
 public:
  static constexpr uint16_t WIDTH = GxEPD2_1330_GDEM133T91::WIDTH;
  static constexpr uint16_t HEIGHT = GxEPD2_1330_GDEM133T91::HEIGHT;

  bool begin() {
    canvas_ = std::make_unique<GFXcanvas1>(WIDTH, HEIGHT);
    if (pixels() == nullptr) return false;
    spi_.begin(board::PANEL_SCLK, -1, board::PANEL_MOSI, -1);
    panel_.selectSPI(spi_, SPISettings(board::PANEL_SPI_HZ, MSBFIRST, SPI_MODE0));
    return true;
  }

  uint8_t *pixels() { return canvas_->getBuffer(); }

  void show() {
    if (partialsLeft_ == 0) {
      panel_.init(0, false, board::PANEL_RESET_PULSE_MS, false);
      panel_.writeImageForFullRefresh(pixels(), 0, 0, WIDTH, HEIGHT);
      panel_.refresh(false);
      partialsLeft_ = PARTIALS_PER_FULL;
    } else {
      panel_.writeImage(pixels(), 0, 0, WIDTH, HEIGHT);
      panel_.refresh(0, 0, WIDTH, HEIGHT);
      panel_.writeImageAgain(pixels(), 0, 0, WIDTH, HEIGHT);
      partialsLeft_--;
    }
    panel_.powerOff();
  }

  void showMessage(const char *title, const char *detail) {
    canvas_->fillScreen(WHITE);
    canvas_->setTextColor(BLACK);
    canvas_->setTextWrap(false);
    printCentered(&FreeSansBold24pt7b, title, HEIGHT / 2 - 20);
    printCentered(&FreeSansBold18pt7b, detail, HEIGHT / 2 + 50);
    show();
  }

 private:
  static constexpr uint8_t PARTIALS_PER_FULL = 5;
  static constexpr uint16_t BLACK = 0;
  static constexpr uint16_t WHITE = 1;

  void printCentered(const GFXfont *font, const char *text, int16_t baseline) {
    int16_t left, top;
    uint16_t width, height;
    canvas_->setFont(font);
    canvas_->getTextBounds(text, 0, baseline, &left, &top, &width, &height);
    canvas_->setCursor((WIDTH - width) / 2 - left, baseline);
    canvas_->print(text);
  }

  std::unique_ptr<GFXcanvas1> canvas_;
  SPIClass spi_{HSPI};
  GxEPD2_1330_GDEM133T91 panel_{board::PANEL_CS, board::PANEL_DC, board::PANEL_RST, board::PANEL_BUSY};
  uint8_t partialsLeft_ = 0;
};
