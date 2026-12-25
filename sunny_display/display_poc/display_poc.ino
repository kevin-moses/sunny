#include <WiFi.h>

#include "frame_decoder.h"
#include "screen.h"
#include "sunny_client.h"
#include "wifi_credentials.h"

constexpr uint32_t SERIAL_BAUD = 115200;
constexpr uint32_t CHECK_EVERY_MS = 20000;
constexpr uint32_t RETRY_AFTER_MS = 5000;
constexpr uint32_t FIRST_CONTACT_WITHIN_MS = 60000;
constexpr uint32_t OFFLINE_AFTER_MS = 600000;

struct Page {
  const char *name;
  uint32_t shownForMs;
};

constexpr Page PAGES[] = {{"now", 600000}, {"today", 180000}};
constexpr size_t PAGE_COUNT = sizeof(PAGES) / sizeof(PAGES[0]);

constexpr char DEVICE_INFO[] =
  "{\"screen\":{\"width\":960,\"height\":680,\"greys\":2},\"keys\":[],\"firmware\":\"poc-1\"}";
static_assert(Screen::WIDTH == 960 && Screen::HEIGHT == 680, "DEVICE_INFO must report the real screen");

Screen screen;
SunnyClient sunny;

bool halted = false;
bool infoReported = false;
bool reachedOnce = false;
bool offlineShown = false;
size_t page = 0;
String shownTag;
uint32_t turnAt = 0;
uint32_t lastContactAt = 0;

void halt(const char *title, const char *detail) {
  Serial.println(title);
  screen.showMessage(title, detail);
  halted = true;
}

uint32_t untilTurn() {
  const int32_t left = turnAt - millis();
  return left > 0 ? left : 0;
}

Reply updateFrame() {
  const bool turning = shownTag.length() > 0 && untilTurn() == 0;
  const size_t target = turning ? (page + 1) % PAGE_COUNT : page;
  String tag = turning ? String() : shownTag;
  const bool startsPage = tag.length() == 0;
  FrameDecoder decoder(screen.pixels(), Screen::WIDTH, Screen::HEIGHT);
  const Reply reply = sunny.fetchFrame(PAGES[target].name, tag, decoder);
  if (reply == Reply::Ok) {
    screen.show();
    page = target;
    shownTag = tag;
    offlineShown = false;
    if (startsPage) turnAt = millis() + PAGES[page].shownForMs;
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

void showOfflineIfSilent() {
  const uint32_t allowed = reachedOnce ? OFFLINE_AFTER_MS : FIRST_CONTACT_WITHIN_MS;
  if (offlineShown || millis() - lastContactAt < allowed) return;
  screen.showMessage("Sunny can't connect right now", "Check the Wi-Fi. It will keep trying.");
  shownTag = "";
  offlineShown = true;
}

void setup() {
  Serial.begin(SERIAL_BAUD);
  Serial.println("\nSunny display POC");
  if (!screen.begin()) {
    Serial.println("Not enough memory for the picture");
    halted = true;
    return;
  }
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_NAME, WIFI_PASSWORD);
  sunny.begin();
  screen.showMessage("Starting up", "Connecting to Sunny");
  lastContactAt = millis();
}

void loop() {
  if (halted) {
    delay(CHECK_EVERY_MS);
    return;
  }
  const Reply reply = contactSunny();
  if (reply == Reply::Unpaired) {
    halt("This display needs to be paired again", "Run pair-display, then upload the sketch.");
    return;
  }
  if (reply == Reply::Failed) {
    showOfflineIfSilent();
    delay(RETRY_AFTER_MS);
    return;
  }
  reachedOnce = true;
  lastContactAt = millis();
  delay(min(CHECK_EVERY_MS, untilTurn()));
}
