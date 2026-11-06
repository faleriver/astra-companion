import { dragonLandmarks, type DragonLayout } from './white-dragon-rig';

/** Geometry is authored in source pixels; posed positions use canonical artwork
 * pixels. All parts share one canvas/context, so limbs never copy GPU surfaces. */
export interface DragonPuppetPart {
  id: string;
  source: HTMLCanvasElement | HTMLImageElement;
  sourceWidth: number;
  sourceHeight: number;
  vertices: Float32Array;
  uv: Float32Array;
  indices: Uint16Array;
  alphaMask?: { width: number; height: number; data: Uint8Array };
  opacity?: number;
  /** Only original head artwork receives the original blink/gaze/mouth shader. */
  face?: boolean;
}

export interface DragonPuppetPlacement {
  part: string;
  positions: Float32Array;
  opacity?: number;
}

export interface DragonPuppetViewport {
  width: number;
  height: number;
  layout: DragonLayout;
  deviceScale?: number;
  face?: {
    eyeX: number;
    eyeY: number;
    leftBlink: number;
    rightBlink: number;
    mouth: number;
    blush: number;
  };
}

export interface DragonPuppetRendererOptions {
  canonicalWidth?: number;
  canonicalHeight?: number;
  onContextLost?: () => void;
  stableEyeSampling?: boolean;
}

export interface DragonPuppetRenderer {
  readonly lost: boolean;
  draw(placements: readonly DragonPuppetPlacement[], viewport: DragonPuppetViewport): void;
  /** CSS coordinates relative to this canvas, using the last completed draw. */
  hitTest(x: number, y: number): boolean;
  dispose(): void;
}

const vertexSource = `#version 300 es
layout(location = 0) in vec2 position;
layout(location = 1) in vec2 textureUV;
uniform vec4 frame;
out vec2 uv;
void main() {
  uv = textureUV;
  gl_Position = vec4(frame.xy + position * frame.zw, 0.0, 1.0);
}
`;

