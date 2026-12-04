import { dragonArtworkCrop, dragonLandmarks, type DragonAlphaMask, type DragonLayout, type DragonMesh } from './white-dragon-rig';
import { clearWhiteDragonHandPaper } from './white-dragon-palm-aperture';
import { finishWhiteDragonArtwork } from './white-dragon-art-finish';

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

const fragmentSource = `#version 300 es
precision highp float;
uniform sampler2D artwork;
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

vec4 eyeShape(vec4 base, vec4 eye, float slope, float close) {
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
  vec4 adjusted = texture(artwork, target, artworkLodBias);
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
  color = eyeShape(color, leftEye, eyeSlopes.x, blink.x);
  color = eyeShape(color, rightEye, eyeSlopes.y, blink.y);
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
  color.rgb = clamp(color.rgb, vec3(0.0), vec3(color.a));
  // Reject very faint isolated pixels at the outside of the transparent asset.
  outputColor = color * smoothstep(0.012, 0.038, color.a);
}
`;

interface DragonDraw {
  layout: DragonLayout;
  viewWidth: number;
  viewHeight: number;
  leftBlink: number;
  rightBlink: number;
  eyeX: number;
  eyeY: number;
  mouth: number;
  blush: number;
}

export interface DragonRenderer {
  draw(state: DragonDraw): void;
  dispose(): void;
}

/** Use a finer backing canvas at ordinary display scales, with bounded GPU cost. */
export function dragonRenderSize(viewWidth: number, viewHeight: number, deviceScale: number): { width: number; height: number } {
  const width = Math.max(1, viewWidth);
  const height = Math.max(1, viewHeight);
  const scale = Math.min(
    Math.max(1.5, Number.isFinite(deviceScale) ? deviceScale : 1),
    3,
    4096 / Math.max(width, height),
    Math.sqrt(4_194_304 / (width * height)),
  );
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Recover a white-matted contour from nearby ink with the same color direction. */
export function refineDragonEdgeMatte(data: Uint8ClampedArray, width: number, height: number): void {
  if (data.length !== width * height * 4) throw new Error('DRAGON_EDGE_DIMENSIONS');
  // Decide coverage from the unmodified source, so traversal order cannot erode a strand.
  const coverage = new Uint8Array(width * height);
  for (let index = 0; index < coverage.length; index++) coverage[index] = data[index * 4 + 3];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const index = y * width + x, offset = index * 4;
      if (data[offset + 3] !== 255) continue;
      // Screenshot compression can lift paper to 255 while its matte is 254.
      // Clamp that one-level overshoot before fitting coverage to nearby ink.
      const red = Math.max(0, 254 - data[offset]);
      const green = Math.max(0, 254 - data[offset + 1]);
      const blue = Math.max(0, 254 - data[offset + 2]);
      const contrast = Math.max(red, green, blue);
      // Antialiasing also lifts lavender-gray outline pixels above their ink.
      // Keep the darkest strokes, while allowing those gray transition pixels.
      if (contrast >= 160) continue;
      let exteriorX = 0, exteriorY = 0, exposed = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if ((!dx && !dy) || data[((y + dy) * width + x + dx) * 4 + 3] !== 0) continue;
          exteriorX += dx;
          exteriorY += dy;
          exposed++;
        }
      }
      if (!exposed) continue;
      let supportingPixels = 0;
      let referenceContrast = contrast;
      let weightedAlpha = 0, totalWeight = 0;
      let paleAlpha = 0, paleWeight = 0;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if ((!dx && !dy) || x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue;
          const neighbor = ((y + dy) * width + x + dx) * 4;
          const alpha = data[neighbor + 3];
          if (alpha < 240) continue;
          supportingPixels++;
          const nr = 254 - data[neighbor], ng = 254 - data[neighbor + 1], nb = 254 - data[neighbor + 2];
          referenceContrast = Math.max(referenceContrast, nr, ng, nb);
          // Follow the contour inward. A dark line across an air gap is not a
          // foreground estimate for this hair, sleeve or wing membrane.
          const inward = -(dx * exteriorX + dy * exteriorY);
          if (inward <= 0 || Math.max(nr, ng, nb) < contrast + 4) continue;
          if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
            const midpoint = ((y + Math.round(dy / 2)) * width + x + Math.round(dx / 2)) * 4;
            if (data[midpoint + 3] < 240) continue;
          }
          const weight = inward / (dx * dx + dy * dy);
          // Near-white screenshot fringes have too little chroma to fit a
          // reliable color direction. Use only connected inward ink for them.
          if (contrast <= 29) {
            paleAlpha += contrast / Math.max(nr, ng, nb) * weight;
            paleWeight += weight;
          }
          const energy = nr * nr + ng * ng + nb * nb;
          const estimate = (red * nr + green * ng + blue * nb) / energy;
          const residual = Math.max(Math.abs(red - estimate * nr), Math.abs(green - estimate * ng),
            Math.abs(blue - estimate * nb));
          if (estimate < 0 || estimate >= 1 || residual > 3) continue;
          weightedAlpha += estimate * weight;
          totalWeight += weight;
        }
      }
      if (contrast <= 14 && supportingPixels <= 1 && referenceContrast <= 14) {
        coverage[index] = 0;
      } else if (totalWeight || paleWeight) {
        // Constrain coverage by the darkest channel so recovering color never
        // clips it below zero. Recomposition on white stays within rounding.
        const estimate = totalWeight ? weightedAlpha / totalWeight : paleAlpha / paleWeight;
        const alpha = Math.max(.06, contrast / 254, Math.min(1, estimate));
        coverage[index] = Math.round(alpha * 255);
      }
    }
  }
  for (let index = 0; index < coverage.length; index++) {
    const offset = index * 4, alpha = coverage[index];
    if (alpha === data[offset + 3]) continue;
    if (!alpha) {
      data.fill(0, offset, offset + 4);
      continue;
    }
    for (let channel = 0; channel < 3; channel++) {
      data[offset + channel] = 254 + (data[offset + channel] - 254) * 255 / alpha;
    }
    data[offset + 3] = alpha;
  }
}

