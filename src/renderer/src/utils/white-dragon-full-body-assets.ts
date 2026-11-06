import { bounds, canvas, context, polygon, type Rect } from './white-dragon-arm-torso-assets';
import type { Point } from './white-dragon-arm-torso-art';
import { fullBodyLegs } from './white-dragon-full-body-poses';
import { dragonArtworkCrop } from './white-dragon-rig';
import { prepareDragonArtwork } from './white-dragon-renderer';

export const fullBodyLegArt = fullBodyLegs;
type Side = keyof typeof fullBodyLegs;
type Kind = 'skin' | 'shoe' | 'ornament' | 'skirt' | 'underlap' | 'plate' | 'reference';
type SkirtRole = 'back' | 'slit' | 'outer' | 'lining';

export interface FullBodyLayer {
  id: string;
  label: string;
  kind: Kind;
  side?: Side;
  source: HTMLCanvasElement;
  rect: Rect;
  path?: readonly Point[];
  generated?: boolean;
  skirtRole?: SkirtRole;
}

const { width, height } = dragonArtworkCrop;
type Cut = Omit<FullBodyLayer, 'source' | 'rect' | 'path'> & { path: readonly Point[] };

// These paths are exclusive owners in the cropped original. At overlapping
// cuts the later layer owns the source pixel, preserving its exact RGBA.
export const fullBodyCuts: readonly Cut[] = [
  { id: 'skirt-back', label: '开衩内的原画后裙', kind: 'skirt', skirtRole: 'back', path: [
    [313, 688], [337, 658], [346, 673], [336, 728], [344, 741], [371, 757],
    [376, 819], [401, 848], [418, 880], [426, 908], [420, 927], [408, 952],
    [415, 967], [431, 981], [425, 997], [408, 1022], [414, 1038], [438, 1057],
    [453, 1074], [435, 1091], [445, 1102], [473, 1118], [492, 1137], [479, 1152],
    [456, 1170], [464, 1184], [508, 1206], [536, 1231], [531, 1247], [516, 1267],
    [521, 1289], [532, 1303], [532, 1329], [506, 1322], [475, 1305], [452, 1303],
    [435, 1317], [406, 1336], [365, 1302], [338, 1285], [305, 1280], [282, 1308],
    [279, 1250], [297, 1226], [292, 1197], [270, 1161], [268, 1141], [297, 1110],
    [277, 1088], [250, 1064], [246, 1043], [265, 1018], [291, 986], [298, 964],
    [293, 946], [270, 914], [266, 892], [290, 864], [298, 844], [296, 824],
    [299, 794], [304, 766], [299, 744], [297, 724],
  ] },
  { id: 'skirt-slit', label: '原画开衩前缘', kind: 'skirt', skirtRole: 'slit', path: [
    [339, 651], [348, 671], [343, 692], [339, 714], [334, 728], [339, 741],
    [357, 749], [374, 760], [377, 790], [378, 820], [387, 832], [404, 849],
    [421, 881], [429, 915], [424, 930], [410, 952], [419, 969], [436, 982],
    [430, 1000], [409, 1027], [421, 1044], [439, 1057], [459, 1074], [438, 1092],
    [449, 1104], [476, 1118], [496, 1138], [483, 1154], [459, 1171], [466, 1183],
    [513, 1207], [542, 1231], [538, 1248], [519, 1275], [523, 1291], [534, 1302],
    [534, 1331], [556, 1335], [579, 1316], [572, 1259], [550, 1196], [531, 1144],
    [508, 1094], [490, 1043], [469, 994], [456, 944], [440, 893], [420, 842],
    [397, 779], [375, 711], [354, 656],
  ] },
  { id: 'skirt-outer-left', label: '画面左外飘片', kind: 'skirt', skirtRole: 'outer', path: [
    [195, 819], [242, 786], [286, 801], [298, 840], [272, 870], [273, 902],
    [297, 941], [307, 962], [285, 999], [250, 1035], [258, 1066], [291, 1095],
    [302, 1110], [276, 1137], [277, 1162], [298, 1197], [310, 1225], [315, 1260],
    [296, 1280], [278, 1316], [250, 1316], [216, 1302], [183, 1305], [155, 1300],
    [129, 1305], [94, 1297], [104, 1256], [118, 1190], [122, 1140], [134, 1070],
    [148, 1002], [165, 935], [184, 872],
  ] },
  { id: 'skirt-outer-right', label: '画面右外裙摆', kind: 'skirt', skirtRole: 'outer', path: [
    [566, 1024], [601, 1045], [649, 1102], [681, 1135], [727, 1145], [771, 1157],
    [825, 1177], [856, 1207], [895, 1251], [899, 1291], [870, 1322], [810, 1352],
    [757, 1354], [695, 1368], [642, 1360], [584, 1357], [550, 1334], [549, 1293],
    [566, 1256], [560, 1214], [544, 1170], [540, 1128], [551, 1060],
  ] },
  { id: 'left-skin', label: '画面左前腿原画皮肤', kind: 'skin', side: 'left', path: [
    [338, 657], [349, 673], [346, 690], [341, 709], [338, 724], [337, 732],
    [343, 741], [357, 748], [374, 759], [376, 784], [378, 819], [384, 828],
    [391, 835], [403, 847], [404, 864], [401, 884], [400, 907], [401, 929],
    [403, 950], [404, 975], [404, 1002], [405, 1029], [405, 1061], [405, 1090],
    [409, 1118], [410, 1140], [415, 1157], [419, 1172], [417, 1187], [423, 1209],
    [419, 1225], [371, 1227], [371, 1207], [375, 1188], [379, 1170], [376, 1157],
    [376, 1138], [377, 1118], [374, 1097], [370, 1078], [364, 1054], [358, 1032],
    [352, 1011], [345, 990], [340, 972], [337, 950], [334, 927], [336, 908],
    [339, 887], [342, 864], [344, 842], [343, 819], [340, 798], [335, 777],
    [330, 757], [327, 738], [323, 725], [320, 704], [315, 688], [325, 674],
  ] },
  { id: 'right-skin', label: '画面右后腿原画露肤', kind: 'skin', side: 'right', path: [
    [469, 1180], [480, 1186], [496, 1195], [496, 1209], [495, 1226], [500, 1236],
    [495, 1250], [485, 1260], [465, 1266], [445, 1253], [454, 1230], [460, 1214],
    [465, 1198],
  ] },
  { id: 'right-shoe', label: '画面右后鞋与鞋花', kind: 'shoe', side: 'right', path: [
    [501, 1237], [508, 1245], [516, 1255], [514, 1265], [507, 1267], [505, 1262],
    [501, 1262], [498, 1273], [493, 1283], [482, 1290], [468, 1295], [454, 1298],
    [441, 1299], [436, 1295], [435, 1286], [435, 1275], [439, 1264], [443, 1254],
    [449, 1246], [458, 1244], [468, 1244], [474, 1251], [483, 1251], [491, 1247],
  ] },
  { id: 'left-shoe', label: '画面左前鞋、脚背与鞋花', kind: 'shoe', side: 'left', path: [
    [371, 1204], [383, 1201], [394, 1200], [401, 1187], [408, 1194], [414, 1200],
    [425, 1199], [429, 1210], [430, 1220], [431, 1234], [430, 1248], [432, 1263],
    [435, 1281], [438, 1299], [440, 1311], [436, 1322], [430, 1328], [420, 1341],
    [411, 1349], [402, 1347], [390, 1340], [380, 1334], [371, 1326], [366, 1317],
    [366, 1306], [368, 1289], [371, 1269], [372, 1253], [371, 1240], [368, 1227],
    [368, 1218],
  ] },
  { id: 'left-thigh-ornament', label: '画面左大腿银饰', kind: 'ornament', side: 'left', path: [
    [335, 700], [343, 706], [343, 722], [340, 730], [350, 741], [358, 743],
    [366, 751], [375, 753], [375, 767], [359, 769], [359, 776], [353, 786],
    [347, 786], [343, 774], [339, 771], [331, 774], [328, 765], [330, 756],
    [332, 748], [326, 741], [326, 730], [322, 723], [327, 716],
  ] },
  { id: 'left-anklet', label: '画面左踝饰与垂坠', kind: 'ornament', side: 'left', path: [
    [368, 1110], [375, 1109], [381, 1116], [388, 1113], [394, 1119], [401, 1114],
    [408, 1117], [413, 1108], [417, 1114], [416, 1129], [413, 1135], [404, 1135],
    [399, 1141], [392, 1137], [390, 1147], [390, 1170], [383, 1175], [379, 1169],
    [381, 1149], [378, 1140], [375, 1137], [373, 1145], [376, 1154], [370, 1166],
    [369, 1183], [370, 1206], [366, 1218], [353, 1218], [350, 1212], [353, 1196],
    [355, 1177], [360, 1160], [357, 1151], [361, 1139], [365, 1133], [363, 1122],
  ] },
];

