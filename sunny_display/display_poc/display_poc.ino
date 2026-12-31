#include <WiFi.h>
#include <esp_system.h>
#include <esp_task_wdt.h>

#include <algorithm>

#include "frame_decoder.h"
#include "screen.h"
#include "sunny_client.h"
#include "wifi_credentials.h"

constexpr uint32_t SERIAL_BAUD = 115200;
constexpr uint32_t CHECK_EVERY_MS = 60000;
constexpr uint32_t RETRY_AFTER_MS = 5000;
constexpr uint32_t RETRY_QUICKLY_FOR_MS = 120000;
constexpr uint32_t FIRST_CONTACT_WITHIN_MS = 60000;
constexpr uint32_t OFFLINE_AFTER_MS = 600000;
constexpr uint32_t RESTART_AFTER_MS = 1800000;
constexpr uint32_t FROZEN_AFTER_MS = 300000;

constexpr uint32_t NOW_SHOWN_FOR_MS = 600000;
constexpr uint32_t OTHERS_SHOWN_FOR_MS = 180000;

constexpr char DEVICE_INFO[] =
  "{\"screen\":{\"width\":960,\"height\":680,\"greys\":2},\"keys\":[],"
  "\"pages\":[\"now\",\"today\",\"know\"],\"firmware\":\"poc-2\"}";
static_assert(Screen::WIDTH == 960 && Screen::HEIGHT == 680, "DEVICE_INFO must report the real screen");

enum class Notice : uint8_t { None, Offline, Unpaired };

Screen screen;
SunnyClient sunny;

bool infoReported = false;
bool reachedOnce = false;
Notice notice = Notice::None;
String pages = "now,today";
size_t turn = 0;
String shownTag;
uint32_t turnAt = 0;
uint32_t lastContactAt = 0;

void restart(const char *reason) {
  Serial.println(reason);
  Serial.flush();
  ESP.restart();
}

void restartWhenFrozen() {
  const esp_task_wdt_config_t config = {
    .timeout_ms = FROZEN_AFTER_MS,
    .idle_core_mask = 0,
    .trigger_panic = true,
  };
  if (esp_task_wdt_reconfigure(&config) != ESP_OK || esp_task_wdt_add(nullptr) != ESP_OK) {
    Serial.println("The freeze watchdog did not start");
  }
}

uint32_t untilTurn() {
  const int32_t left = turnAt - millis();
  return left > 0 ? left : 0;
}

size_t pageCount() {
  return 1 + std::count(pages.begin(), pages.end(), ',');
}

String pageAt(size_t position) {
  int start = 0;
  while (position-- > 0) start = pages.indexOf(',', start) + 1;
  const int end = pages.indexOf(',', start);
  return end < 0 ? pages.substring(start) : pages.substring(start, end);
}

Reply updateFrame() {
  const bool dropped = turn >= pageCount();
  const bool turning = dropped || (shownTag.length() > 0 && untilTurn() == 0);
  const size_t next = turn + 1 < pageCount() ? turn + 1 : 0;
  const size_t target = turning ? next : turn;
  const String page = pageAt(target);
  String tag = turning ? String() : shownTag;
  const bool startsPage = tag.length() == 0;
  FrameDecoder decoder(screen.pixels(), Screen::WIDTH, Screen::HEIGHT);
  const Reply reply = sunny.fetchFrame(page, tag, pages, decoder);
  if (reply == Reply::Ok) {
    screen.show();
    turn = target;
    shownTag = tag;
    notice = Notice::None;
    if (startsPage) turnAt = millis() + (page == "now" ? NOW_SHOWN_FOR_MS : OTHERS_SHOWN_FOR_MS);
  } else if (turning && reply == Reply::Failed) {
    turnAt = millis() + CHECK_EVERY_MS;
  }
  return reply;
}

Reply contactSunny() {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("Waiting for Wi-Fi");
    return Reply::Failed;
  }
  if (!infoReported) {
    const Reply reply = sunny.reportInfo(DEVICE_INFO);
    if (reply != Reply::Ok) return reply;
    infoReported = true;
  }
  return updateFrame();
}

void replacePageWith(Notice wanted, const char *title, const char *detail) {
  if (notice == wanted) return;
  screen.showMessage(title, detail);
  shownTag = "";
  notice = wanted;
}

void showOfflineIfSilent() {
  const uint32_t allowed = reachedOnce ? OFFLINE_AFTER_MS : FIRST_CONTACT_WITHIN_MS;
  if (millis() - lastContactAt < allowed) return;
  replacePageWith(Notice::Offline, "Sunny can't connect right now", "Check the Wi-Fi. It will keep trying.");
}

void setup() {
  Serial.begin(SERIAL_BAUD);
  Serial.println("\nSunny display POC");
  restartWhenFrozen();
  if (!screen.begin()) {
    Serial.println("Not enough memory for the picture");
    delay(CHECK_EVERY_MS);
    abort();
  }
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_NAME, WIFI_PASSWORD);
  sunny.begin();
  const esp_reset_reason_t reason = esp_reset_reason();
  if (reason == ESP_RST_POWERON) screen.showMessage("Starting up", "Connecting to Sunny");
  if (reason == ESP_RST_SW) notice = Notice::Offline;
  lastContactAt = millis();
}

void loop() {
  esp_task_wdt_reset();
  const Reply reply = contactSunny();
  if (reply == Reply::Failed) {
    const uint32_t silentFor = millis() - lastContactAt;
    if (silentFor >= RESTART_AFTER_MS) restart("Restarting after 30 minutes without Sunny");
    showOfflineIfSilent();
    delay(silentFor < RETRY_QUICKLY_FOR_MS ? RETRY_AFTER_MS : CHECK_EVERY_MS);
    return;
  }
  lastContactAt = millis();
  reachedOnce = true;
  if (reply == Reply::Unpaired) {
    replacePageWith(Notice::Unpaired, "This display needs to be paired again", "Run pair-display, then upload the sketch.");
    delay(CHECK_EVERY_MS);
    return;
  }
  delay(min(CHECK_EVERY_MS, untilTurn()));
}
