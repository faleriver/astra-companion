/** Registered, continuous in-plane deformation between independently drawn views.
 * One texture remains opaque: we never dissolve two faces or sets of limbs. */
export interface TurnMeshSprite {
  width: number; height: number; feet: readonly [number, number]; bodyHeight: number; alpha: Uint8Array;
}
export interface DragonTurnMesh {
  source: Float32Array;
  destination: Float32Array;
  triangles: Uint16Array;
}

const rows = 32;
const columns = 7;
const registration = new WeakMap<TurnMeshSprite, Float32Array>();
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
// Neck/head axis offsets from the shared shoe anchor. Measurements belong to
// the authored atlas, not facial inference or generated replacement artwork.
const headOffsets: Record<string, number> = {
  'turn-front-0': 8, 'turn-front-1': 12, 'turn-front-2': -6, 'turn-front-3': 4,
  'turn-back-0': 28, 'turn-back-1': 23, 'turn-back-2': -11, 'turn-back-3': 0,
};
const indices = new Uint16Array((rows - 1) * (columns - 1) * 6);
for (let row = 0, at = 0; row < rows - 1; row++) for (let col = 0; col < columns - 1; col++) {
  const a = row * columns + col, b = a + 1, c = a + columns, d = c + 1;
  indices.set([a, b, c, b, d, c], at); at += 6;
}

function registered(sprite: TurnMeshSprite, frame: string): Float32Array {
  const cached = registration.get(sprite); if (cached) return cached;
  const grid = new Float32Array(rows * columns * 2);
  for (let row = 0; row < rows; row++) {
    const y = row / (rows - 1) * sprite.height;
    let left = sprite.width, right = 0;
    for (let py = Math.max(0, Math.floor(y) - 5); py <= Math.min(sprite.height - 1, Math.floor(y) + 5); py++) {
      for (let px = 0; px < sprite.width; px++) if (sprite.alpha[py * sprite.width + px] >= 32) {
        left = Math.min(left, px); right = Math.max(right, px);
      }
    }
    if (right <= left) { left = sprite.width * .3; right = sprite.width * .7; }
    left = clamp(left - 3, 1, sprite.width - 5); right = clamp(right + 3, left + 4, sprite.width - 1);
    const heightFraction = clamp((sprite.feet[1] - y) / sprite.bodyHeight, 0, 1);
    const axis = sprite.feet[0] + (headOffsets[frame] ?? 0) * heightFraction;
    const center = clamp(axis, left + 1, right - 1);
    const xs = [0, left, (left + center) / 2, center, (center + right) / 2, right, sprite.width];
    for (let col = 0; col < columns; col++) {
      const offset = (row * columns + col) * 2;
      grid[offset] = xs[col]; grid[offset + 1] = y;
    }
  }
  registration.set(sprite, grid); return grid;
}

/** Destination is expressed in the chosen source sprite's unit rectangle. */
export function makeDragonTurnMesh(from: TurnMeshSprite, fromName: string, to: TurnMeshSprite,
  toName: string, progress: number, sourceIsTo: boolean): DragonTurnMesh {
  const a = registered(from, fromName), b = registered(to, toName);
  const chosen = sourceIsTo ? to : from, sourceGrid = sourceIsTo ? b : a;
  const source = new Float32Array(a.length), destination = new Float32Array(a.length);
  const t = clamp(progress, 0, 1);
  for (let i = 0; i < a.length; i += 2) {
    source[i] = sourceGrid[i] / chosen.width;
    source[i + 1] = sourceGrid[i + 1] / chosen.height;
    const ax = (a[i] - from.feet[0]) / from.bodyHeight, ay = (a[i + 1] - from.feet[1]) / from.bodyHeight;
    const bx = (b[i] - to.feet[0]) / to.bodyHeight, by = (b[i + 1] - to.feet[1]) / to.bodyHeight;
    destination[i] = ((ax + (bx - ax) * t) * chosen.bodyHeight + chosen.feet[0]) / chosen.width;
    destination[i + 1] = ((ay + (by - ay) * t) * chosen.bodyHeight + chosen.feet[1]) / chosen.height;
  }
  return { source, destination, triangles: indices };
}

