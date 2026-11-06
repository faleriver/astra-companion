#!/usr/bin/env python3
"""Build an editable, source-registered gray reference on the existing Astra anatomy scene."""

from itertools import combinations
import json
import math
from pathlib import Path
import sys

import bpy
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_white_dragon_body_reference import (  # noqa: E402
    CROP, HEIGHT, LIFT_OFF, ORIGINAL_SHA, SCALE, SOLE, WIDTH, alter_pose, insert_pose_keyframe,
    projected, sha, stance_sample, world,
)


CLIP = (
    ("K0", 0., 0., 0.), ("K1", .6, .30, 0.), ("K2", 1.2, 1., .12),
    ("K3", 1.8, .64, 1.), ("K4", 2.8, .08, .15), ("K5", 3.8, 0., 0.),
)
FPS = 60
ARM = ("clavicle_l", "upperarm_l", "lowerarm_l")
ROOT = Path(__file__).resolve().parents[1]
ANATOMY = ROOT / "docs/white-dragon-body-reconstruction/reference/white-dragon-anatomy.blend"
ORIGINAL = ROOT / "apps/desktop/src/renderer/public/characters/white-dragon.png"


def matte(value):
    material = bpy.data.materials.new(f"Proxy graphite {value:.2f}")
    material.diffuse_color = (value, value, value, 1)
    material.use_nodes = True
    shader = material.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = material.diffuse_color
    shader.inputs["Roughness"].default_value = .81
    return material


class ProxyScene:
    def __init__(self, rig):
        self.rig = rig
        self.parts = []
        self.follow = []
        self.collection = bpy.data.collections.new("Coordinated · editable assembly proxies")
        bpy.context.scene.collection.children.link(self.collection)

    def part(self, name, geometry, value, driver, kind, anchor, evidence, corrective=None):
        vertices, faces = geometry
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata([world(point) for point in vertices], [], faces)
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        self.collection.objects.link(obj)
        obj.data.materials.append(matte(value))
        obj.pass_index = 2 + len(self.parts)
        for face in mesh.polygons:
            face.use_smooth = True
        if kind == "hanging-root":
            self.follow.append((obj, driver, world(anchor)))
        else:
            modifier = obj.modifiers.new("Single owner · rest-relative", "ARMATURE")
            modifier.object = self.rig
            group = obj.vertex_groups.new(name=driver)
            group.add(list(range(len(vertices))), 1, "REPLACE")
        if corrective is not None:
            obj.shape_key_add(name="Basis")
            shaped = obj.shape_key_add(name="Contact / inertia proxy")
            for vertex, point in zip(shaped.data, vertices):
                vertex.co = world(corrective(point))
        self.parts.append({"name": name, "objectIndex": obj.pass_index, "driver": driver,
                           "binding": kind, "anchorSourcePx": anchor, "evidence": evidence})
        return obj

    def set_frame(self, frame, leg, arm, sleeve, tail):
        for obj, bone, anchor in self.follow:
            pose = self.rig.pose.bones[bone]
            obj.location = pose.matrix @ pose.bone.matrix_local.inverted() @ anchor - anchor
            obj.keyframe_insert(data_path="location", frame=frame)
        for name, value in (("Skirt · near opening", leg), ("Sleeve · near", sleeve),
                            ("Sleeve · far", sleeve * .28), ("Tail · volume", tail),
                            ("Wing · near", arm * .30), ("Wing · far", arm * .26)):
            shape = self.collection.objects[name].data.shape_keys.key_blocks[1]
            shape.value = value
            shape.keyframe_insert(data_path="value", frame=frame)


def ring_surface(rows, sides=20):
    """Projected (x, y, depth, half width, half depth) sections."""
    verts = [(x + rx * math.cos(a), y, d + rd * math.sin(a)) for x, y, d, rx, rd in rows
             for a in (i * math.tau / sides for i in range(sides))]
    faces = [(row + i + sides, row + (i + 1) % sides + sides, row + (i + 1) % sides, row + i)
             for row in range(0, len(verts) - sides, sides) for i in range(sides)]
    return verts, faces + [tuple(range(sides)), tuple(reversed(range(len(verts) - sides, len(verts))))]


