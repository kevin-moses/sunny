#pragma once

#include <Arduino.h>

namespace board {
constexpr int8_t PANEL_SCLK = 13;
constexpr int8_t PANEL_MOSI = 14;
constexpr int8_t PANEL_CS = 15;
constexpr int8_t PANEL_DC = 27;
constexpr int8_t PANEL_RST = 26;
constexpr int8_t PANEL_BUSY = 25;
constexpr uint32_t PANEL_SPI_HZ = 4000000;
constexpr uint16_t PANEL_RESET_PULSE_MS = 2;
}