const legUnderpaint: Record<Side, readonly Point[]> = {
  left: [[341, 550], [379, 536], [411, 546], [423, 571], [419, 613], [410, 656],
    [407, 706], [403, 755], [404, 801], [407, 846], [408, 877], [405, 926], [409, 972],
    [410, 1028], [412, 1084], [416, 1120], [421, 1166], [415, 1203], [385, 1206],
    [378, 1167], [375, 1129], [368, 1086], [359, 1038], [347, 990], [338, 947],
    [337, 906], [340, 870], [339, 837], [330, 791], [321, 747], [313, 695],
    [311, 647], [315, 602], [325, 571]],
  right: [[413, 547], [448, 536], [481, 549], [493, 576], [496, 623], [505, 667],
    [507, 716], [503, 769], [496, 822], [496, 858], [503, 904], [505, 944], [501, 995],
    [500, 1052], [499, 1108], [495, 1160], [497, 1200], [497, 1231], [484, 1254],
    [453, 1255], [455, 1218], [458, 1185], [454, 1136], [449, 1090], [443, 1039],
    [441, 990], [439, 944], [438, 901], [440, 865], [435, 824], [429, 779],
    [422, 736], [414, 694], [409, 646], [403, 595], [404, 567]],
};

const liningContinuation: readonly Point[] = [
  [306, 650], [373, 642], [429, 707], [464, 856], [502, 1058], [525, 1175],
  [532, 1292], [509, 1313], [479, 1305], [450, 1302], [427, 1311], [407, 1314],
  [379, 1303], [358, 1294], [327, 1285], [306, 1244], [300, 1132], [294, 1008],
  [291, 861], [294, 730],
];