export function unwarpDragonTurn(mesh: DragonTurnMesh, x: number, y: number): readonly [number, number] | null {
  const d = mesh.destination, s = mesh.source;
  for (let at = 0; at < mesh.triangles.length; at += 3) {
    const a = mesh.triangles[at] * 2, b = mesh.triangles[at + 1] * 2, c = mesh.triangles[at + 2] * 2;
    const det = (d[b + 1] - d[c + 1]) * (d[a] - d[c]) + (d[c] - d[b]) * (d[a + 1] - d[c + 1]);
    if (Math.abs(det) < 1e-10) continue;
    const u = ((d[b + 1] - d[c + 1]) * (x - d[c]) + (d[c] - d[b]) * (y - d[c + 1])) / det;
    const v = ((d[c + 1] - d[a + 1]) * (x - d[c]) + (d[a] - d[c]) * (y - d[c + 1])) / det;
    const w = 1 - u - v;
    if (Math.min(u, v, w) >= -1e-6) return [u * s[a] + v * s[b] + w * s[c], u * s[a + 1] + v * s[b + 1] + w * s[c + 1]];
  }
  return null;
}

export interface DragonMeshViewport { left: number; top: number; width: number; height: number }
export function dragonMeshViewport(mesh: DragonTurnMesh, imageWidth: number, imageHeight: number): DragonMeshViewport {
  let left = 0, top = 0, right = imageWidth, bottom = imageHeight;
  if (!Number.isFinite(imageWidth) || !Number.isFinite(imageHeight) || imageWidth < 1 || imageHeight < 1) throw new Error('DRAGON_MESH_SIZE');
  for (let index = 0; index < mesh.destination.length; index += 2) {
    const x = mesh.destination[index] * imageWidth, y = mesh.destination[index + 1] * imageHeight;
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('DRAGON_MESH_VERTEX');
    left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y);
  }
  left = Math.floor(left) - 2; top = Math.floor(top) - 2;
  const width = Math.ceil(right) + 2 - left, height = Math.ceil(bottom) + 2 - top;
  if (width > 4096 || height > 4096 || width * height > 8_388_608) throw new Error('DRAGON_MESH_BOUNDS');
  return { left, top, width, height };
}
interface TurnMeshGpu {
  draw(image: HTMLCanvasElement, mesh: DragonTurnMesh, viewport: DragonMeshViewport): HTMLCanvasElement;
  dispose(): void;
}
const gpuDrawers = new WeakMap<CanvasRenderingContext2D, TurnMeshGpu | null>();
function createGpuDrawer(): TurnMeshGpu | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: true });
  if (!gl) return null;
  const shader = (type: number, source: string) => {
    const item = gl.createShader(type)!; gl.shaderSource(item, source); gl.compileShader(item);
    if (!gl.getShaderParameter(item, gl.COMPILE_STATUS)) { gl.deleteShader(item); throw new Error('DRAGON_MESH_SHADER'); }
    return item;
  };
  const vs = shader(gl.VERTEX_SHADER, `#version 300 es
    in vec2 position; in vec2 texcoord; uniform vec2 imageSize; uniform vec2 canvasSize; uniform vec2 offset; out vec2 uv;
    void main(){uv=texcoord;vec2 p=(position*imageSize+offset)/canvasSize;
    gl_Position=vec4(p.x*2.0-1.0,1.0-p.y*2.0,0.0,1.0);}`);
  const fs = shader(gl.FRAGMENT_SHADER, `#version 300 es
    precision highp float; uniform sampler2D artwork; in vec2 uv; out vec4 color;
    void main(){color=texture(artwork,uv);}`);
  const program = gl.createProgram()!; gl.attachShader(program, vs); gl.attachShader(program, fs); gl.linkProgram(program);
  gl.deleteShader(vs); gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { gl.deleteProgram(program); throw new Error('DRAGON_MESH_PROGRAM'); }
  const positions = gl.createBuffer()!, uvs = gl.createBuffer()!, elements = gl.createBuffer()!;
  const textures = new Map<HTMLCanvasElement, WebGLTexture>();
  const attribute = (name: string, buffer: WebGLBuffer, data: Float32Array) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    const location = gl.getAttribLocation(program, name); gl.enableVertexAttribArray(location); gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
  };
  return {
    draw(image, mesh, viewport) {
      if (gl.isContextLost()) throw new Error('DRAGON_MESH_CONTEXT_LOST');
      // Grow only. Different arm/leg cells share one context without reallocating
      // its drawing buffer for each limb on every animation frame.
      const width = Math.max(canvas.width, Math.ceil(viewport.width / 128) * 128);
      const height = Math.max(canvas.height, Math.ceil(viewport.height / 128) * 128);
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      gl.viewport(0, 0, width, height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.useProgram(program);
      let texture = textures.get(image);
      if (!texture) {
        texture = gl.createTexture()!; textures.set(image, texture); gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      } else gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform2f(gl.getUniformLocation(program, 'imageSize'), image.width, image.height);
      gl.uniform2f(gl.getUniformLocation(program, 'canvasSize'), width, height);
      gl.uniform2f(gl.getUniformLocation(program, 'offset'), -viewport.left, -viewport.top);
      gl.uniform1i(gl.getUniformLocation(program, 'artwork'), 0);
      attribute('position', positions, mesh.destination); attribute('texcoord', uvs, mesh.source);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, elements); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.triangles, gl.DYNAMIC_DRAW);
      gl.disable(gl.BLEND); gl.drawElements(gl.TRIANGLES, mesh.triangles.length, gl.UNSIGNED_SHORT, 0);
      return canvas;
    },
    dispose() {
      textures.forEach(texture => gl.deleteTexture(texture)); textures.clear();
      gl.deleteBuffer(positions); gl.deleteBuffer(uvs); gl.deleteBuffer(elements); gl.deleteProgram(program);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}

