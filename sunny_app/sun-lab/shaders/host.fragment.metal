fragment float4 DESIGNFragment(SunVertex in [[stage_in]],
                               constant SunFrame& frame [[buffer(0)]],
                               constant PARAMS_TYPE& params [[buffer(1)]]) {
  float2 frag = float2(in.position.x, frame.size.y - in.position.y);
  return sunFinish(DESIGN(sunPoint(frag, frame), frame, params), frag, frame);
}
