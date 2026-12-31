#pragma once

#include <HTTPClient.h>
#include <NetworkClientSecure.h>

#include "device_credentials.h"
#include "frame_decoder.h"

extern const uint8_t ROOT_CERTIFICATES_START[] asm("_binary_x509_crt_bundle_start");
extern const uint8_t ROOT_CERTIFICATES_END[] asm("_binary_x509_crt_bundle_end");

enum class Reply { Ok, Unchanged, Unpaired, Failed };

class SunnyClient {
 public:
  void begin() {
    tls_.setCACertBundle(ROOT_CERTIFICATES_START, ROOT_CERTIFICATES_END - ROOT_CERTIFICATES_START);
    tls_.setHandshakeTimeout(HANDSHAKE_TIMEOUT_S);
    http_.setReuse(true);
    http_.setConnectTimeout(TIMEOUT_MS);
    http_.setTimeout(TIMEOUT_MS);
    const char *wanted[] = {"ETag", "Sunny-Pages"};
    http_.collectHeaders(wanted, 2);
  }

  Reply reportInfo(const char *json) {
    if (!open("/device/info")) return Reply::Failed;
    http_.addHeader("Content-Type", "application/json");
    return finish("device info", http_.PUT(json));
  }

  Reply fetchFrame(const String &page, String &etag, String &pages, FrameDecoder &decoder) {
    if (!open("/device/frame?format=packed&page=" + page)) return Reply::Failed;
    if (etag.length() > 0) http_.addHeader("If-None-Match", etag);
    const int status = http_.GET();
    const String pagesNow = http_.header("Sunny-Pages");
    if (status == HTTP_CODE_OK) {
      const String frameTag = http_.header("ETag");
      http_.writeToStream(&decoder);
      if (!decoder.complete()) {
        Serial.printf("%s: the frame was damaged or cut short\n", page.c_str());
        disconnect();
        return Reply::Failed;
      }
      etag = frameTag;
    }
    if (pagesNow.length() > 0) pages = pagesNow;
    return finish(page.c_str(), status);
  }

 private:
  static constexpr uint16_t TIMEOUT_MS = 10000;
  static constexpr unsigned long HANDSHAKE_TIMEOUT_S = 30;

  bool open(const String &path) {
    if (!http_.begin(tls_, String(SUNNY_URL) + path)) return false;
    http_.addHeader("Authorization", String("Bearer ") + DEVICE_TOKEN);
    return true;
  }

  Reply finish(const char *what, int status) {
    Serial.printf("%s: %d (free memory %lu, largest block %lu)\n", what, status, (unsigned long)ESP.getFreeHeap(),
                  (unsigned long)ESP.getMaxAllocHeap());
    if (status == HTTP_CODE_OK || status == HTTP_CODE_NO_CONTENT || status == HTTP_CODE_NOT_MODIFIED) {
      http_.end();
      return status == HTTP_CODE_NOT_MODIFIED ? Reply::Unchanged : Reply::Ok;
    }
    if (status < 0) Serial.println(HTTPClient::errorToString(status));
    disconnect();
    return status == HTTP_CODE_UNAUTHORIZED ? Reply::Unpaired : Reply::Failed;
  }

  void disconnect() {
    http_.end();
    tls_.stop();
  }

  NetworkClientSecure tls_;
  HTTPClient http_;
};
