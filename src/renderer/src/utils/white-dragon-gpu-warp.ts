import { createWhiteDragonGpuStance, whiteDragonStanceFragment } from './white-dragon-gpu-stance';
import type { DragonLayout } from './white-dragon-rig';
import type { WhiteDragonShowTile } from './white-dragon-show-types';
import type { WhiteDragonStance } from './white-dragon-stance';

type Rect = { left: number; top: number; width: number; height: number };
type Layer = 'original' | 'foreground';
export type WhiteDragonWarpShowTile = WhiteDragonShowTile & { placement: Rect };

export type WhiteDragonWarpFrame = {
  grid: Rect;
  bottom: number;
  original: ImageData;
  body: ImageData;
  bodyMap: Float32Array;
  showTiles?: readonly WhiteDragonWarpShowTile[];
  backing?: { source: ImageData; map: Float32Array; clip: Rect };
};

const vertexSource = `#version 300 es
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

const fragmentSource = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D originalArt;
uniform sampler2D foregroundArt;
uniform sampler2D backingArt;
uniform sampler2D bodyLattice;
uniform sampler2D backingLattice;
uniform sampler2D stanceArt;
uniform sampler2D showBase;
uniform sampler2D showDetail;
uniform vec4 showBaseRect;
uniform vec4 showDetailRect;
uniform vec2 showBaseSize;
uniform vec2 showDetailSize;
uniform int showCount;
uniform ivec2 viewportSize;
uniform ivec2 gridCells;
uniform ivec4 grid;
uniform ivec4 backingClip;
uniform ivec4 stanceClip;
uniform int warpBottom;
out vec4 pixel;

vec4 premultiplied(vec4 rgba) { return vec4(rgba.rgb * rgba.a, rgba.a); }

vec2 sourcePoint(sampler2D lattice, ivec2 target) {
  vec2 location = vec2(target - grid.xy) * vec2(gridCells) / vec2(grid.zw);
  ivec2 cell = ivec2(floor(location));
  vec2 part = location - vec2(cell);
  vec2 left = mix(texelFetch(lattice, cell, 0).rg, texelFetch(lattice, cell + ivec2(0, 1), 0).rg, part.y);
  vec2 right = mix(texelFetch(lattice, cell + ivec2(1, 0), 0).rg, texelFetch(lattice, cell + ivec2(1, 1), 0).rg, part.y);
  return mix(left, right, part.x);
}

bool insideShow(vec2 point, vec4 rect) {
  return all(greaterThanEqual(point, rect.xy)) && all(lessThan(point, rect.xy + rect.zw));
}

vec4 fetchShow(sampler2D image, vec2 point, vec4 rect, vec2 size) {
  vec2 local = clamp((point - rect.xy) / rect.zw * size, vec2(.5), size - .5);
  return textureLod(image, local / vec2(textureSize(image, 0)), 0.0);
}

vec4 fetchArt(sampler2D art, ivec2 point, bool withStance, bool withShow) {
  if (withShow && showCount > 0) {
    vec2 center = vec2(point) + .5;
    if (showCount > 1 && insideShow(center, showDetailRect)) return fetchShow(showDetail, center, showDetailRect, showDetailSize);
    if (insideShow(center, showBaseRect)) return fetchShow(showBase, center, showBaseRect, showBaseSize);
  }
  if (withStance && all(greaterThanEqual(point, stanceClip.xy)) && all(lessThan(point, stanceClip.zw))) {
    return premultiplied(texelFetch(stanceArt, point - stanceClip.xy, 0));
  }
  return premultiplied(texelFetch(art, point, 0));
}

vec4 sampleArt(sampler2D art, sampler2D lattice, ivec2 target, bool withStance, bool withShow) {
  vec2 point = sourcePoint(lattice, target);
  if (all(lessThan(abs(point - vec2(target)), vec2(.0001)))) return fetchArt(art, target, withStance, withShow);
  ivec2 cell = ivec2(floor(point));
  if (any(lessThan(cell, ivec2(0))) || any(greaterThanEqual(cell, viewportSize - 1))) return vec4(0.0);
  vec2 part = point - vec2(cell);
  vec4 top = mix(fetchArt(art, cell, withStance, withShow), fetchArt(art, cell + ivec2(1, 0), withStance, withShow), part.x);
  vec4 bottom = mix(fetchArt(art, cell + ivec2(0, 1), withStance, withShow), fetchArt(art, cell + ivec2(1, 1), withStance, withShow), part.x);
  return mix(top, bottom, part.y);
}

void main() {
  ivec2 screen = ivec2(gl_FragCoord.xy);
  screen.y = viewportSize.y - 1 - screen.y;
  if (screen.x < grid.x || screen.x >= grid.x + grid.z || screen.y < grid.y || screen.y >= warpBottom) {
    pixel = fetchArt(originalArt, screen, false, true);
    return;
  }
  pixel = sampleArt(foregroundArt, bodyLattice, screen, stanceClip.x < stanceClip.z, true);
  if (pixel.a < 1.0 && all(greaterThanEqual(screen, backingClip.xy)) && all(lessThan(screen, backingClip.zw))) {
    pixel += (1.0 - pixel.a) * sampleArt(backingArt, backingLattice, screen, false, false);
  }
}`;

