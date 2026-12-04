"""Package traced Figure 2 source pixels as a neutral-preserving Cubism import PSD."""

import argparse
import hashlib
import json
import subprocess
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from xml.etree import ElementTree

from PIL import Image, ImageChops
from psd_tools import PSDImage
from psd_tools.constants import Compression, Resource
from psd_tools.psd import PSD


ROOT = Path(__file__).resolve().parents[1]
PRODUCTION = ROOT / 'output/astra-cubism-production'
BASE = PRODUCTION / 'authoring/Astra-Figure2-source.psd'
GUIDES = PRODUCTION / 'first-pass'
ORIGINAL = ROOT / 'apps/desktop/src/renderer/public/characters/white-dragon.png'
SVG = '{http://www.w3.org/2000/svg}'
SIZE = (903, 1379)
ORIGINAL_SHA256 = '3fe241d03899653c8071b9178d3ddd268163548b772fd5865bce8e5afe436c28'


def digest(data):
    return hashlib.sha256(data).hexdigest()


def guide_paths(folder, group):
    svg_path = folder / f'{group}-cut-guides.svg'
    metadata = json.loads((folder / f'{group}-keys.json').read_text())
    drawing = ElementTree.parse(svg_path).getroot()
    if drawing.attrib['viewBox'].split() != ['0', '0', *map(str, SIZE)]:
        raise ValueError(f'Wrong registration for {svg_path.name}')
    elements = {element.attrib['id']: element for element in drawing.iter(f'{SVG}path')}
    return [(name, elements[name].attrib) for name in metadata['sourceCutOrder']]


def rasterize_outline(path, svg_file):
    root = ElementTree.Element(f'{SVG}svg', {'width': str(SIZE[0]), 'height': str(SIZE[1]), 'viewBox': '0 0 903 1379'})
    ElementTree.SubElement(root, f'{SVG}path', {'d': path['d'], 'fill': 'white', 'fill-rule': path.get('fill-rule', 'nonzero')})
    svg_file.write_bytes(ElementTree.tostring(root))
    data = subprocess.run(['ffmpeg', '-v', 'error', '-c:v', 'librsvg', '-i', str(svg_file), '-frames:v', '1',
                           '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'], capture_output=True, check=True).stdout
    return Image.open(BytesIO(data)).convert('RGBA').getchannel('A').point(lambda value: 255 if value >= 128 else 0)


def visible_layers(group):
    return [(layer.name, layer.topil().convert('RGBA'), layer.offset) for layer in reversed(list(group)) if layer.visible]


def composite(layers):
    canvas = Image.new('RGBA', SIZE)
    for _, pixels, origin in layers:
        canvas.alpha_composite(pixels, origin)
    return canvas


def divide_source(pixels, guides):
    if pixels.size != SIZE:
        raise ValueError('The registered original_static layer must cover the PSD canvas')
    alpha = pixels.getchannel('A')
    owned = Image.new('L', SIZE)
    layers, notes = [], {}
    with TemporaryDirectory() as directory:
        for name, path in guides:
            if name in notes:
                raise ValueError(f'Duplicate path {name}')
            mask = rasterize_outline(path, Path(directory) / 'region.svg')
            exclusive = ImageChops.subtract(mask, owned)
            source_alpha = ImageChops.multiply(alpha, exclusive)
            box = source_alpha.getbbox()
            if box is None:
                raise ValueError(f'No original pixels selected for {name}')
            selected = pixels.crop(box)
            selected.putalpha(source_alpha.crop(box))
            layers.append((name, selected, box[:2]))
            notes[name] = {'box': list(box), 'rgbaSha256': digest(selected.tobytes()),
                           'selectedPixels': sum(source_alpha.histogram()[1:])}
            owned = ImageChops.lighter(owned, mask)
    backing = pixels.copy()
    backing.putalpha(ImageChops.subtract(alpha, ImageChops.multiply(alpha, owned)))
    return [('original_static_remainder', backing, (0, 0)), *layers], notes


