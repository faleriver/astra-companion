import { dragonArtworkCrop, type DragonLayout } from './white-dragon-rig';
import { stancePlate, whiteDragonWalkPlate, type WhiteDragonStance } from './white-dragon-stance';

type Rect = { left: number; top: number; width: number; height: number };
type Point = readonly [number, number];

export const whiteDragonStanceFragment = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D originalBody;
uniform sampler2D plates;
uniform ivec2 rectOffset;
uniform vec4 artLayout;
uniform vec4 stance;
uniform vec4 nearLeg;
uniform vec4 farLeg;
uniform vec4 plateRegion;
uniform vec4 footShift;
uniform float walking;
uniform vec3 legX[4];
uniform vec3 legY[4];
out vec4 pixel;

vec4 premult(vec4 rgba) { return vec4(rgba.rgb * rgba.a, rgba.a); }

vec4 samplePlate(int index, vec2 point) {
  vec2 source = point - plateRegion.xy - vec2(.5);
  if (any(lessThan(source, vec2(0.0))) || any(greaterThanEqual(source, plateRegion.zw - vec2(1.0)))) return vec4(0.0);
  ivec2 cell = ivec2(source);
  vec2 fraction = source - vec2(cell);
  cell.x += index * int(plateRegion.z);
  vec4 a = texelFetch(plates, cell, 0), b = texelFetch(plates, cell + ivec2(1, 0), 0);
  vec4 c = texelFetch(plates, cell + ivec2(0, 1), 0), d = texelFetch(plates, cell + ivec2(1, 1), 0);
  if (a.a + b.a + c.a + d.a == 0.0) return vec4(0.0);
  return mix(mix(premult(a), premult(b), fraction.x), mix(premult(c), premult(d), fraction.x), fraction.y);
}

vec2 bone(int index, vec2 point) {
  vec3 p = vec3(point, 1.0);
  return vec2(dot(legX[index], p), dot(legY[index], p));
}

vec2 leg(vec2 point, vec4 pins, int first, vec2 shift) {
  float y = point.y, ankleY = pins.z;
  vec2 shoe = point - shift;
  if (y >= ankleY) return shoe;
  float bend = smoothstep(pins.x - 52.0, pins.x + 50.0, y);
  float cuff = smoothstep(ankleY - 48.0, ankleY, y);
  float flex = smoothstep(ankleY - 149.0, ankleY - 74.0, y) * (1.0 - cuff) * pins.w;
  vec2 result = mix(mix(bone(first, point), bone(first + 1, point), bend), shoe, cuff);
  return result + vec2(-22.0 * flex, 4.0 * flex * clamp((point.x - pins.y) / 28.0, -1.0, 1.0));
}

vec4 over(vec4 a, vec4 b) { return a * (1.0 - b.a) + b; }