// The same original-artwork face treatment as white-dragon-renderer.ts. The
// guard is essential: a garment/hand UV must never acquire an eye or mouth.
const fragmentSource = `#version 300 es
precision highp float;
uniform sampler2D artwork;
uniform float faceEnabled;
uniform float stableEyes;
uniform float layerOpacity;
uniform vec4 leftEye;
uniform vec4 rightEye;
uniform vec2 eyeSlopes;
uniform vec4 leftCheek;
uniform vec4 rightCheek;
uniform vec4 mouth;
uniform vec2 gaze;
uniform vec2 blink;
uniform float opening;
uniform float blush;
in vec2 uv;
out vec4 outputColor;

// Retain fine ink lines while keeping mipmaps for stable, moving detail.
// A small bias avoids the softer, coarser mip dominating fractional scales.
const float artworkLodBias = -0.28;

vec4 eyeShape(vec4 base, vec4 eye, float slope, float close, vec2 dx, vec2 dy) {
  if (stableEyes > 0.5 && close == 0.0 && all(equal(gaze, vec2(0.0)))) return base;
  vec2 local = (uv - eye.xy) / eye.zw;
  local.y -= slope * (uv.x - eye.x) / eye.w;
  float border = (1.0 - smoothstep(0.83, 1.20, abs(local.x)))
    * (1.0 - smoothstep(1.05, 1.53, abs(local.y)));
  if (border <= 0.0) return base;
  vec2 target = uv - eye.zw * vec2(gaze.x * 0.15, -gaze.y * 0.19) * border * (1.0 - close);
  if (close > 0.0) {
    float aperture = max(0.065, 1.0 - close);
    float depth = abs(local.y);
    // The lower and upper lid use the skin immediately outside the eye.
    // Compress the existing lash/iris strip toward the closure line.
    float row = depth < aperture ? local.y / aperture
      : sign(local.y) * mix(1.0, 1.53, smoothstep(aperture, 1.53, depth));
    target.y = mix(target.y, eye.y + slope * (target.x - eye.x) + row * eye.w, smoothstep(0.0, 0.20, close));
  }
  // The warped sample is inside a non-uniform eye mask. The preview uses
  // explicit derivatives to avoid implicit LOD variation at its border.
  vec4 adjusted = stableEyes > 0.5 ? textureGrad(artwork, target, dx, dy)
    : texture(artwork, target, artworkLodBias);
  float lash = smoothstep(0.83, 1.0, close)
    * (1.0 - smoothstep(0.50, 1.0, abs(local.x)))
    * (1.0 - smoothstep(0.045, 0.095, abs(local.y)));
  adjusted.rgb = mix(adjusted.rgb, vec3(0.25, 0.18, 0.29) * adjusted.a, lash);
  return mix(base, adjusted, border);
}

float cheekMask(vec4 cheek) {
  vec2 local = (uv - cheek.xy) / cheek.zw;
  return 1.0 - smoothstep(0.10, 1.0, dot(local, local));
}

void main() {
  vec4 color = texture(artwork, uv, artworkLodBias);
  vec2 dx = dFdx(uv) * exp2(artworkLodBias);
  vec2 dy = dFdy(uv) * exp2(artworkLodBias);
  vec3 detail = vec3(0.0);
  if (color.a > 0.98) {
    vec2 pixel = max(1.3 / vec2(textureSize(artwork, 0)), 0.80 * (abs(dx) + abs(dy)));
    vec4 west = textureGrad(artwork, uv - vec2(pixel.x, 0.0), dx, dy);
    vec4 east = textureGrad(artwork, uv + vec2(pixel.x, 0.0), dx, dy);
    vec4 north = textureGrad(artwork, uv - vec2(0.0, pixel.y), dx, dy);
    vec4 south = textureGrad(artwork, uv + vec2(0.0, pixel.y), dx, dy);
    if (min(min(west.a, east.a), min(north.a, south.a)) > 0.98) {
      vec3 surround = (west.rgb + east.rgb + north.rgb + south.rgb) * 0.25;
      // Luminance-only detail keeps the pale lavender colors unchanged. Limit
      // contrast recovery to opaque interiors so hair edges never gain halos.
      float contrast = dot(color.rgb - surround, vec3(0.2126, 0.7152, 0.0722));
      detail = vec3(0.36 * clamp(contrast, -0.060, 0.060));
    }
  }
  color.rgb = clamp(color.rgb + detail, vec3(0.0), vec3(color.a));
  if (faceEnabled > 0.5) {
  color = eyeShape(color, leftEye, eyeSlopes.x, blink.x, dx, dy);
  color = eyeShape(color, rightEye, eyeSlopes.y, blink.y, dx, dy);
  if (opening > 0.01 && color.a > 0.80) {
    vec2 local = (uv - mouth.xy) / mouth.zw;
    vec2 shape = vec2(local.x, (local.y - 0.14 * opening) / (0.12 + 0.88 * opening));
    float coverage = (1.0 - smoothstep(0.75, 1.05, length(shape)))
      * smoothstep(0.01, 0.19, opening);
    vec3 shade = mix(vec3(0.27, 0.15, 0.22), vec3(0.54, 0.29, 0.35),
      smoothstep(-0.35, 0.76, shape.y));
    color.rgb = mix(color.rgb, shade * color.a, coverage * 0.93);
  }
  if (blush > 0.0 && color.a > 0.98) {
    float skin = smoothstep(0.012, 0.054, color.r - color.g);
    float tint = max(cheekMask(leftCheek), cheekMask(rightCheek)) * blush * skin;
    color.rgb += vec3(0.012, -0.066, -0.034) * tint;
  }
  }
  color.rgb = clamp(color.rgb, vec3(0.0), vec3(color.a));
  // Reject very faint isolated pixels at the outside of the transparent asset.
  outputColor = color * (smoothstep(0.012, 0.038, color.a) * layerOpacity);
}
`;

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const positive = (value: number) => Number.isFinite(value) && value > 0;
const opacity = (value: number | undefined) => value === undefined ? 1 : clamp(value);

