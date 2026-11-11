type Rect = { left: number; top: number; width: number; height: number };
type Layer = 'original' | 'foreground' | 'stance';

export type WhiteDragonWarpFrame = {
  grid: Rect;
  bottom: number;
  original: ImageData;
  body: ImageData;
  bodyMap: Float32Array;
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
uniform ivec2 viewportSize;
uniform ivec2 gridCells;
uniform ivec4 grid;
uniform ivec4 backingClip;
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

vec4 sampleArt(sampler2D art, sampler2D lattice, ivec2 target) {
  vec2 point = sourcePoint(lattice, target);
  if (all(lessThan(abs(point - vec2(target)), vec2(.0001)))) return premultiplied(texelFetch(art, target, 0));
  ivec2 cell = ivec2(floor(point));
  if (any(lessThan(cell, ivec2(0))) || any(greaterThanEqual(cell, viewportSize - 1))) return vec4(0.0);
  vec2 part = point - vec2(cell);
  vec4 top = mix(premultiplied(texelFetch(art, cell, 0)),
    premultiplied(texelFetch(art, cell + ivec2(1, 0), 0)), part.x);
  vec4 bottom = mix(premultiplied(texelFetch(art, cell + ivec2(0, 1), 0)),
    premultiplied(texelFetch(art, cell + ivec2(1, 1), 0)), part.x);
  return mix(top, bottom, part.y);
}

void main() {
  ivec2 screen = ivec2(gl_FragCoord.xy);
  screen.y = viewportSize.y - 1 - screen.y;
  if (screen.x < grid.x || screen.x >= grid.x + grid.z || screen.y < grid.y || screen.y >= warpBottom) {
    pixel = premultiplied(texelFetch(originalArt, screen, 0));
    return;
  }
  pixel = sampleArt(foregroundArt, bodyLattice, screen);
  if (pixel.a < 1.0 && all(greaterThanEqual(screen, backingClip.xy)) && all(lessThan(screen, backingClip.zw))) {
    pixel += (1.0 - pixel.a) * sampleArt(backingArt, backingLattice, screen);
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

function programFor(gl: WebGL2RenderingContext): WebGLProgram | null {
  const vertex = compile(gl, gl.VERTEX_SHADER, vertexSource), fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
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

export function createWhiteDragonGpuWarp(columns: number, rows: number, allowSoftware: boolean, onLost: () => void) {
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
  const textures = [...Object.values(sources), bodyLattice, backingLattice];
  function dispose(): void {
    canvas.removeEventListener('webglcontextlost', onLost);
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
  };
  gl.useProgram(program);
  for (const [unit, name] of ['originalArt', 'foregroundArt', 'backingArt', 'bodyLattice', 'backingLattice'].entries()) {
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
  canvas.addEventListener('webglcontextlost', onLost);
  let stanceReady = false;
  let firstFrame = true;

  function upload(texture: WebGLTexture | null, source: ImageData): void {
    gl!.activeTexture(gl!.TEXTURE0);
    gl!.bindTexture(gl!.TEXTURE_2D, texture);
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA8, source.width, source.height, 0, gl!.RGBA, gl!.UNSIGNED_BYTE, source.data);
  }

  return {
    canvas,
    resize(original: ImageData, foreground: ImageData, backing: ImageData): boolean {
      const max = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
      if (gl.isContextLost() || original.width > max || original.height > max) return false;
      canvas.width = original.width;
      canvas.height = original.height;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2i(uniforms.viewportSize, canvas.width, canvas.height);
      upload(sources.original, original);
      upload(sources.foreground, foreground);
      upload(sources.backing, backing);
      stanceReady = false;
      firstFrame = true;
      return gl.getError() === gl.NO_ERROR;
    },
    updateSourcePatch(left: number, top: number, patch: ImageData, foreground = patch, stance = foreground): void {
      gl.activeTexture(gl.TEXTURE0);
      const layers = [[sources.original, patch], [sources.foreground, foreground]] as [WebGLTexture, ImageData][];
      if (stanceReady) layers.push([sources.stance, stance]);
      for (const [texture, image] of layers) {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, left, top, image.width, image.height, gl.RGBA, gl.UNSIGNED_BYTE, image.data);
      }
    },
    updateStance(source: ImageData, patch?: Rect): void {
      if (!stanceReady) upload(sources.stance, source);
      else {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sources.stance);
        const { left, top, width, height } = patch ?? { left: 0, top: 0, width: source.width, height: source.height };
        if (patch) {
          gl.pixelStorei(gl.UNPACK_ROW_LENGTH, source.width);
          gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, left);
          gl.pixelStorei(gl.UNPACK_SKIP_ROWS, top);
        }
        gl.texSubImage2D(gl.TEXTURE_2D, 0, left, top, width, height, gl.RGBA, gl.UNSIGNED_BYTE, source.data);
        if (patch) {
          gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
          gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
          gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
        }
      }
      stanceReady = true;
    },
    draw(layer: Layer, frame: WhiteDragonWarpFrame): boolean {
      if (gl.isContextLost()) return false;
      const { grid, bottom, backing } = frame;
      gl.uniform4i(uniforms.grid, grid.left, grid.top, grid.width, grid.height);
      gl.uniform1i(uniforms.warpBottom, bottom);
      const clip = backing?.clip;
      if (clip) gl.uniform4i(uniforms.backingClip, clip.left, clip.top, clip.left + clip.width, clip.top + clip.height);
      else gl.uniform4i(uniforms.backingClip, 0, 0, 0, 0);
      for (const [unit, texture] of [sources.original, sources[layer], sources.backing, bodyLattice, backingLattice].entries()) {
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
      if (firstFrame) {
        firstFrame = false;
        return gl.getError() === gl.NO_ERROR;
      }
      return true;
    },
    dispose,
  };
}

export function sampleWhiteDragonWarpAlpha(frame: WhiteDragonWarpFrame, x: number, y: number, columns: number, rows: number): number {
  const { grid, bottom, original, body, bodyMap, backing } = frame;
  if (x < grid.left || x >= grid.left + grid.width || y < grid.top || y >= bottom) {
    return original.data[(y * original.width + x) * 4 + 3];
  }
  const u = (x - grid.left) * columns / grid.width, v = (y - grid.top) * rows / grid.height;
  const col = Math.floor(u), row = Math.floor(v);
  const at = (row * (columns + 1) + col) * 2, next = at + (columns + 1) * 2;
  const t = u - col, s = v - row;
  function alpha(source: ImageData, lattice: Float32Array): number {
    const mix = (a: number, b: number, f: number) => a + (b - a) * f;
    const sx = mix(mix(lattice[at], lattice[next], s), mix(lattice[at + 2], lattice[next + 2], s), t);
    const sy = mix(mix(lattice[at + 1], lattice[next + 1], s), mix(lattice[at + 3], lattice[next + 3], s), t);
    if (Math.abs(sx - x) < .0001 && Math.abs(sy - y) < .0001) return source.data[(y * source.width + x) * 4 + 3];
    const ix = Math.floor(sx), iy = Math.floor(sy);
    if (ix < 0 || iy < 0 || ix >= source.width - 1 || iy >= source.height - 1) return 0;
    const a = (iy * source.width + ix) * 4 + 3, b = a + source.width * 4;
    return mix(mix(source.data[a], source.data[a + 4], sx - ix), mix(source.data[b], source.data[b + 4], sx - ix), sy - iy);
  }
  const front = alpha(body, bodyMap);
  const clip = backing?.clip;
  if (!backing || !clip || x < clip.left || x >= clip.left + clip.width || y < clip.top || y >= clip.top + clip.height) return front;
  return front + (1 - front / 255) * alpha(backing.source, backing.map);
}
