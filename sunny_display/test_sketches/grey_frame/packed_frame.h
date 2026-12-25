#pragma once

#include <Arduino.h>

class PackedFrame {
 public:
  static constexpr size_t HEADER_BYTES = 16;

  PackedFrame(const uint8_t *file, size_t length) : file_(file), length_(length) {}

  bool matches(uint16_t width, uint16_t height) const {
    return length_ >= HEADER_BYTES && memcmp(file_, "SNYF", 4) == 0 && file_[4] == VERSION &&
           file_[5] == BITS_PER_PIXEL && file_[6] == PACK_BITS && file_[7] == MAX_LEVEL &&
           readUint16(8) == width && readUint16(10) == height && readUint32(12) == length_ - HEADER_BYTES;
  }

  void rewind() {
    at_ = HEADER_BYTES;
    remaining_ = 0;
  }

  bool read(uint8_t *out, size_t count) {
    for (size_t i = 0; i < count; i++) {
      if (remaining_ == 0 && !startRun()) return false;
      if (literal_) {
        if (at_ >= length_) return false;
        out[i] = file_[at_++];
      } else {
        out[i] = repeated_;
      }
      remaining_--;
    }
    return true;
  }

  bool atEnd() const { return remaining_ == 0 && at_ == length_; }

 private:
  static constexpr uint8_t VERSION = 1;
  static constexpr uint8_t BITS_PER_PIXEL = 2;
  static constexpr uint8_t PACK_BITS = 1;
  static constexpr uint8_t MAX_LEVEL = 3;
  static constexpr uint8_t NO_OP = 128;

  uint16_t readUint16(size_t at) const { return file_[at] | file_[at + 1] << 8; }
  uint32_t readUint32(size_t at) const { return readUint16(at) | uint32_t(readUint16(at + 2)) << 16; }

  bool startRun() {
    while (at_ < length_ && file_[at_] == NO_OP) at_++;
    if (at_ >= length_) return false;
    const uint8_t control = file_[at_++];
    literal_ = control < NO_OP;
    remaining_ = literal_ ? control + 1 : 257 - control;
    if (literal_) return true;
    if (at_ >= length_) return false;
    repeated_ = file_[at_++];
    return true;
  }

  const uint8_t *file_;
  size_t length_;
  size_t at_ = HEADER_BYTES;
  uint16_t remaining_ = 0;
  uint8_t repeated_ = 0;
  bool literal_ = false;
};
