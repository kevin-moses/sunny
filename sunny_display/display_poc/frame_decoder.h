#pragma once

#include <Arduino.h>

class FrameDecoder : public Stream {
 public:
  FrameDecoder(uint8_t *pixels, uint16_t width, uint16_t height)
      : pixels_(pixels), size_(size_t(width) * height / 8), width_(width), height_(height) {}

  bool complete() const {
    return !failed_ && headerRead_ == HEADER_BYTES && payloadLeft_ == 0 && runLeft_ == 0 && filled_ == size_;
  }

  size_t write(uint8_t value) override {
    if (!failed_) failed_ = !accept(value);
    return 1;
  }

  size_t write(const uint8_t *data, size_t count) override {
    if (count == 0) {
      noteSilence();
      return 0;
    }
    silent_ = false;
    for (size_t i = 0; i < count; i++) write(data[i]);
    return count;
  }

  int available() override { return 0; }
  int read() override { return -1; }
  int peek() override { return -1; }

 private:
  static constexpr size_t HEADER_BYTES = 16;
  static constexpr uint8_t NO_OP = 128;
  static constexpr uint32_t SILENCE_LIMIT_MS = 10000;

  enum class Expect : uint8_t { Control, Literal, Repeated };

  void noteSilence() {
    if (!silent_) {
      silent_ = true;
      silentSince_ = millis();
    } else if (millis() - silentSince_ >= SILENCE_LIMIT_MS) {
      setWriteError();
    }
  }

  bool accept(uint8_t value) {
    if (headerRead_ < HEADER_BYTES) {
      header_[headerRead_++] = value;
      return headerRead_ < HEADER_BYTES || readHeader();
    }
    if (payloadLeft_ == 0) return false;
    payloadLeft_--;
    switch (expect_) {
      case Expect::Control:
        return startRun(value);
      case Expect::Literal:
        pixels_[filled_++] = value;
        if (--runLeft_ == 0) expect_ = Expect::Control;
        return true;
      case Expect::Repeated:
        memset(pixels_ + filled_, value, runLeft_);
        filled_ += runLeft_;
        runLeft_ = 0;
        expect_ = Expect::Control;
        return true;
    }
    return false;
  }

  bool startRun(uint8_t control) {
    if (control == NO_OP) return true;
    const bool literal = control < NO_OP;
    runLeft_ = literal ? control + 1 : 257 - control;
    expect_ = literal ? Expect::Literal : Expect::Repeated;
    return runLeft_ <= size_ - filled_;
  }

  bool readHeader() {
    constexpr uint8_t BLACK_AND_WHITE_PACK_BITS_V1[] = {'S', 'N', 'Y', 'F', 1, 1, 1, 1};
    payloadLeft_ = uint32_t(headerUint16(14)) << 16 | headerUint16(12);
    return memcmp(header_, BLACK_AND_WHITE_PACK_BITS_V1, sizeof(BLACK_AND_WHITE_PACK_BITS_V1)) == 0 &&
           headerUint16(8) == width_ && headerUint16(10) == height_;
  }

  uint16_t headerUint16(size_t at) const { return header_[at] | header_[at + 1] << 8; }

  uint8_t *pixels_;
  size_t size_;
  uint16_t width_;
  uint16_t height_;
  uint8_t header_[HEADER_BYTES];
  size_t headerRead_ = 0;
  uint32_t payloadLeft_ = 0;
  size_t filled_ = 0;
  uint16_t runLeft_ = 0;
  Expect expect_ = Expect::Control;
  bool failed_ = false;
  bool silent_ = false;
  uint32_t silentSince_ = 0;
};
