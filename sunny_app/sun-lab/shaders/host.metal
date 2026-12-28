struct SunVertex {
  float4 position [[position]];
};

vertex SunVertex sunVertex(uint id [[vertex_id]]) {
  SunVertex v;
  v.position = float4(id == 1 ? 3.0 : -1.0, id == 2 ? 3.0 : -1.0, 0.0, 1.0);
  return v;
}