export function disposeDragonTurnMeshes(context: CanvasRenderingContext2D): void {
  gpuDrawers.get(context)?.dispose(); gpuDrawers.delete(context);
}

export function drawDragonTurnMesh(context: CanvasRenderingContext2D, image: HTMLCanvasElement,
  mesh: DragonTurnMesh, width: number, height: number, pivotX: number, pivotY: number): void {
  if (!gpuDrawers.has(context)) {
    let gpu: TurnMeshGpu | null = null;
    try { gpu = createGpuDrawer(); } catch { /* Fall back to the identical CPU mesh. */ }
    gpuDrawers.set(context, gpu);
  }
  const viewport = dragonMeshViewport(mesh, image.width, image.height);
  const gpu = gpuDrawers.get(context);
  if (gpu) {
    try {
      const warped = gpu.draw(image, mesh, viewport);
      context.drawImage(warped, 0, 0, viewport.width, viewport.height,
        -pivotX + viewport.left * width / image.width, -pivotY + viewport.top * height / image.height,
        viewport.width * width / image.width, viewport.height * height / image.height);
      return;
    } catch {
      gpu.dispose(); gpuDrawers.set(context, null);
      // If only this optional context was lost, keep the CPU deformation visible.
    }
  }
  const s = mesh.source, d = mesh.destination;
  for (let at = 0; at < mesh.triangles.length; at += 3) {
    const ids = [mesh.triangles[at], mesh.triangles[at + 1], mesh.triangles[at + 2]];
    const src = ids.map(i => [s[i * 2] * image.width, s[i * 2 + 1] * image.height]);
    const dst = ids.map(i => [d[i * 2] * width - pivotX, d[i * 2 + 1] * height - pivotY]);
    const [p, q, r] = src, [a, b, c] = dst;
    const det = p[0] * (q[1] - r[1]) + q[0] * (r[1] - p[1]) + r[0] * (p[1] - q[1]);
    if (Math.abs(det) < 1e-8) continue;
    const x1 = (a[0] * (q[1] - r[1]) + b[0] * (r[1] - p[1]) + c[0] * (p[1] - q[1])) / det;
    const x2 = (a[1] * (q[1] - r[1]) + b[1] * (r[1] - p[1]) + c[1] * (p[1] - q[1])) / det;
    const y1 = (a[0] * (r[0] - q[0]) + b[0] * (p[0] - r[0]) + c[0] * (q[0] - p[0])) / det;
    const y2 = (a[1] * (r[0] - q[0]) + b[1] * (p[0] - r[0]) + c[1] * (q[0] - p[0])) / det;
    const tx = a[0] - x1 * p[0] - y1 * p[1], ty = a[1] - x2 * p[0] - y2 * p[1];
    context.save(); context.beginPath();
    // Offset the triangle edges, rather than its radial vertices. The latter
    // leaves horizontal cracks in very long, thin triangles on Canvas2D.
    dst.forEach(([x, y], index) => {
      const before = dst[(index + 2) % 3], after = dst[(index + 1) % 3];
      const prevLength = Math.hypot(x - before[0], y - before[1]) || 1;
      const nextLength = Math.hypot(after[0] - x, after[1] - y) || 1;
      const normalA = [(y - before[1]) / prevLength, (before[0] - x) / prevLength];
      const normalB = [(after[1] - y) / nextLength, (x - after[0]) / nextLength];
      const amount = .55 / Math.max(.02, 1 + normalA[0] * normalB[0] + normalA[1] * normalB[1]);
      const xx = x + (normalA[0] + normalB[0]) * amount, yy = y + (normalA[1] + normalB[1]) * amount;
      if (index === 0) context.moveTo(xx, yy); else context.lineTo(xx, yy);
    });
    context.closePath(); context.clip(); context.transform(x1, x2, y1, y2, tx, ty); context.drawImage(image, 0, 0); context.restore();
  }
}
