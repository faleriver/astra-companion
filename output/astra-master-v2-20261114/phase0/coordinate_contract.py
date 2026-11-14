"""Explicit image-coordinate conversion for source-package integration.

This is an authoring validator, not a replacement production renderer. It does
not invent joints, fill omitted image strips, recenter poses, or resize assets.
All transforms are image-space affine mappings to the unchanged 906x1400 source.
"""
from dataclasses import dataclass
from math import isfinite

@dataclass(frozen=True)
class Space:
    id: str
    size: tuple[int, int]
    # x_source = scale*x_local + x_offset, similarly y.
    scale_to_source: float
    offset_to_source: tuple[float, float]

SPACES = {
    'figure2-source': Space('figure2-source', (906, 1400), 1, (0, 0)),
    'runtime-crop': Space('runtime-crop', (903, 1379), 1, (0, 21)),
    'c00-crop': Space('c00-crop', (903, 1358), 1, (0, 21)),
    'q1-legs-canvas': Space('q1-legs-canvas', (1200, 1800), 1, (-147, -180)),
    'arm-work': Space('arm-work', (1536, 1536), 2/3, (-88/1.5, -20/1.5)),
}

def crop_size(rect, *, convention):
    if len(rect) != 4 or not all(isinstance(v, int) for v in rect):
        raise ValueError('CROP_REQUIRES_FOUR_INTEGERS')
    a,b,c,d = rect
    if convention == 'xywh': width,height=c,d
    elif convention == 'xyxy': width,height=c-a,d-b
    else: raise ValueError('CROP_CONVENTION_REQUIRED')
    if a<0 or b<0 or width<=0 or height<=0: raise ValueError('INVALID_CROP')
    return width,height

def assert_canvas(space_id, actual_size):
    if tuple(actual_size) != SPACES[space_id].size:
        raise ValueError(f'CANVAS_MISMATCH:{space_id}:{actual_size}')

def convert_point(point, from_space, to_space, *, require_target_coverage=True):
    if point is None: return None
    if len(point)!=2 or not all(isinstance(v,(int,float)) and isfinite(v) for v in point):
        raise ValueError('POINT_NOT_FINITE')
    a,b=SPACES[from_space],SPACES[to_space]
    if not (0<=point[0]<a.size[0] and 0<=point[1]<a.size[1]):
        raise ValueError('SOURCE_POINT_OUTSIDE_CANVAS')
    source = [point[i]*a.scale_to_source+a.offset_to_source[i] for i in range(2)]
    target = tuple((source[i]-b.offset_to_source[i])/b.scale_to_source for i in range(2))
    if require_target_coverage and not (0<=target[0]<b.size[0] and 0<=target[1]<b.size[1]):
        raise ValueError('TARGET_HAS_NO_SOURCE_PIXELS_HERE')
    return target

def transform_joint(record, from_space, to_space):
    """A surface proxy may move spaces but can never become a bone center."""
    result=dict(record)
    result['xy_px']=convert_point(record.get('xy_px'),from_space,to_space)
    result['space']=to_space
    result['true_anatomical_bone_center']=None
    return result