void main() {
  // A texture row uses top-down artwork coordinates. The screen pass flips
  // gl_FragCoord.y when it reads this texture, as with the source textures.
  ivec2 target = ivec2(gl_FragCoord.xy) + rectOffset;
  vec4 base = texelFetch(originalBody, target, 0);
  vec2 point = (vec2(target) + .5 - artLayout.xy) / artLayout.zw;
  float x = point.x, y = point.y;
  float ankleLimit = max(nearLeg.z, farLeg.z);
  float edgeY = smoothstep(plateRegion.y + 4.0, plateRegion.y + 53.0, y) * (walking > .5
    ? 1.0 - smoothstep(plateRegion.y + plateRegion.w - 4.0, plateRegion.y + plateRegion.w, y)
    : 1.0 - smoothstep(ankleLimit - 34.0, ankleLimit, y));
  float edgeX = walking > .5
    ? smoothstep(plateRegion.x + 2.0, plateRegion.x + 8.0, x) * (1.0 - smoothstep(plateRegion.x + plateRegion.z - 8.0, plateRegion.x + plateRegion.z - 2.0, x))
    : smoothstep(plateRegion.x + 4.0, plateRegion.x + 36.0, x) * (1.0 - smoothstep(plateRegion.x + plateRegion.z - 33.0, plateRegion.x + plateRegion.z - 4.0, x));
  float amount = stance.x * edgeX * edgeY;
  if ((walking < .5 && base.a < (245.0 / 255.0)) || edgeY <= .001 || amount <= .001) { pixel = base; return; }
  float hang = 1.0 - smoothstep(688.0, 1045.0, y);
  float kneeBand = stance.w * smoothstep(704.0, 824.0, y) * (1.0 - smoothstep(916.0, 1060.0, y));
  float cloth = stance.y * .42 * hang + kneeBand * (-2.5 + 8.0 * smoothstep(338.0, 419.0, x));
  vec4 front = samplePlate(4, vec2(x - cloth, y - .52 * stance.z * hang));
  if (walking < .5 && front.a == 1.0) { pixel = vec4(mix(base.rgb, front.rgb, amount), base.a); return; }
  vec4 drawn = samplePlate(0, vec2(x - .48 * cloth, y - .30 * stance.z * hang));
  drawn = over(drawn, samplePlate(2, leg(point, farLeg, 2, footShift.zw)));
  drawn = over(drawn, samplePlate(1, leg(point, nearLeg, 0, footShift.xy)));
  drawn = over(drawn, samplePlate(3, point));
  drawn = over(drawn, front);
  if (walking > .5) {
    vec4 result = mix(premult(base), drawn, amount);
    pixel = vec4(result.a > .00001 ? result.rgb / result.a : vec3(0.0), result.a);
  } else pixel = drawn.a < .03 ? base : vec4(base.rgb * (1.0 - amount * drawn.a) + drawn.rgb * amount, base.a);
}`;

function inverseBone(from: Point, to: Point, restFrom: Point, restTo: Point) {
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const rx = restTo[0] - restFrom[0], ry = restTo[1] - restFrom[1];
  const length = Math.hypot(dx, dy), restLength = Math.hypot(rx, ry);
  const alongX = dx / (length * length), alongY = dy / (length * length);
  const acrossX = -dy / (length * restLength), acrossY = dx / (length * restLength);
  const a = alongX * rx - acrossX * ry, b = alongY * rx - acrossY * ry;
  const c = alongX * ry + acrossX * rx, d = alongY * ry + acrossY * rx;
  return [[a, b, restFrom[0] - a * from[0] - b * from[1]],
    [c, d, restFrom[1] - c * from[0] - d * from[1]]] as const;
}

export function whiteDragonGpuStanceInputs(layout: DragonLayout, state: WhiteDragonStance) {
  const pins = ({ knee, ankle, ankleFlex }: WhiteDragonStance['near']) => [knee[1], ...ankle, ankleFlex] as const;
  const bones = [state.near, state.far].flatMap(({ hip, knee, ankle, rest }) => [
    inverseBone(hip, knee, rest.hip, rest.knee), inverseBone(knee, ankle, rest.knee, rest.ankle),
  ]);
  const t = Math.max(0, Math.min(1, state.active / .19));
  const plate = state.walking ? whiteDragonWalkPlate : stancePlate;
  return { layout: [layout.left, layout.top, layout.width / dragonArtworkCrop.width, layout.height / dragonArtworkCrop.height] as const,
    plateRegion: [plate.left, plate.top, plate.width, plate.height] as const,
    footShift: [...state.near.shift, ...state.far.shift] as const, walking: state.walking ? 1 : 0,
    stance: [t * t * (3 - 2 * t), state.dx, state.dy, Math.max(-.45, Math.min(.65, state.near.flex + state.far.flex * .3))] as const,
    nearLeg: pins(state.near), farLeg: pins(state.far), legX: new Float32Array(bones.flatMap(pair => pair[0])),
    legY: new Float32Array(bones.flatMap(pair => pair[1])) };
}

export function createWhiteDragonGpuStance(gl: WebGL2RenderingContext, program: WebGLProgram) {
  const atlas = gl.createTexture(), framebuffer = gl.createFramebuffer();
  if (!atlas || !framebuffer) {
    gl.deleteTexture(atlas);
    gl.deleteFramebuffer(framebuffer);
    gl.deleteProgram(program);
    return;
  }
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const locations = { rect: uniform('rectOffset'), layout: uniform('artLayout'), stance: uniform('stance'),
    nearLeg: uniform('nearLeg'), farLeg: uniform('farLeg'), legX: uniform('legX[0]'), legY: uniform('legY[0]'),
    plateRegion: uniform('plateRegion'), footShift: uniform('footShift'), walking: uniform('walking') };
  gl.useProgram(program);
  gl.uniform1i(uniform('originalBody'), 0);
  gl.uniform1i(uniform('plates'), 1);
  let previousAtlas: ImageData | undefined;
  let previousTarget: WebGLTexture | undefined, previousWidth = 0, previousHeight = 0;
  return {
    draw(input: WebGLTexture, target: WebGLTexture, artwork: ImageData, rect: Rect, layout: DragonLayout, state: WhiteDragonStance): boolean {
      const values = whiteDragonGpuStanceInputs(layout, state);
      gl.useProgram(program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, input);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, atlas);
      if (previousAtlas !== artwork) {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, artwork.width, artwork.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, artwork.data);
        if (gl.getError() !== gl.NO_ERROR) return false;
        previousAtlas = artwork;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      try {
        if (target !== previousTarget || rect.width !== previousWidth || rect.height !== previousHeight) {
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
          if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return false;
          previousTarget = target;
          previousWidth = rect.width;
          previousHeight = rect.height;
        }
        gl.viewport(0, 0, rect.width, rect.height);
        gl.uniform2i(locations.rect, rect.left, rect.top);
        gl.uniform4f(locations.layout, ...values.layout);
        gl.uniform4f(locations.stance, ...values.stance);
        gl.uniform4f(locations.nearLeg, ...values.nearLeg);
        gl.uniform4f(locations.farLeg, ...values.farLeg);
        gl.uniform4f(locations.plateRegion, ...values.plateRegion);
        gl.uniform4f(locations.footShift, ...values.footShift);
        gl.uniform1f(locations.walking, values.walking);
        gl.uniform3fv(locations.legX, values.legX);
        gl.uniform3fv(locations.legY, values.legY);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        return !gl.isContextLost();
      } finally {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      }
    },
    dispose(): void {
      gl.deleteTexture(atlas);
      gl.deleteFramebuffer(framebuffer);
      gl.deleteProgram(program);
    },
  };
}
