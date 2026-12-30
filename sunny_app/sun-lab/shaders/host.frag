uniform SunFrame u_frame;
uniform PARAMS_TYPE u_params;
out vec4 sunPixel;

void main() {
  vec3 light = DESIGN(sunPoint(gl_FragCoord.xy, u_frame), u_frame, u_params);
  sunPixel = sunFinish(light, gl_FragCoord.xy, u_frame);
}
