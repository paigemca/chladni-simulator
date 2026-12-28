import { GRID } from "./physics/response";

const STEP = `#version 300 es
#define PILE_LIMIT 14.0
precision highp float;
precision highp int;
in vec2 pos;
out vec2 nextPos;
uniform highp sampler2D field;
uniform highp sampler2D density; // grains per cell, relative to an even layer
uniform float strength;
uniform float sprinkle;
uniform uint seed;

uint state;
float rnd() { // PCG
  state = state * 747796405u + 2891336453u;
  uint w = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return float((w >> 22u) ^ w) / 4294967296.0;
}
float shake(vec2 p) { return strength * sqrt(max(texture(field, p * 0.5 + 0.5).r, 0.0)); }

void main() {
  state = uint(gl_VertexID) * 1973u + seed * 9277u + 1u;
  rnd();
  vec2 p = pos;
  // Acceleration in units of gravity: under 1, a grain stays put.
  float g = shake(p);
  float pile = texture(density, p * 0.5 + 0.5).r;
  bool spill = pile > PILE_LIMIT && rnd() < 0.5 * (1.0 - PILE_LIMIT / pile);
  // Sand sprinkled on afresh, and the part of an overfull pile that goes back in the shaker.
  if ((g > 0.15 && rnd() < sprinkle) || (spill && g > 0.02 && rnd() < 0.02)) {
    p = vec2(rnd(), rnd()) * 2.0 - 1.0;
  } else if (g > 0.15 || (spill && g > 0.02)) {
    // Under 1 g grains do not jump, but they still creep. Overfull piles slump outward.
    // A livelier plate throws grains further. Landing spots are random, so grains leave busy
    // regions faster than they arrive and gather along the still lines.
    float hop = 0.0035 * clamp(g - 1.0, 0.0, 6.0) + 0.0012 * min(g, 1.0);
    if (spill) hop = max(hop, 0.006);
    float e = 1.5 / ${GRID}.0;
    vec2 slope = vec2(shake(p + vec2(e, 0)) - shake(p - vec2(e, 0)), shake(p + vec2(0, e)) - shake(p - vec2(0, e)));
    float len = length(slope);
    float a = 6.2831853 * rnd();
    float r = hop * sqrt(-2.0 * log(max(rnd(), 1e-6)));
    p += r * vec2(cos(a), sin(a));
    // A grain lands on a tilted surface and is kicked slightly toward the calmer side.
    if (len > 1e-5 && !spill) p -= 0.35 * hop * slope / len;
  }
  p = mix(p, 2.0 - p, vec2(greaterThan(p, vec2(1.0))));
  p = mix(p, -2.0 - p, vec2(lessThan(p, vec2(-1.0))));
  nextPos = clamp(p, -1.0, 1.0);
}`;

const EMPTY = `#version 300 es
precision highp float;
void main() {}`;

const COUNT = `#version 300 es
precision highp float;
in vec2 pos;
void main() {
  gl_Position = vec4(pos, 0.0, 1.0);
  gl_PointSize = 1.0;
}`;

const ADD = `#version 300 es
precision highp float;
uniform float weight;
out vec4 color;
void main() { color = vec4(weight, 0.0, 0.0, 1.0); }`;

const DRAW = `#version 300 es
precision highp float;
in vec2 pos;
uniform float size;
out float tone;
void main() {
  gl_Position = vec4(pos, 0.0, 1.0);
  gl_PointSize = size;
  tone = fract(float(gl_VertexID) * 0.61803399);
}`;

const COLOR = `#version 300 es
precision highp float;
uniform vec3 sand;
uniform float alpha;
in float tone;
out vec4 color;
void main() {
  // Grains differ a little in brightness, as real sand does.
  color = vec4(sand * (0.86 + 0.14 * tone), 1.0) * alpha;
}`;

export type Rgb = [number, number, number];