// The original front shoe had a narrow paper fringe to the right of its
// painted sole. It becomes detached once the shoe moves. Clear this strip
// from the active background only; the rest layers retain original ownership.
const frontSoleFringe: readonly Point[] = [
  [436, 1322], [446, 1310], [456, 1304], [465, 1304], [457, 1313],
  [447, 1324], [433, 1340], [418, 1353], [402, 1352], [402, 1344], [416, 1340],
];

function load(path: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('FULL_BODY_ASSET_UNAVAILABLE: ' + path));
    image.src = new URL(path.replace(/^\//, ''), document.baseURI).href;
  });
}

function fullImage(id: string, label: string, source: HTMLCanvasElement, kind: Kind = 'plate'): FullBodyLayer {
  return { id, label, source, rect: [0, 0, width, height], kind };
}

function paintMaterial(ctx: CanvasRenderingContext2D, atlas: HTMLImageElement | null,
  reference: HTMLCanvasElement, material: number, output: Rect): void {
  // Fall back to texture from the same original side, never to the other leg.
  const originalSamples: Rect[] = [[357, 906, 32, 54], [468, 1205, 19, 31], [311, 916, 19, 170]];
  ctx.drawImage(reference, ...originalSamples[material], ...output);
  if (!atlas) return;
  const cellW = atlas.naturalWidth / 2, cellH = atlas.naturalHeight / 2;
  ctx.globalAlpha = .75;
  ctx.drawImage(atlas, (material % 2 + .18) * cellW, (Math.floor(material / 2) + .18) * cellH,
    cellW * .64, cellH * .64, ...output);
  ctx.globalAlpha = 1;
}

function hiddenLeg(side: Side, reference: HTMLCanvasElement, atlas: HTMLImageElement | null): FullBodyLayer {
  const path = legUnderpaint[side], rect = bounds(path), [x, y, w, h] = rect;
  const source = canvas(w, h), ctx = context(source);
  ctx.save();
  polygon(ctx, path, x, y);
  ctx.clip();
  paintMaterial(ctx, atlas, reference, side === 'left' ? 0 : 1, [0, 0, w, h]);
  // The inferred hip stays inside the dress. Restrict the side shading to the
  // new supporting texture so the visible original leg keeps its painted light.
  const shadow = ctx.createLinearGradient(0, 0, w, 0);
  shadow.addColorStop(0, 'rgba(116, 83, 116, .25)');
  shadow.addColorStop(.45, 'rgba(116, 83, 116, 0)');
  shadow.addColorStop(.72, 'rgba(116, 83, 116, 0)');
  shadow.addColorStop(1, 'rgba(116, 83, 116, .22)');
  ctx.fillStyle = shadow;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
  return { id: side + '-underlap', label: (side === 'left' ? '画面左' : '画面右') + '被裙覆盖的皮肤搭接',
    kind: 'underlap', side, source, rect, path, generated: true };
}

