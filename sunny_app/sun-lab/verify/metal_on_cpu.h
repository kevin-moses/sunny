#pragma once
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <vector>

typedef unsigned int uint;
typedef float float2 __attribute__((ext_vector_type(2)));
typedef float float3 __attribute__((ext_vector_type(3)));
typedef float float4 __attribute__((ext_vector_type(4)));

inline float2 make2(float s) { float2 v; v.x = s; v.y = s; return v; }
inline float2 make2(float x, float y) { float2 v; v.x = x; v.y = y; return v; }
inline float3 make3(float s) { float3 v; v.x = s; v.y = s; v.z = s; return v; }
inline float3 make3(float x, float y, float z) { float3 v; v.x = x; v.y = y; v.z = z; return v; }
inline float3 make3(float2 a, float z) { return make3(a.x, a.y, z); }
inline float4 make4(float x, float y, float z, float w) { float4 v; v.x = x; v.y = y; v.z = z; v.w = w; return v; }
inline float4 make4(float3 a, float w) { return make4(a.x, a.y, a.z, w); }

#define EACH(T, N, NAME, F) \
  inline T NAME(T a) { T r; for (int i = 0; i < N; i++) r[i] = F(a[i]); return r; }
#define EACH_VECTOR(NAME, F) EACH(float2, 2, NAME, F) EACH(float3, 3, NAME, F)

inline float fract(float x) { return x - std::floor(x); }
inline float floor(float x) { return std::floor(x); }
inline float exp(float x) { return std::exp(x); }
inline float sin(float x) { return std::sin(x); }
inline float cos(float x) { return std::cos(x); }
inline float sqrt(float x) { return std::sqrt(x); }
inline float abs(float x) { return std::fabs(x); }
inline float pow(float x, float y) { return std::pow(x, y); }
inline float atan2(float y, float x) { return std::atan2(y, x); }
inline float min(float a, float b) { return a < b ? a : b; }
inline float max(float a, float b) { return a > b ? a : b; }
inline float clamp(float x, float lo, float hi) { return min(max(x, lo), hi); }
inline float step(float e, float x) { return x < e ? 0.0f : 1.0f; }
inline float mix(float a, float b, float t) { return a + (b - a) * t; }
inline float smoothstep(float a, float b, float x) {
  float t = clamp((x - a) / (b - a), 0.0f, 1.0f);
  return t * t * (3.0f - 2.0f * t);
}
EACH_VECTOR(floor, std::floor)
EACH_VECTOR(fract, fract)
inline float3 max(float3 a, float3 b) { return make3(max(a.x, b.x), max(a.y, b.y), max(a.z, b.z)); }
inline float3 min(float3 a, float3 b) { return make3(min(a.x, b.x), min(a.y, b.y), min(a.z, b.z)); }
inline float3 clamp(float3 x, float3 lo, float3 hi) { return min(max(x, lo), hi); }
inline float3 mix(float3 a, float3 b, float t) { return a + (b - a) * t; }
inline float dot(float2 a, float2 b) { return a.x * b.x + a.y * b.y; }
inline float dot(float3 a, float3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
inline float length(float2 a) { return std::sqrt(dot(a, a)); }

#define constant const
#define fragment
#define vertex
#define vec2(...) make2(__VA_ARGS__)
#define vec3(...) make3(__VA_ARGS__)
#define vec4(...) make4(__VA_ARGS__)
#define float2(...) make2(__VA_ARGS__)
#define float4(...) make4(__VA_ARGS__)