def write_source(destination, profile, neutral, layers):
    project = PSDImage.new('RGBA', SIZE, depth=8, compression=Compression.RLE)
    project.image_resources[Resource.ICC_PROFILE] = profile
    for name, pixels, (left, top) in reversed(layers):
        project.create_pixel_layer(pixels, name=name, left=left, top=top, opacity=255)

    buffer = BytesIO()
    project.save(buffer)
    buffer.seek(0)
    raw = PSD.read(buffer)
    info = raw.layer_and_mask_information.layer_info
    info.layer_count = -abs(info.layer_count)
    matte = Image.new('RGBA', SIZE, 'white')
    matte.alpha_composite(neutral)
    channels = (*matte.convert('RGB').split(), neutral.getchannel('A'))
    raw.image_data.set_data([channel.tobytes() for channel in channels], raw.header)
    with destination.open('wb') as file:
        raw.write(file)


def export(base, guides, destination):
    manifest = json.loads(base.with_suffix('.layers.json').read_text())
    if (manifest['originalSha256'] != ORIGINAL_SHA256 or digest(ORIGINAL.read_bytes()) != ORIGINAL_SHA256
            or digest(base.read_bytes()) != manifest['psdSha256']):
        raise ValueError('Unverified source PSD')
    original = PSDImage.open(base)
    neutral = next(group for group in original if group.name == 'Figure2_Neutral')
    source = visible_layers(neutral)
    reference = composite(source)
    if digest(reference.tobytes()) != manifest['neutralRgbaSha256']:
        raise ValueError('Original neutral layers no longer match their recorded composite')
    outlines = [entry for group in ('follow', 'face') for entry in guide_paths(guides, group)]
    layers = []
    cuts = None
    for name, pixels, origin in source:
        if name == 'original_static' and origin == (0, 0):
            replacement, cuts = divide_source(pixels, outlines)
            layers.extend(replacement)
        else:
            layers.append((name, pixels, origin))
    if cuts is None or composite(layers).tobytes() != reference.tobytes():
        raise ValueError('The cuts changed the original neutral frame')
    write_source(destination, original.image_resources[Resource.ICC_PROFILE], reference, layers)
    reopened = PSDImage.open(destination)
    verified = visible_layers(reopened)
    if (reopened.depth != 8 or reopened.color_mode.name != 'RGB' or reopened.size != SIZE
            or reopened.image_resources.get_data(Resource.ICC_PROFILE) != original.image_resources.get_data(Resource.ICC_PROFILE)
            or [(name, pixels.tobytes(), origin) for name, pixels, origin in verified] !=
               [(name, pixels.tobytes(), origin) for name, pixels, origin in layers]
            or composite(verified).tobytes() != reference.tobytes()):
        raise ValueError('Written PSD did not preserve layer order, pixels and neutral composition')
    return {'state': 'registered-source-layers', 'width': SIZE[0], 'height': SIZE[1], 'originalSha256': ORIGINAL_SHA256,
            'basePsdSha256': manifest['psdSha256'], 'psdSha256': digest(destination.read_bytes()),
            'neutralRgbaSha256': digest(reference.tobytes()), 'visibleLayerCount': len(verified),
            'sourceCutOrder': [name for name, _ in outlines], 'cuts': cuts,
            'editorImportVerified': False, 'hasHiddenRevealPaint': False}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base', type=Path, default=BASE)
    parser.add_argument('--guides', type=Path, default=GUIDES)
    parser.add_argument('--output', type=Path, default=GUIDES / 'Astra-Figure2-V1-import.psd')
    args = parser.parse_args()
    receipt = export(args.base, args.guides, args.output)
    args.output.with_suffix('.layers.json').write_text(json.dumps(receipt, ensure_ascii=False, indent=2) + '\n')
    print(f"Verified {receipt['visibleLayerCount']} source layers and exact neutral composition")