def ribbon(rows):
    """Open cloth panel, widening and folding toward the free edge."""
    widths = (0., .17, .36, .56, .77, 1.)
    n = len(widths)
    verts = [(left + (right - left) * t, y + tilt * t, depth + fold * math.sin(t * math.tau * 2))
             for y, left, right, depth, tilt, fold in rows for t in widths]
    faces = [(row + i + n, row + i + 1 + n, row + i + 1, row + i)
             for row in range(0, len(verts) - n, n) for i in range(n - 1)]
    return verts, faces


def shell(obj, thickness=2):
    solid = obj.modifiers.new("Editable fabric thickness", "SOLIDIFY")
    solid.thickness = thickness / SCALE


def blend_vertical_weights(obj, driver, low_driver, start, end):
    """Share the existing seam while increasing the second driver's weight downward."""
    upper = obj.vertex_groups[driver]
    lower = obj.vertex_groups.new(name=low_driver)
    for vertex in obj.data.vertices:
        y = HEIGHT - vertex.co.z * SCALE
        t = min(1., max(0., (y - start) / (end - start)))
        weight = t * t * (3 - 2 * t)
        upper.add([vertex.index], 1 - weight, "REPLACE")
        lower.add([vertex.index], weight, "REPLACE")


def tube(points, sides=12):
    """Radius sections in planes normal to the shoe or tail path."""
    verts = []
    for i, (x, y, depth, radius) in enumerate(points):
        back = Vector(points[max(0, i - 1)][:3])
        front = Vector(points[min(len(points) - 1, i + 1)][:3])
        tangent = (front - back).normalized()
        normal = tangent.cross(Vector((0, 0, 1))).normalized()
        binormal = tangent.cross(normal).normalized()
        center = Vector((x, y, depth))
        verts.extend(tuple(center + radius * (normal * math.cos(a) + binormal * math.sin(a)))
                     for a in (k * math.tau / sides for k in range(sides)))
    faces = [(row + i, row + (i + 1) % sides, row + (i + 1) % sides + sides, row + i + sides)
             for row in range(0, len(verts) - sides, sides) for i in range(sides)]
    return verts, faces + [tuple(reversed(range(sides))), tuple(range(len(verts) - sides, len(verts)))]


def wing(side):
    root, outside, middle, low = ((366, 411, 85), (52, 740, 86), (135, 619, 120), (267, 606, 125)) if side == "near" else (
        (480, 411, 83), (833, 742, 85), (748, 615, 122), (611, 579, 120))
    sign = -1 if side == "near" else 1
    x, y, depth = root
    verts = [root, (x + sign * 88, y + 26, depth + 25), (x + sign * 223, y + 118, depth + 33),
             outside, (middle[0], middle[1] + 42, middle[2]), middle, low,
             (x + sign * 45, y + 142, depth + 26), (x + sign * 143, y + 108, depth + 6)]
    return verts, [(i, (i + 1) % 8, 8) for i in range(8)]


def shoe_proxies(add, side, bone, sections, heel_root):
    contacts = [SOLE[side + name] for name in ("Heel", "Ball", "Toe")]
    design = "rigid shell and heel inferred around the anatomical foot and painted sole landmarks"
    add(f"Shoe · {side} shell", ring_surface(sections), .29, bone, "rigid shoe shell", contacts[1], design)
    add(f"Shoe · {side} heel", tube([(*heel_root, 7), (*contacts[0], 4)]), .25,
        bone, "rigid heel contact proxy", contacts[0], design)
    for name, point in zip(("heel", "ball", "toe"), contacts):
        x, y, depth = point
        marker = add(f"Shoe · {side} {name} landmark", ring_surface([(x, y - 3, depth, 1, 1),
            (x, y, depth, 4, 4), (x, y + 3, depth, 1, 1)], 10), .78,
            bone, "rigid sole landmark", point, "painted contact projection; depth inferred")
        marker.hide_render = True


