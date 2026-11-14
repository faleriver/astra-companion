"""Lossless editable format export of the reviewed B18 interface ORA.

No redrawing, retargeting, runtime integration or Cubism-import claim.
"""
from pathlib import Path
from io import BytesIO
from zipfile import ZipFile
from xml.etree import ElementTree as ET
import hashlib
import json

from PIL import Image, ImageCms
from psd_tools import PSDImage
from psd_tools.constants import Compression, Resource
from psd_tools.psd import PSD
from psd_tools.psd.image_resources import ImageResource

HERE = Path(__file__).resolve().parent
ORA = HERE/'b18-shoulder-interface-v1/B18-shoulder-interface-v1.ora'
SOURCE = HERE/'source/B18_shy_shoulders_clothed.png'
OUT = HERE/'b18-shoulder-interface-psd-v1'

def sha(data):
    return hashlib.sha256(data).hexdigest()

def ref(path):
    return {'path': str(path), 'sha256': sha(path.read_bytes()), 'bytes': path.stat().st_size}

assert not OUT.exists(), 'DERIVATIVE_ALREADY_EXISTS'
assert sha(ORA.read_bytes()) == 'f135dd8543c3f2a8277319e81a4ea879a69cdeb912d3201c25c454ef5ba0f248'
assert sha(SOURCE.read_bytes()) == '7e6db529786b6994bacfbc7595697c84615db96b16ced52a0b6b1a21580ce5bb'
layers = []
with ZipFile(ORA) as archive:
    tree = ET.fromstring(archive.read('stack.xml'))
    reference = Image.open(BytesIO(archive.read('mergedimage.png'))).convert('RGBA')
    for layer in reversed(list(tree.find('stack'))):
        assert layer.tag == 'layer'
        attr = layer.attrib
        assert attr['composite-op'] == 'svg:src-over' and attr['opacity'] == '1.0'
        image = Image.open(BytesIO(archive.read(attr['src']))).convert('RGBA')
        layers.append({'name': attr['name'], 'image': image, 'src': attr['src'],
                       'x': int(attr.get('x', 0)), 'y': int(attr.get('y', 0)),
                       'visible': attr.get('visibility') != 'hidden'})
assert reference.size == (1024, 1536) and len(layers) == 10
assert reference.tobytes() == Image.open(SOURCE).convert('RGBA').tobytes()
project = PSDImage.new('RGBA', reference.size, depth=8, compression=Compression.RLE)
profile = ImageCms.ImageCmsProfile(ImageCms.createProfile('sRGB')).tobytes()
project.image_resources[Resource.ICC_PROFILE] = ImageResource(key=Resource.ICC_PROFILE, data=profile)
for item in layers:
    layer = project.create_pixel_layer(item['image'], name=item['name'], left=item['x'], top=item['y'])
    layer.visible = item['visible']
buffer = BytesIO()
project.save(buffer)
buffer.seek(0)
raw = PSD.read(buffer)
raw.layer_and_mask_information.layer_info.layer_count = -10
# The merge preview is the exact opaque source picture. Keep straight RGB/A;
# never add a white prematte to an already-transparent garment crop.
raw.image_data.set_data([channel.tobytes() for channel in reference.split()], raw.header)
OUT.mkdir()
destination = OUT/'B18-shoulder-interface-material-v1.psd'
with destination.open('wb') as stream:
    raw.write(stream)
reopened = PSDImage.open(destination)
assert reopened.size == reference.size and reopened.depth == 8 and reopened.color_mode.name == 'RGB'
assert reopened.image_resources.get_data(Resource.ICC_PROFILE) == profile
reconstructed = Image.new('RGBA', reference.size)
checks = []
assert len(reopened) == len(layers)
for original, layer in zip(layers, reopened):
    image = layer.topil().convert('RGBA')
    assert layer.name == original['name'] and layer.visible == original['visible']
    assert (layer.left, layer.top) == (original['x'], original['y'])
    assert image.size == original['image'].size
    assert image.tobytes() == original['image'].tobytes()
    if layer.visible:
        reconstructed.alpha_composite(image, (layer.left, layer.top))
    checks.append({'name': layer.name, 'source_ora_member': original['src'],
                   'visible': layer.visible, 'rgba_sha256': sha(image.tobytes()),
                   'rect_xywh': [layer.left, layer.top, image.width, image.height]})
assert reconstructed.tobytes() == reference.tobytes()
with Image.open(destination) as independent:
    assert independent.convert('RGBA').tobytes() == reference.tobytes()
receipt = {'schema': 'astra.editable-material-export.v1', 'source_ora': ref(ORA),
           'identity_source': ref(SOURCE), 'psd': ref(destination), 'layers': checks,
           'visible_reconstruction_RGBA_exact': True, 'independent_Pillow_merged_RGBA_exact': True,
           'all_layer_pixels_and_alpha_exact': True, 'format': 'RGB 8 bit, embedded sRGB',
           'editor_import_verified': False, 'runtime_approved': False,
           'scope': 'Editable visible-context and narrow inferred interfaces. No full hidden anatomy or standalone moving arm model.',
           'not_import_ready_reason': 'Context layers retain original background and contextual ornament regions. Further semantic separation is required before Cubism rigging.',
           'anatomical_anchors': None}
(OUT/'export-validation.json').write_text(json.dumps(receipt, ensure_ascii=False, indent=2)+'\n')
(OUT/'README_ZH.txt').write_text('B18 肩袖局部材料工程 · PSD 格式导出\n\n'
    '10 个真实像素图层，逐层回读与 ORA 源 PNG 的 RGBA 完全一致；默认重组及独立 Pillow 合成预览也与原图完全一致。\n'
    '原画、ORA 和既有手部接口未改写。源图与导出文件校验值、图层名称和范围见 export-validation.json。\n\n'
    '这是材料编辑文件：原饰件、手、腕饰、局部推测衬底与上下文可分别检查。上下文仍含原白色背景，部分饰件层仍含周边材料，不是可直接独立旋转的骨骼部件。\n'
    '未完成完整深腋、胸侧、背面，未验证 Cubism/Photoshop/CSP 实际导入，也未接入桌宠。不能把 PSD 导出通过算成整条手臂或模型完成。\n')
print(json.dumps({'psd': str(destination), 'layers_checked': len(checks), 'default_pixel_difference': 0, 'runtime_approved': False},ensure_ascii=False))