/** Backing resolution is independent of model size and bounded on HiDPI. */
export function dragonPuppetRenderSize(width: number, height: number, deviceScale = 1): { width: number; height: number } {
  if (!positive(width) || !positive(height)) throw new Error('DRAGON_PUPPET_VIEWPORT');
  const scale = Math.min(2, Math.max(1, Number.isFinite(deviceScale) ? deviceScale : 1),
    4096 / Math.max(width, height), Math.sqrt(2_500_000 / (width * height)));
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

interface PreparedPart {
  id: string;
  texture: WebGLTexture;
  vao: WebGLVertexArrayObject;
  positionBuffer: WebGLBuffer;
  positions: Float32Array;
  uv: Float32Array;
  indices: Uint16Array;
  alphaMask?: DragonPuppetPart['alphaMask'];
  opacity: number;
  drawnOpacity: number;
  frame: number;
  face: boolean;
}

function validatePart(part: DragonPuppetPart): void {
  if (!part.id || !part.source || !positive(part.sourceWidth) || !positive(part.sourceHeight)
    || part.vertices.length < 6 || part.vertices.length % 2 || part.uv.length !== part.vertices.length
    || !part.indices.length || part.indices.length % 3
    || part.vertices.some(value => !Number.isFinite(value))
    || part.uv.some(value => !Number.isFinite(value) || value < 0 || value > 1)
    || part.indices.some(value => value >= part.vertices.length / 2)
    || (part.opacity !== undefined && !Number.isFinite(part.opacity))) throw new Error('DRAGON_PUPPET_PART');
  const mask = part.alphaMask;
  if (mask && (!Number.isSafeInteger(mask.width) || !Number.isSafeInteger(mask.height)
    || mask.width < 1 || mask.height < 1 || mask.data.length !== mask.width * mask.height)) {
    throw new Error('DRAGON_PUPPET_ALPHA');
  }
}

/** Bilinear sampling matches LINEAR textures; masks may be smaller than their
 * artwork. Missing masks intentionally mean geometric hit testing. */
function sampleAlpha(mask: NonNullable<DragonPuppetPart['alphaMask']>, u: number, v: number): number {
  const x = clamp(u * mask.width - .5, 0, mask.width - 1);
  const y = clamp(v * mask.height - .5, 0, mask.height - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, mask.width - 1), y1 = Math.min(y0 + 1, mask.height - 1);
  const fx = x - x0, fy = y - y0;
  const upper = mask.data[y0 * mask.width + x0] * (1 - fx) + mask.data[y0 * mask.width + x1] * fx;
  const lower = mask.data[y1 * mask.width + x0] * (1 - fx) + mask.data[y1 * mask.width + x1] * fx;
  const alpha = (upper * (1 - fy) + lower * fy) / 255;
  const edge = clamp((alpha - .012) / (.038 - .012));
  return alpha * edge * edge * (3 - 2 * edge);
}

function partAlpha(part: PreparedPart, x: number, y: number): number {
  const { positions: p, indices, uv, alphaMask } = part;
  for (let index = indices.length - 3; index >= 0; index -= 3) {
    const a = indices[index] * 2, b = indices[index + 1] * 2, c = indices[index + 2] * 2;
    const bx = p[b] - p[a], by = p[b + 1] - p[a + 1];
    const cx = p[c] - p[a], cy = p[c + 1] - p[a + 1];
    const determinant = bx * cy - by * cx;
    if (Math.abs(determinant) < 1e-10) continue;
    const s = ((x - p[a]) * cy - (y - p[a + 1]) * cx) / determinant;
    const t = (bx * (y - p[a + 1]) - by * (x - p[a])) / determinant;
    if (s < -1e-7 || t < -1e-7 || s + t > 1.0000001) continue;
    if (!alphaMask) return part.drawnOpacity;
    const u = uv[a] + s * (uv[b] - uv[a]) + t * (uv[c] - uv[a]);
    const v = uv[a + 1] + s * (uv[b + 1] - uv[a + 1]) + t * (uv[c + 1] - uv[a + 1]);
    return sampleAlpha(alphaMask, u, v) * part.drawnOpacity;
  }
  return 0;
}

export function createWhiteDragonPuppetRenderer(
  canvas: HTMLCanvasElement, parts: readonly DragonPuppetPart[], options: DragonPuppetRendererOptions = {},
): DragonPuppetRenderer {
  const canonicalWidth = options.canonicalWidth ?? 903;
  const canonicalHeight = options.canonicalHeight ?? 1379;
  if (!positive(canonicalWidth) || !positive(canonicalHeight)) throw new Error('DRAGON_PUPPET_CANONICAL_SIZE');
  const ids = new Set<string>();
  for (const part of parts) {
    validatePart(part);
    if (ids.has(part.id)) throw new Error('DRAGON_PUPPET_DUPLICATE_PART');
    ids.add(part.id);
  }
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true });
  if (!gl) throw new Error('DRAGON_PUPPET_WEBGL_UNAVAILABLE');
  const releases: (() => void)[] = [];
  const prepared = new Map<string, PreparedPart>();
  const textures = new Map<DragonPuppetPart['source'], WebGLTexture>();
  const drawn: PreparedPart[] = [];
  let disposed = false, lost = false, frameId = 0;
  let viewWidth = 0, viewHeight = 0, left = 0, top = 0, layoutWidth = 0, layoutHeight = 0;
  const onLost = (event: Event) => {
    event.preventDefault();
    if (disposed || lost) return;
    lost = true;
    drawn.length = 0;
    options.onContextLost?.();
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    drawn.length = 0;
    canvas.removeEventListener('webglcontextlost', onLost);
    while (releases.length) releases.pop()!();
    prepared.clear();
    textures.clear();
  };
  function remember<T>(resource: T | null, release: (value: T) => void): T {
    if (resource === null) throw new Error('DRAGON_PUPPET_WEBGL_RESOURCE');
    releases.push(() => release(resource));
    return resource;
  }
  function shader(kind: number, source: string): WebGLShader {
    const result = remember(gl!.createShader(kind), value => gl!.deleteShader(value));
    gl!.shaderSource(result, source);
    gl!.compileShader(result);
    if (!gl!.getShaderParameter(result, gl!.COMPILE_STATUS)) throw new Error('DRAGON_PUPPET_SHADER_COMPILE');
    return result;
  }
  canvas.addEventListener('webglcontextlost', onLost);
  try {
    const program = remember(gl.createProgram(), value => gl.deleteProgram(value));
    gl.attachShader(program, shader(gl.VERTEX_SHADER, vertexSource));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fragmentSource));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('DRAGON_PUPPET_SHADER_LINK');
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    // CSS artwork and UVs both start at top left. Do not flip only one of them.
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    const anisotropy = gl.getExtension('EXT_texture_filter_anisotropic');
    const anisotropyLevel = anisotropy ? Math.min(4, gl.getParameter(anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) : 0;
    for (const part of parts) {
      const vao = remember(gl.createVertexArray(), value => gl.deleteVertexArray(value));
      gl.bindVertexArray(vao);
      const positionBuffer = remember(gl.createBuffer(), value => gl.deleteBuffer(value));
      gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, part.vertices.byteLength, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      const uvBuffer = remember(gl.createBuffer(), value => gl.deleteBuffer(value));
      gl.bindBuffer(gl.ARRAY_BUFFER, uvBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, part.uv, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
      const indexBuffer = remember(gl.createBuffer(), value => gl.deleteBuffer(value));
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, part.indices, gl.STATIC_DRAW);
      let texture = textures.get(part.source);
      if (!texture) {
        texture = remember(gl.createTexture(), value => gl.deleteTexture(value));
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        if (anisotropy) gl.texParameterf(gl.TEXTURE_2D, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, anisotropyLevel);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, part.source);
        gl.generateMipmap(gl.TEXTURE_2D);
        if (gl.getError() !== gl.NO_ERROR) throw new Error('DRAGON_PUPPET_TEXTURE_INVALID');
        textures.set(part.source, texture);
      }
      prepared.set(part.id, {
        id: part.id, texture, vao, positionBuffer, positions: new Float32Array(part.vertices.length),
        uv: new Float32Array(part.uv), indices: new Uint16Array(part.indices),
        alphaMask: part.alphaMask && { width: part.alphaMask.width, height: part.alphaMask.height, data: new Uint8Array(part.alphaMask.data) },
        opacity: opacity(part.opacity), drawnOpacity: 0, frame: -1, face: part.face === true,
      });
    }
    gl.uniform1i(gl.getUniformLocation(program, 'artwork'), 0);
    gl.uniform1f(gl.getUniformLocation(program, 'stableEyes'), options.stableEyeSampling ? 1 : 0);
    gl.uniform4f(gl.getUniformLocation(program, 'leftEye'), ...dragonLandmarks.leftEye);
    gl.uniform4f(gl.getUniformLocation(program, 'rightEye'), ...dragonLandmarks.rightEye);
    gl.uniform2f(gl.getUniformLocation(program, 'eyeSlopes'), ...dragonLandmarks.eyeSlopes);
    gl.uniform4f(gl.getUniformLocation(program, 'leftCheek'), ...dragonLandmarks.leftCheek);
    gl.uniform4f(gl.getUniformLocation(program, 'rightCheek'), ...dragonLandmarks.rightCheek);
    gl.uniform4f(gl.getUniformLocation(program, 'mouth'), ...dragonLandmarks.mouth);
    const frame = gl.getUniformLocation(program, 'frame');
    const gaze = gl.getUniformLocation(program, 'gaze');
    const blink = gl.getUniformLocation(program, 'blink');
    const opening = gl.getUniformLocation(program, 'opening');
    const blush = gl.getUniformLocation(program, 'blush');
    const faceEnabled = gl.getUniformLocation(program, 'faceEnabled');
    const layerOpacity = gl.getUniformLocation(program, 'layerOpacity');
    return {
      get lost() { return lost; },
      draw(placements, viewport) {
        if (disposed || lost) return;
        const { layout, face } = viewport;
        if (!positive(viewport.width) || !positive(viewport.height) || !positive(layout.width) || !positive(layout.height)
          || !Number.isFinite(layout.left) || !Number.isFinite(layout.top)) throw new Error('DRAGON_PUPPET_VIEWPORT');
        // Validate before any GPU writes, so an invalid pose cannot leave a half
        // drawn character or change the previous successful hit-test snapshot.
        frameId++;
        for (const placement of placements) {
          const part = prepared.get(placement.part);
          if (!part || part.frame === frameId || placement.positions.length !== part.positions.length
            || placement.positions.some(value => !Number.isFinite(value))
            || (placement.opacity !== undefined && !Number.isFinite(placement.opacity))) throw new Error('DRAGON_PUPPET_PLACEMENT');
          part.frame = frameId;
        }
        const size = dragonPuppetRenderSize(viewport.width, viewport.height, viewport.deviceScale);
        if (canvas.width !== size.width) canvas.width = size.width;
        if (canvas.height !== size.height) canvas.height = size.height;
        viewWidth = viewport.width; viewHeight = viewport.height;
        left = layout.left; top = layout.top; layoutWidth = layout.width; layoutHeight = layout.height;
        gl.useProgram(program);
        gl.activeTexture(gl.TEXTURE0);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.disable(gl.CULL_FACE);
        gl.disable(gl.DEPTH_TEST);
        gl.uniform4f(frame, 2 * left / viewWidth - 1, 1 - 2 * top / viewHeight,
          2 * layoutWidth / (viewWidth * canonicalWidth), -2 * layoutHeight / (viewHeight * canonicalHeight));
        gl.uniform2f(gaze, clamp(face?.eyeX ?? 0, -1, 1), clamp(face?.eyeY ?? 0, -1, 1));
        gl.uniform2f(blink, clamp(face?.leftBlink ?? 0), clamp(face?.rightBlink ?? 0));
        gl.uniform1f(opening, clamp(face?.mouth ?? 0));
        gl.uniform1f(blush, clamp(face?.blush ?? 0));
        drawn.length = 0;
        for (const placement of placements) {
          const part = prepared.get(placement.part)!;
          part.drawnOpacity = part.opacity * opacity(placement.opacity);
          if (part.drawnOpacity === 0) continue;
          part.positions.set(placement.positions);
          gl.bindVertexArray(part.vao);
          gl.bindBuffer(gl.ARRAY_BUFFER, part.positionBuffer);
          gl.bufferSubData(gl.ARRAY_BUFFER, 0, part.positions);
          gl.bindTexture(gl.TEXTURE_2D, part.texture);
          gl.uniform1f(faceEnabled, part.face ? 1 : 0);
          gl.uniform1f(layerOpacity, part.drawnOpacity);
          gl.drawElements(gl.TRIANGLES, part.indices.length, gl.UNSIGNED_SHORT, 0);
          drawn.push(part);
        }
        gl.bindVertexArray(null);
      },
      hitTest(x, y) {
        if (disposed || lost || !drawn.length || !Number.isFinite(x) || !Number.isFinite(y)
          || x < 0 || y < 0 || x > viewWidth || y > viewHeight) return false;
        const canonicalX = (x - left) * canonicalWidth / layoutWidth;
        const canonicalY = (y - top) * canonicalHeight / layoutHeight;
        let coverage = 0;
        for (let index = drawn.length - 1; index >= 0; index--) {
          coverage += partAlpha(drawn[index], canonicalX, canonicalY) * (1 - coverage);
          if (coverage >= .13) return true;
        }
        return false;
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