export class Sand {
  private readonly gl: WebGL2RenderingContext;
  private readonly stepProgram: WebGLProgram;
  private readonly drawProgram: WebGLProgram;
  private readonly countProgram: WebGLProgram;
  private readonly texture: WebGLTexture;
  private readonly density: WebGLTexture;
  private readonly densityTarget: WebGLFramebuffer | null;
  private readonly feedback: WebGLTransformFeedback;
  private buffers: WebGLBuffer[] = [];
  private vaos: WebGLVertexArrayObject[] = [];
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private seed = 1;
  count = 0;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false });
    if (!gl) throw new Error("WebGL2 is unavailable");
    this.gl = gl;
    this.stepProgram = this.link(STEP, EMPTY, ["nextPos"]);
    this.drawProgram = this.link(DRAW, COLOR);
    this.countProgram = this.link(COUNT, ADD);
    this.uniforms.weight = gl.getUniformLocation(this.countProgram, "weight");
    for (const n of ["strength", "seed", "field", "density", "sprinkle"]) this.uniforms[n] = gl.getUniformLocation(this.stepProgram, n);
    for (const n of ["size", "sand", "alpha"]) this.uniforms[n] = gl.getUniformLocation(this.drawProgram, n);
    this.feedback = gl.createTransformFeedback()!;
    this.texture = this.grid();
    this.density = this.grid();
    // Without float render targets piles simply have no height limit.
    this.densityTarget = gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float")
      ? gl.createFramebuffer() : null;
    if (this.densityTarget) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.densityTarget);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.density, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
  }

  private grid(): WebGLTexture {
    const gl = this.gl, t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R16F, GRID, GRID);
    for (const [k, v] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  }

  private link(vs: string, fs: string, varyings?: string[]) {
    const gl = this.gl, p = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "Shader error");
      gl.attachShader(p, s);
    }
    gl.bindAttribLocation(p, 0, "pos");
    if (varyings) gl.transformFeedbackVaryings(p, varyings, gl.SEPARATE_ATTRIBS);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "Link error");
    return p;
  }

  /** Spreads a fresh, even layer of grains. */
  scatter(count: number) {
    const gl = this.gl, data = new Float32Array(count * 2);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    this.buffers.forEach((b) => gl.deleteBuffer(b));
    this.vaos.forEach((v) => gl.deleteVertexArray(v));
    this.buffers = [0, 1].map(() => {
      const b = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_COPY);
      return b;
    });
    this.vaos = this.buffers.map((b) => {
      const v = gl.createVertexArray()!;
      gl.bindVertexArray(v);
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      return v;
    });
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this.count = count;
  }

  setField(field: Float32Array) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, GRID, GRID, gl.RED, gl.FLOAT, field);
  }

  private measurePiles() {
    if (!this.densityTarget) return;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.densityTarget);
    gl.viewport(0, 0, GRID, GRID);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.countProgram);
    gl.uniform1f(this.uniforms.weight, (GRID * GRID) / this.count);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.bindVertexArray(this.vaos[0]);
    gl.drawArrays(gl.POINTS, 0, this.count);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** `sprinkle` is the chance per step that a grain is replaced by one dropped at random. */
  step(times: number, strength: number, sprinkle = 0) {
    for (; times > 0; times -= 6) this.advance(Math.min(6, times), strength, sprinkle);
  }

  private advance(times: number, strength: number, sprinkle: number) {
    const gl = this.gl;
    this.measurePiles();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.density);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.useProgram(this.stepProgram);
    gl.uniform1i(this.uniforms.field, 0);
    gl.uniform1i(this.uniforms.density, 1);
    gl.uniform1f(this.uniforms.sprinkle, sprinkle);
    gl.uniform1f(this.uniforms.strength, strength);
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, this.feedback);
    for (let i = 0; i < times; i++) {
      gl.uniform1ui(this.uniforms.seed, this.seed++ >>> 0);
      gl.bindVertexArray(this.vaos[0]);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, this.buffers[1]);
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS, 0, this.count);
      gl.endTransformFeedback();
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
      this.buffers.reverse();
      this.vaos.reverse();
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
    gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindVertexArray(null);
  }

  /** `forVideo` draws coarser grains: single-pixel ones turn to blocks when a site recompresses the video. */
  draw(background: Rgb, sand: Rgb, forVideo = false) {
    const gl = this.gl, px = this.canvas.width;
    gl.viewport(0, 0, px, px);
    gl.clearColor(...background, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.drawProgram);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1f(this.uniforms.size, forVideo ? Math.max(2, Math.round(px / 480)) : Math.max(1, px / 750));
    gl.uniform1f(this.uniforms.alpha, 0.8);
    gl.uniform3f(this.uniforms.sand, ...sand);
    gl.bindVertexArray(this.vaos[0]);
    gl.drawArrays(gl.POINTS, 0, this.count);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }
}