def make_proxies(rig):
    proxies = ProxyScene(rig)
    add = proxies.part
    design = "visible design traced as coarse screen-space sections; depth and hidden contours inferred"
    hidden = "visible outline observed; attachment center and back volume inferred"
    bodice = add("Bodice · shared torso shell", ring_surface([(425, 270, 9, 36, 46), (425, 294, 3, 64, 67),
        (428, 324, -21, 91, 91), (428, 352, -20, 95, 97), (427, 380, -17, 93, 83),
        (422, 414, -16, 85, 74), (420, 445, -17, 85, 72), (422, 479, -17, 89, 73),
        (417, 524, -3, 98, 90), (415, 565, -10, 102, 101)]), .43,
        "spine_03", "fitted region / shared waist seam", (428, 356, -8), design)
    blend_vertical_weights(bodice, "spine_03", "pelvis", 414, 530)
    add("Collar · shared neckline", ring_surface([(425, 255, 6, 30, 44), (425, 278, 5, 42, 54)]),
        .54, "spine_03", "shared boundary", (425, 285, 7), design)

    for side, bone, anchor, rows in (
        ("near", "upperarm_r", (325, 382, -84), [(382, 308, 345, -92, 9, 7), (482, 283, 347, -112, 20, 18),
         (598, 238, 330, -92, 12, 25), (740, 177, 284, -50, 53, 32), (810, 152, 240, -35, -22, 21)]),
        ("far", "upperarm_l", (542, 357, -19), [(357, 521, 558, -26, 18, 5), (441, 533, 600, -71, 21, 14),
         (563, 546, 649, -102, 27, 20), (711, 573, 681, -91, 36, 24), (815, 603, 693, -64, -23, 22)]),
    ):
        def fall(point, root_y=anchor[1], direction=-1 if side == "near" else 1):
            x, y, depth = point
            t = ((y - root_y) / 475) ** 2
            return x + direction * t * 18, y - t * 4, depth + t * 12

        shell(add(f"Sleeve · {side}", ribbon(rows), .48, bone, "hanging-root", anchor, design, fall))

    for side, bone, anchor in (("near", "hand_r", (295, 358, -206)), ("far", "hand_l", (649, 573, -89))):
        x, y, depth = anchor
        add(f"Cuff · {side}", ring_surface([(x - 3, y - 7, depth, 14, 10), (x + 2, y + 7, depth, 14, 10)]),
            .21, bone, "rigid wrist", anchor, design)

    rear = add("Skirt · rear train", ribbon([(535, 343, 491, 76, 18, 15), (758, 271, 579, 95, 20, 28),
        (969, 178, 679, 108, 4, 37), (1176, 116, 761, 116, 28, 50), (1328, 72, 865, 101, 11, 47)]),
        .20, "pelvis", "fitted waist / fixed stage hem", (414, 549, 67), design)
    blend_vertical_weights(rear, "pelvis", "Root", 860, 1328)
    shell(rear)
    shell(add("Skirt · inner panel", ribbon([(548, 356, 465, 5, 11, 17), (749, 295, 509, 21, 5, 22),
        (1004, 229, 575, 29, 8, 29), (1236, 173, 683, 39, 17, 33), (1337, 129, 756, 57, 0, 43)]),
        .27, "pelvis", "fitted waist / inner panel", (414, 550, 2), design))
    shell(add("Skirt · near opening", ribbon([(552, 324, 396, -119, 6, 7), (666, 294, 370, -116, 4, 14),
        (812, 242, 350, -87, 2, 25), (964, 197, 347, -62, 9, 29), (1134, 122, 333, -52, 30, 44),
        (1289, 88, 334, -51, 36, 36), (1341, 111, 348, -43, -7, 41)]),
        .55, "pelvis", "pose-driven slit", (372, 550, -46), design,
        lambda p: (p[0] - 13 * math.exp(-((p[1] - 860) / 145) ** 2), p[1],
                   p[2] - 20 * math.exp(-((p[1] - 860) / 145) ** 2))))
    shell(add("Skirt · far front", ribbon([(549, 396, 504, -116, 9, 12), (670, 407, 525, -102, 16, 16),
        (832, 442, 550, -83, 33, 23), (989, 493, 647, -89, 32, 39), (1157, 518, 732, -101, 49, 35),
        (1301, 553, 858, -98, 21, 40), (1343, 618, 880, -91, -13, 43)]),
        .50, "pelvis", "fitted waist / front panel", (455, 551, -55), design))

    shoe_proxies(add, "near", "foot_r", [(396, 1234, -70, 32, 37), (402, 1262, -86, 39, 38),
        (407, 1287, -101, 37, 62), (409, 1316, -94, 25, 58), (411, 1340, -67, 11, 17),
        (411, 1347, -63, 2, 3)], (391, 1271, 1))
    shoe_proxies(add, "far", "foot_l", [(479, 1235, 9, 28, 46), (473, 1260, -9, 34, 67),
        (462, 1280, -44, 33, 80), (451, 1300, -79, 19, 49), (443, 1310, -78, 4, 10)], (495, 1238, 37))

    tail = [(440, 563, 139, 11), (620, 617, 162, 28), (749, 714, 165, 47), (781, 847, 137, 58),
        (772, 1004, 125, 63), (685, 1129, 117, 56), (530, 1213, 98, 39),
        (328, 1258, 96, 22), (168, 1262, 84, 15), (89, 1238, 75, 9), (72, 1192, 69, 3)]
    tail_obj = add("Tail · volume", tube(tail), .27, "pelvis", "inferred root / limited curl", tail[0][:3], hidden,
        lambda p: (p[0] + 10 * math.exp(-((p[0] - 105) / 160) ** 2),
                   p[1] - 24 * math.exp(-((p[0] - 105) / 170) ** 2), p[2]))
    tail_obj.modifiers.new("Smooth volume silhouette", "SUBSURF").render_levels = 2
    for side, anchor in (("near", (366, 411, 85)), ("far", (480, 411, 83))):
        shell(add(f"Wing · {side}", wing(side), .32, "spine_03", "inferred root / membrane", anchor, hidden,
            lambda p, root=anchor: (p[0], p[1] - abs(p[0] - root[0]) * .035, p[2])), 3)
    return proxies