function compile(gl: WebGL2RenderingContext, kind: number, source: string): WebGLShader | null {
  const shader = gl.createShader(kind);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  gl.deleteShader(shader);
  return null;
}

function programFor(gl: WebGL2RenderingContext, fragmentText = fragmentSource): WebGLProgram | null {
  const vertex = compile(gl, gl.VERTEX_SHADER, vertexSource), fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentText);
  const program = vertex && fragment && gl.createProgram();
  if (program && vertex && fragment) {
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
  }
  if (vertex) gl.deleteShader(vertex);
  if (fragment) gl.deleteShader(fragment);
  if (!program) return null;
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
  gl.deleteProgram(program);
  return null;
}

export function createWhiteDragonGpuWarp(columns: number, rows: number, allowSoftware: boolean, onLost: () => void, bakeStance = true) {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false,
    preserveDrawingBuffer: true, failIfMajorPerformanceCaveat: !allowSoftware, powerPreference: 'high-performance' });
  if (!gl) return;
  const program = programFor(gl);
  if (!program) {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return;
  }
  const sources = { original: gl.createTexture(), foreground: gl.createTexture(), backing: gl.createTexture(), stance: gl.createTexture() };
  const bodyLattice = gl.createTexture(), backingLattice = gl.createTexture();
  const showTextures = [gl.createTexture(), gl.createTexture()];
  const textures = [...Object.values(sources), bodyLattice, backingLattice, ...showTextures];
  const showTileCapacity = 630;
  const showSlots = showTextures.map(texture => ({
    texture, bitmap: undefined as WhiteDragonShowTile['bitmap'] | undefined, revision: undefined as number | undefined, width: showTileCapacity, height: showTileCapacity,
  }));
  let disposed = false;
  let stanceBaker: ReturnType<typeof createWhiteDragonGpuStance>;
  function dispose(): void {
    if (disposed) return;
    disposed = true;
    canvas.removeEventListener('webglcontextlost', onLost);
    stanceBaker?.dispose();
    for (const texture of textures) gl!.deleteTexture(texture);
    gl!.deleteProgram(program);
    if (!gl!.isContextLost()) gl!.getExtension('WEBGL_lose_context')?.loseContext();
    canvas.width = canvas.height = 1;
  }
  if (textures.some(texture => !texture)) {
    dispose();
    return;
  }
  const uniforms = {
    viewportSize: gl.getUniformLocation(program, 'viewportSize'), grid: gl.getUniformLocation(program, 'grid'),
    backingClip: gl.getUniformLocation(program, 'backingClip'), warpBottom: gl.getUniformLocation(program, 'warpBottom'),
    stanceClip: gl.getUniformLocation(program, 'stanceClip'),
    showCount: gl.getUniformLocation(program, 'showCount'),
    showRect: ['showBaseRect', 'showDetailRect'].map(name => gl.getUniformLocation(program, name)),
    showSize: ['showBaseSize', 'showDetailSize'].map(name => gl.getUniformLocation(program, name)),
  };
  gl.useProgram(program);
  for (const [unit, name] of ['originalArt', 'foregroundArt', 'backingArt', 'bodyLattice', 'backingLattice', 'stanceArt', 'showBase', 'showDetail'].entries()) {
    gl.uniform1i(gl.getUniformLocation(program, name), unit);
  }
  gl.uniform2i(gl.getUniformLocation(program, 'gridCells'), columns, rows);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  gl.disable(gl.DITHER);
  gl.disable(gl.BLEND);
  for (const texture of textures) {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  for (const texture of [bodyLattice, backingLattice]) {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, columns + 1, rows + 1, 0, gl.RG, gl.FLOAT, null);
  }
  gl.bindTexture(gl.TEXTURE_2D, sources.stance);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  for (const [i, texture] of showTextures.entries()) {
    gl.activeTexture(gl.TEXTURE6 + i);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, showTileCapacity, showTileCapacity, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }
  gl.activeTexture(gl.TEXTURE0);
  if (bakeStance) {
    const stanceProgram = programFor(gl, whiteDragonStanceFragment);
    if (stanceProgram) stanceBaker = createWhiteDragonGpuStance(gl, stanceProgram);
  }
  canvas.addEventListener('webglcontextlost', onLost);
  let stanceWidth = 1, stanceHeight = 1;
  let firstFrame = true, checkedShowSlots = 0;

  function upload(texture: WebGLTexture | null, source: ImageData): void {
    gl!.activeTexture(gl!.TEXTURE0);
    gl!.bindTexture(gl!.TEXTURE_2D, texture);
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA8, source.width, source.height, 0, gl!.RGBA, gl!.UNSIGNED_BYTE, source.data);
  }

  function bindStance(rect: Rect): void {
    gl!.activeTexture(gl!.TEXTURE5);
    gl!.bindTexture(gl!.TEXTURE_2D, sources.stance);
    if (stanceWidth === rect.width && stanceHeight === rect.height) return;
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA8, rect.width, rect.height, 0, gl!.RGBA, gl!.UNSIGNED_BYTE, null);
    stanceWidth = rect.width;
    stanceHeight = rect.height;
  }

  function bindShowTiles(tiles: readonly WhiteDragonWarpShowTile[] | undefined): void {
    gl!.uniform1i(uniforms.showCount, tiles?.length ?? 0);
    if (!tiles?.length) {
      for (const slot of showSlots) { slot.bitmap = undefined; slot.revision = undefined; }
      return;
    }
    for (const [index, tile] of tiles.entries()) {
      const slot = showSlots[index];
      const { bitmap, placement: { left, top, width, height } } = tile;
      const size = tile.textureSize ?? tile.bounds;
      gl!.activeTexture(gl!.TEXTURE6 + index);
      gl!.bindTexture(gl!.TEXTURE_2D, slot.texture);
      if (slot.bitmap !== bitmap || slot.revision !== tile.revision) {
        if (size.width > slot.width || size.height > slot.height) {
          slot.width = Math.max(slot.width, size.width);
          slot.height = Math.max(slot.height, size.height);
          gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA8, slot.width, slot.height, 0, gl!.RGBA, gl!.UNSIGNED_BYTE, null);
        }
        // Heart ImageBitmaps are already premultiplied. Live canvases need
        // the same upload representation; reset unpack state for CPU patches.
        gl!.pixelStorei(gl!.UNPACK_PREMULTIPLY_ALPHA_WEBGL, tile.revision === undefined ? 0 : 1);
        try { gl!.texSubImage2D(gl!.TEXTURE_2D, 0, 0, 0, gl!.RGBA, gl!.UNSIGNED_BYTE, bitmap); }
        finally { gl!.pixelStorei(gl!.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0); }
        slot.bitmap = bitmap;
        slot.revision = tile.revision;
      }
      gl!.uniform4f(uniforms.showRect[index], left, top, width, height);
      gl!.uniform2f(uniforms.showSize[index], size.width, size.height);
    }
  }

  return {
    canvas,
    resize(original: ImageData, foreground: ImageData, backing: ImageData): boolean {
      const max = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
      if (gl.isContextLost() || original.width > max || original.height > max) return false;
      canvas.width = original.width;
      canvas.height = original.height;
      gl.useProgram(program);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2i(uniforms.viewportSize, canvas.width, canvas.height);
      upload(sources.original, original);
      upload(sources.foreground, foreground);
      upload(sources.backing, backing);
      firstFrame = true;
      return gl.getError() === gl.NO_ERROR;
    },
    updateSourcePatch(left: number, top: number, patch: ImageData, foreground = patch): void {
      gl.activeTexture(gl.TEXTURE0);
      const layers = [[sources.original, patch], [sources.foreground, foreground]] as [WebGLTexture, ImageData][];
      for (const [texture, image] of layers) {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, left, top, image.width, image.height, gl.RGBA, gl.UNSIGNED_BYTE, image.data);
      }
    },
    paintStance(layer: Layer, atlas: ImageData, rect: Rect, layout: DragonLayout, state: WhiteDragonStance): boolean {
      const input = sources[layer], target = sources.stance;
      if (!stanceBaker || !input || !target || gl.isContextLost()) return false;
      bindStance(rect);
      if (stanceBaker.draw(input, target, atlas, rect, layout, state)) return true;
      stanceBaker.dispose();
      stanceBaker = undefined;
      return false;
    },
    updateStance(source: ImageData, { left, top, width, height }: Rect): void {
      bindStance({ left, top, width, height });
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, source.width);
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, left);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, top);
      try {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, source.data);
      } finally {
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      }
    },
    draw(layer: Layer, frame: WhiteDragonWarpFrame, stance?: Rect): boolean {
      if (gl.isContextLost()) return false;
      const { grid, bottom, backing } = frame;
      gl.useProgram(program);
      try { bindShowTiles(frame.showTiles); } catch { return false; }
      gl.uniform4i(uniforms.grid, grid.left, grid.top, grid.width, grid.height);
      gl.uniform1i(uniforms.warpBottom, bottom);
      const clip = backing?.clip;
      if (clip) gl.uniform4i(uniforms.backingClip, clip.left, clip.top, clip.left + clip.width, clip.top + clip.height);
      else gl.uniform4i(uniforms.backingClip, 0, 0, 0, 0);
      if (stance) gl.uniform4i(uniforms.stanceClip, stance.left, stance.top, stance.left + stance.width, stance.top + stance.height);
      else gl.uniform4i(uniforms.stanceClip, 0, 0, 0, 0);
      for (const [unit, texture] of [sources.original, sources[layer], sources.backing, bodyLattice, backingLattice, sources.stance].entries()) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, texture);
      }
      gl.activeTexture(gl.TEXTURE3);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, columns + 1, rows + 1, gl.RG, gl.FLOAT, frame.bodyMap);
      if (backing) {
        gl.activeTexture(gl.TEXTURE4);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, columns + 1, rows + 1, gl.RG, gl.FLOAT, backing.map);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (firstFrame || (frame.showTiles?.length ?? 0) > checkedShowSlots) {
        firstFrame = false;
        checkedShowSlots = Math.max(checkedShowSlots, frame.showTiles?.length ?? 0);
        return gl.getError() === gl.NO_ERROR;
      }
      return true;
    },
    async prepareShowTiles(tiles: readonly WhiteDragonWarpShowTile[], frame: WhiteDragonWarpFrame): Promise<boolean> {
      // This surface is offscreen. Complete the actual fitted Canvas upload
      // and first shader draw while the show is still loading; the caller
      // never copies this preparation frame into the visible canvas.
      if (disposed || gl.isContextLost() || !this.draw('original', { ...frame, showTiles: tiles })) return false;
      const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!fence) return false;
      gl.flush();
      const started = performance.now();
      try {
        while (!disposed && !gl.isContextLost()) {
          const status = gl.clientWaitSync(fence, 0, 0);
          if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) return gl.getError() === gl.NO_ERROR;
          if (status === gl.WAIT_FAILED || performance.now() - started > 2500) return false;
          // Yield to input/Stop while the GPU prepares the new asset. This
          // is loading time, not elapsed animation time or a frame-rate cap.
          await new Promise<void>(resolve => setTimeout(resolve, 8));
        }
        return false;
      } finally { gl.deleteSync(fence); }
    },
    dispose,
  };
}