// The user-provided screenshot remains byte-for-byte intact. Crop the window
// chrome and mask only connected paper background when making the GPU texture.
export function prepareDragonArtwork(image: HTMLImageElement, { refineEdges = false, beauty = false } = {}): HTMLCanvasElement {
  const { left, top, width, height } = dragonArtworkCrop;
  if (image.naturalWidth !== 906 || image.naturalHeight !== 1400) {
    throw new Error('DRAGON_SCREENSHOT_DIMENSIONS');
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('DRAGON_ARTWORK_UNAVAILABLE');
  context.drawImage(image, left, top, width, height, 0, 0, width, height);
  const artwork = context.getImageData(0, 0, width, height);
  const { data } = artwork;
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;
  const visit = (index: number) => {
    const offset = index * 4;
    if (data[offset + 3] === 0) return;
    const r = data[offset];
    const g = data[offset + 1];
    const b = data[offset + 2];
    const lowest = Math.min(r, g, b);
    if (lowest < 250 || Math.max(r, g, b) - lowest > 5) return;
    data[offset + 3] = 0;
    queue[tail++] = index;
  };
  for (let x = 0; x < width; x++) {
    visit(x);
    visit((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    visit(y * width);
    visit((y + 1) * width - 1);
  }
  // Enclosed gaps around the hair and tail in original screenshot coordinates.
  visit((381 - top) * width + 222 - left);
  visit((1186 - top) * width + 99);
  visit((944 - top) * width + 687);
  // Paper enclosed between the picture-right hand and the wing/air gaps.
  // These are measured in the cropped image, not white costume highlights.
  for (const [x, y] of [[683, 573], [669, 624], [680, 648]]) visit(y * width + x);
  while (head < tail) {
    const index = queue[head++];
    const x = index % width;
    if (x > 0) visit(index - 1);
    if (x + 1 < width) visit(index + 1);
    if (index >= width) visit(index - width);
    if (index + width < queue.length) visit(index + width);
  }
  // The screenshot was composited onto white. Recover pale antialiased edge
  // pixels from that matte while leaving all interior colors from the source.
  if (refineEdges) refineDragonEdgeMatte(data, width, height);
  for (let y = 1; !refineEdges && y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const index = y * width + x;
      const offset = index * 4;
      if (data[offset + 3] !== 255) continue;
      const low = Math.min(data[offset], data[offset + 1], data[offset + 2]);
      if (low <= 225) continue;
      const touchesBackground = data[(index - 1) * 4 + 3] === 0 || data[(index + 1) * 4 + 3] === 0
        || data[(index - width) * 4 + 3] === 0 || data[(index + width) * 4 + 3] === 0
        || data[(index - width - 1) * 4 + 3] === 0 || data[(index - width + 1) * 4 + 3] === 0
        || data[(index + width - 1) * 4 + 3] === 0 || data[(index + width + 1) * 4 + 3] === 0;
      if (!touchesBackground) continue;
      const alpha = Math.max(0.16, (254 - low) / 29);
      for (let channel = 0; channel < 3; channel++) {
        data[offset + channel] = 254 + (data[offset + channel] - 254) / alpha;
      }
      data[offset + 3] = alpha * 255;
    }
  }
  // These local background islands were previously retained as "held paper"
  // during a hand lift, leaving a gray copy of the resting hand silhouette.
  // Use the same measured aperture in rest and motion; never fade that copy.
  clearWhiteDragonHandPaper(data, width, height);
  if (beauty) finishWhiteDragonArtwork(data, width, height);
  context.putImageData(artwork, 0, 0);
  return canvas;
}

export function createDragonAlphaMask(image: HTMLCanvasElement): DragonAlphaMask {
  const width = 256;
  const height = Math.round(width * image.height / image.width);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('DRAGON_ALPHA_UNAVAILABLE');
  context.drawImage(image, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height).data;
  const alpha = new Uint8Array(width * height);
  let transparent = 0;
  let opaque = 0;
  for (let index = 0; index < alpha.length; index++) {
    const value = pixels[index * 4 + 3];
    alpha[index] = value;
    if (value < 8) transparent++;
    if (value > 244) opaque++;
  }
  if (transparent < alpha.length * .03 || opaque < alpha.length * .03) throw new Error('DRAGON_ALPHA_INVALID');
  return { width, height, alpha };
}

export function createDragonRenderer(canvas: HTMLCanvasElement, image: HTMLCanvasElement, mesh: DragonMesh): DragonRenderer {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true });
  if (!gl) throw new Error('DRAGON_WEBGL_UNAVAILABLE');
  const resources: (() => void)[] = [];
  const dispose = () => {
    while (resources.length) resources.pop()!();
  };
  function remember<T>(resource: T | null, release: (value: T) => void): T {
    if (resource === null) throw new Error('DRAGON_WEBGL_RESOURCE');
    resources.push(() => release(resource));
    return resource;
  }
  function shader(kind: number, source: string): WebGLShader {
    const result = remember(gl!.createShader(kind), value => gl!.deleteShader(value));
    gl!.shaderSource(result, source);
    gl!.compileShader(result);
    if (!gl!.getShaderParameter(result, gl!.COMPILE_STATUS)) throw new Error('DRAGON_SHADER_COMPILE');
    return result;
  }
  try {
    const program = remember(gl.createProgram(), value => gl.deleteProgram(value));
    gl.attachShader(program, shader(gl.VERTEX_SHADER, vertexSource));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fragmentSource));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('DRAGON_SHADER_LINK');
    gl.useProgram(program);
    const vao = remember(gl.createVertexArray(), value => gl.deleteVertexArray(value));
    gl.bindVertexArray(vao);
    const positions = remember(gl.createBuffer(), value => gl.deleteBuffer(value));
    gl.bindBuffer(gl.ARRAY_BUFFER, positions);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const uv = remember(gl.createBuffer(), value => gl.deleteBuffer(value));
    gl.bindBuffer(gl.ARRAY_BUFFER, uv);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.uv, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
    const indices = remember(gl.createBuffer(), value => gl.deleteBuffer(value));
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, positions);
    const texture = remember(gl.createTexture(), value => gl.deleteTexture(value));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const anisotropy = gl.getExtension('EXT_texture_filter_anisotropic');
    if (anisotropy) {
      gl.texParameterf(gl.TEXTURE_2D, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT,
        Math.min(4, gl.getParameter(anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    if (gl.getError() !== gl.NO_ERROR) throw new Error('DRAGON_TEXTURE_INVALID');
    gl.uniform1i(gl.getUniformLocation(program, 'artwork'), 0);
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
    gl.clearColor(0, 0, 0, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    return {
      draw(state) {
        const { layout, viewWidth, viewHeight } = state;
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh.positions);
        gl.uniform4f(frame, 2 * layout.left / viewWidth - 1, 1 - 2 * layout.top / viewHeight,
          2 * layout.width / viewWidth, -2 * layout.height / viewHeight);
        gl.uniform2f(gaze, state.eyeX, state.eyeY);
        gl.uniform2f(blink, state.leftBlink, state.rightBlink);
        gl.uniform1f(opening, state.mouth);
        gl.uniform1f(blush, state.blush);
        gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0);
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