def sample(seconds, axis):
    """Sample the review clip's monotone Hermite target at arbitrary times."""
    def velocity(index):
        if index in (0, len(CLIP) - 1):
            return 0.
        a, b, c = CLIP[index - 1:index + 2]
        before, after = b[1] - a[1], c[1] - b[1]
        arriving, leaving = (b[axis] - a[axis]) / before, (c[axis] - b[axis]) / after
        if arriving * leaving <= 0:
            return 0.
        w1, w2 = 2 * after + before, after + 2 * before
        return (w1 + w2) / (w1 / arriving + w2 / leaving)

    for index, (a, b) in enumerate(zip(CLIP, CLIP[1:])):
        if seconds < b[1]:
            duration = b[1] - a[1]
            t = max(0., (seconds - a[1]) / duration)
            eased = t * t * (3 - 2 * t)
            return a[axis] + (b[axis] - a[axis]) * eased + t * (1 - t) * duration * (
                (1 - t) * velocity(index) - t * velocity(index + 1))
    return CLIP[-1][axis]


def action_locals(rig, names, variant):
    alter_pose(rig, names, variant)
    return {name: rig.pose.bones[name].matrix_basis.decompose() for name in ARM}


def main():
    output_arg, *flags = sys.argv[sys.argv.index("--") + 1:]
    if flags not in ([], ["--with-passes"], ["--scene-only"]):
        raise ValueError("Use output-dir [--with-passes|--scene-only]")
    output = Path(output_arg).resolve()
    if sha(ORIGINAL) != ORIGINAL_SHA or Path(bpy.data.filepath).resolve() != ANATOMY:
        raise ValueError("This builder requires the canonical Astra anatomy scene and original artwork")
    output.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    rig = bpy.data.objects["White Dragon · Anatomy Rig"]
    rig.animation_data_clear()
    names = [bone.name for bone in rig.data.bones]
    neutral = action_locals(rig, names, "neutral")
    target = action_locals(rig, names, "low-forearm")
    alter_pose(rig, names, "neutral")
    proxies = make_proxies(rig)
    scene.frame_start, scene.frame_end = 1, round(CLIP[-1][1] * FPS) + 1
    scene.render.fps = FPS
    scene.timeline_markers.clear()
    camera = bpy.data.objects["A · Original projection · 903×1379"]
    scene.camera = camera
    body = bpy.data.objects["Matte study suit · continuous body"]
    body.pass_index = 1
    material = body.data.materials[0].node_tree
    color_input = material.nodes.get("Principled BSDF").inputs["Base Color"]
    monochrome = material.nodes.new("ShaderNodeRGBToBW")
    material.links.new(color_input.links[0].from_socket, monochrome.inputs[0])
    material.links.new(monochrome.outputs[0], color_input)
    for light in bpy.data.lights:
        light.color = (1, 1, 1)
    for layer in scene.view_layers:
        layer.use_pass_object_index = layer.use_pass_normal = layer.use_pass_z = True

    # Evaluate anatomy and proximal sleeve mounts before inserting each frame.
    # One frame evaluates one pose even with all of the reference shells enabled.
    for frame in range(scene.frame_start, scene.frame_end + 1):
        scene.frame_set(frame)
        seconds = (frame - 1) / FPS
        leg, arm = sample(seconds, 2), sample(seconds, 3)
        alter_pose(rig, names, "front-knee", leg)
        for name in ARM:
            bone = rig.pose.bones[name]
            a, b = neutral[name], target[name]
            bone.location = a[0].lerp(b[0], arm)
            bone.rotation_quaternion = a[1].slerp(b[1], arm)
            bone.scale = a[2].lerp(b[2], arm)
        bpy.context.view_layer.update()
        insert_pose_keyframe(rig, frame)
        settling = min(1., (3.8 - seconds) / .35)
        proxies.set_frame(frame, leg, arm, sample(seconds - .15, 3) * settling,
                          sample(seconds - .23, 2) * settling)

    records = []
    for key, seconds, leg, arm in CLIP:
        frame = round(seconds * FPS) + 1
        scene.timeline_markers.new(key, frame=frame)
        scene.frame_set(frame)
        bpy.context.view_layer.update()
        state = stance_sample(rig, leg)
        landmarks = {name: [round(value, 5) for value in projected(rig.pose.bones[name].head)]
                     for name in (*ARM, "hand_l", "neck_01", "head")}
        sleeves = {obj.name: [round(value, 5) for value in projected(anchor + obj.location)]
                   for obj, _, anchor in proxies.follow}
        records.append({"id": key, "seconds": seconds, "frame": frame, "leg": leg, "arm": arm,
                        "support": state, "activeArm": landmarks, "sleeveRoots": sleeves,
                        "gray": f"{key}-gray.png"})
    verify_contacts(records)
    scene.frame_set(1)
    scene.render.filepath = "//K0-gray.png"
    bpy.context.preferences.filepaths.save_version = 0
    scene.cycles.samples = 8
    bpy.ops.wm.save_as_mainfile(filepath=str(output / "white-dragon-coordinated-reference.blend"), compress=True)
    metadata = {"clipId": "coordinated-greeting", "renderer": f"Blender {bpy.app.version_string} Cycles CPU",
                "source": {"anatomySha256": sha(ANATOMY), "originalSha256": ORIGINAL_SHA},
                "camera": {"name": camera.name, "crop": CROP, "resolution": [WIDTH, HEIGHT],
                           "pixelsPerMetre": SCALE, "depth": "inferred, positive away from source camera"},
                "objects": [{"name": body.name, "objectIndex": 1, "binding": "existing continuous anatomy"},
                            *[dict(part, renderVisible=not proxies.collection.objects[part["name"]].hide_render)
                              for part in proxies.parts]], "keys": records,
                "viewLayerPasses": ["Depth.Z", "Normal.XYZ", "IndexOB.X"],
                "diagnosticExr": "K3-diagnostic.exr" if flags == ["--with-passes"] else None}
    (output / "coordinated-reference.json").write_text(json.dumps(metadata, indent=2) + "\n")
    if flags == ["--scene-only"]:
        return
    for record in records:
        scene.frame_set(record["frame"])
        scene.render.filepath = str(output / record["gray"])
        if record["id"] == "K3" and flags == ["--with-passes"]:
            bpy.ops.render.render()
            rendered = bpy.data.images["Render Result"]
            rendered.save_render(scene.render.filepath, scene=scene)
            settings = scene.render.image_settings
            settings.file_format, settings.color_depth = "OPEN_EXR_MULTILAYER", "32"
            rendered.save_render(str(output / "K3-diagnostic.exr"), scene=scene)
            settings.file_format, settings.color_depth = "PNG", "8"
        else:
            bpy.ops.render.render(write_still=True)


def verify_contacts(records):
    for side in ("near", "far"):
        base = records[0]["support"][side]
        contacts = ("heel", "ball", "toe")
        for record in records:
            current = record["support"][side]
            for a, b in combinations(contacts, 2):
                if abs(math.dist(base[a], base[b]) - math.dist(current[a], current[b])) > .01:
                    raise ValueError(f"Non-rigid {side} shoe at {record['id']}")
            if side == "far" or record["leg"] <= LIFT_OFF:
                if max(math.dist(base[point], current[point]) for point in contacts) > .01:
                    raise ValueError(f"Planted {side} shoe moved at {record['id']}")


if __name__ == "__main__":
    main()