function sampleShowAlpha(tiles: readonly WhiteDragonWarpShowTile[] | undefined, x: number, y: number): number | undefined {
  if (!tiles) return undefined;
  for (let index = tiles.length - 1; index >= 0; index--) {
    const tile = tiles[index];
    const { bounds, placement } = tile;
    const u = (x + .5 - placement.left) / placement.width, v = (y + .5 - placement.top) / placement.height;
    if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;
    const alpha = typeof tile.alpha === 'function' ? tile.alpha() : tile.alpha;
    const { width, height } = tile.textureSize ?? bounds;
    const sx = Math.max(0, Math.min(width - 1, u * width - .5));
    const sy = Math.max(0, Math.min(height - 1, v * height - .5));
    const x0 = Math.floor(sx), y0 = Math.floor(sy), x1 = Math.min(x0 + 1, width - 1), y1 = Math.min(y0 + 1, height - 1);
    const t = sx - x0, s = sy - y0;
    return (alpha[y0 * width + x0] * (1 - t) + alpha[y0 * width + x1] * t) * (1 - s)
      + (alpha[y1 * width + x0] * (1 - t) + alpha[y1 * width + x1] * t) * s;
  }
  return undefined;
}

export function sampleWhiteDragonWarpAlpha(frame: WhiteDragonWarpFrame, x: number, y: number, columns: number, rows: number): number {
  const { grid, bottom, original, body, bodyMap, backing, showTiles } = frame;
  const sourceAlpha = (source: ImageData, x: number, y: number, withShow: boolean) =>
    (withShow ? sampleShowAlpha(showTiles, x, y) : undefined) ?? source.data[(y * source.width + x) * 4 + 3];
  if (x < grid.left || x >= grid.left + grid.width || y < grid.top || y >= bottom) {
    return sourceAlpha(original, x, y, true);
  }
  const u = (x - grid.left) * columns / grid.width, v = (y - grid.top) * rows / grid.height;
  const col = Math.floor(u), row = Math.floor(v);
  const at = (row * (columns + 1) + col) * 2, next = at + (columns + 1) * 2;
  const t = u - col, s = v - row;
  function alpha(source: ImageData, lattice: Float32Array, withShow: boolean): number {
    const mix = (a: number, b: number, f: number) => a + (b - a) * f;
    const sx = mix(mix(lattice[at], lattice[next], s), mix(lattice[at + 2], lattice[next + 2], s), t);
    const sy = mix(mix(lattice[at + 1], lattice[next + 1], s), mix(lattice[at + 3], lattice[next + 3], s), t);
    if (Math.abs(sx - x) < .0001 && Math.abs(sy - y) < .0001) return sourceAlpha(source, x, y, withShow);
    const ix = Math.floor(sx), iy = Math.floor(sy);
    if (ix < 0 || iy < 0 || ix >= source.width - 1 || iy >= source.height - 1) return 0;
    return mix(mix(sourceAlpha(source, ix, iy, withShow), sourceAlpha(source, ix + 1, iy, withShow), sx - ix),
      mix(sourceAlpha(source, ix, iy + 1, withShow), sourceAlpha(source, ix + 1, iy + 1, withShow), sx - ix), sy - iy);
  }
  const front = alpha(body, bodyMap, true);
  const clip = backing?.clip;
  if (!backing || !clip || x < clip.left || x >= clip.left + clip.width || y < clip.top || y >= clip.top + clip.height) return front;
  return front + (1 - front / 255) * alpha(backing.source, backing.map, false);
}