export async function loadFullBodyArt() {
  const [image, atlas] = await Promise.all([
    load('/characters/white-dragon.png'),
    load('/characters/white-dragon-v1a4/lower-underpaint.png').catch(() => null),
  ]);
  const reference = prepareDragonArtwork(image);
  const pixels = context(reference).getImageData(0, 0, width, height).data;
  const ownership = new Uint8Array(width * height);
  const cutouts = fullBodyCuts.map((cut, index) => {
    const rect = bounds(cut.path), [x, y, w, h] = rect;
    const source = canvas(w, h), ctx = context(source);
    polygon(ctx, cut.path, x, y);
    ctx.fill();
    const mask = ctx.getImageData(0, 0, w, h).data;
    const owner = index + 1;
    for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) {
      const original = (y + row) * width + x + col;
      if (mask[(row * w + col) * 4 + 3] >= 128 && pixels[original * 4 + 3]) ownership[original] = owner;
    }
    return { ...cut, rect, source };
  });
  const base = canvas(width, height), baseContext = context(base);
  const basePixels = baseContext.createImageData(width, height);
  basePixels.data.set(pixels);
  for (const [index, item] of cutouts.entries()) {
    const [x, y, w, h] = item.rect, ctx = context(item.source);
    const piece = ctx.createImageData(w, h);
    for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) {
      const original = (y + row) * width + x + col;
      if (ownership[original] !== index + 1) continue;
      const p = original * 4;
      piece.data.set(pixels.subarray(p, p + 4), (row * w + col) * 4);
      basePixels.data.fill(0, p, p + 4);
    }
    ctx.putImageData(piece, 0, 0);
  }
  baseContext.putImageData(basePixels, 0, 0);
  const activeBase = canvas(width, height), activeContext = context(activeBase);
  activeContext.drawImage(base, 0, 0);
  activeContext.globalCompositeOperation = 'destination-out';
  polygon(activeContext, frontSoleFringe);
  activeContext.fill();

  // Neutral assembly is derived from independently rendered pieces. No original
  // reference layer or hidden material contributes to the resulting frame.
  const neutral = canvas(width, height), neutralContext = context(neutral);
  const assembled = baseContext.getImageData(0, 0, width, height);
  for (const piece of cutouts) {
    const [x, y, w, h] = piece.rect, local = context(piece.source).getImageData(0, 0, w, h).data;
    for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) {
      const p = (row * w + col) * 4;
      if (local[p + 3]) assembled.data.set(local.subarray(p, p + 4), ((y + row) * width + x + col) * 4);
    }
  }
  neutralContext.putImageData(assembled, 0, 0);

  // Extend the inner dress only into pixels exposed by removing the legs.
  // Original exterior background and the visible rim of the slit stay intact.
  const lining = canvas(width, height), liningContext = context(lining);
  liningContext.save();
  polygon(liningContext, liningContinuation);
  liningContext.clip();
  paintMaterial(liningContext, atlas, reference, 2, bounds(liningContinuation, 0));
  liningContext.restore();
  const liningPixels = liningContext.getImageData(0, 0, width, height);
  for (let index = 0; index < ownership.length; index++) {
    const cut = cutouts[ownership[index] - 1], p = index * 4;
    if (!cut?.side) liningPixels.data[p + 3] = 0;
    else liningPixels.data[p + 3] = Math.min(liningPixels.data[p + 3], pixels[p + 3]);
  }
  liningContext.putImageData(liningPixels, 0, 0);
  const liningLayer: FullBodyLayer = { ...fullImage('skirt-hidden-lining', '开衩背后的隐蔽裙里', lining, 'skirt'),
    skirtRole: 'lining', path: liningContinuation, generated: true };
  return {
    reference, referenceLayer: fullImage('reference', '原画参照', reference, 'reference'),
    neutralLayer: fullImage('reconstructed-neutral', '原画独占分件重组', neutral),
    baseLayer: fullImage('base-source', '躯干及未活动原画区域', base),
    activeBaseLayer: fullImage('base-posed', '活动底板 · 清除旧鞋边残线', activeBase),
    cutouts, hiddenLayers: [liningLayer, hiddenLeg('left', reference, atlas), hiddenLeg('right', reference, atlas)],
    width, height, ownership, underpaintSource: atlas ? 'atlas' : 'original-samples',
  };
}
