globalThis.sunRenderer = (() => {
  const CORNERS = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }`;

  const channels = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);

  function compile(gl, design) {
    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, CORNERS],
      [gl.FRAGMENT_SHADER, design.fragment],
    ]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
        throw new Error(`${design.name}: ${gl.getShaderInfoLog(shader)}`);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw new Error(`${design.name}: ${gl.getProgramInfoLog(program)}`);
    const places = new Map();
    const at = (name) => {
      if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name));
      return places.get(name);
    };
    return { program, at };
  }

  return function create(gl, { frameFields, paletteKeys }) {
    const programs = new Map();
    return function draw(design, values, width, height) {
      if (!programs.has(design.id)) programs.set(design.id, compile(gl, design));
      const { program, at } = programs.get(design.id);
      gl.useProgram(program);
      gl.viewport(0, 0, width, height);
      gl.uniform2f(at('u_frame.size'), width, height);
      for (const key of frameFields) gl.uniform1f(at(`u_frame.${key}`), values[key]);
      for (const key of paletteKeys)
        gl.uniform4f(at(`u_frame.${key}`), ...channels(values[key]), 1);
      for (const { key } of design.params) gl.uniform1f(at(`u_params.${key}`), values[key]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
  };
})();
