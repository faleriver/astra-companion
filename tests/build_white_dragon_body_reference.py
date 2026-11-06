"""MakeHuman/MPFB anatomy aligned to the cropped White Dragon concept.

Run with Blender 4.5.3 --background --python-exit-code 1 --python this-file -- asset-dir output-dir.
The runtime desktop assets are separate. This outputs an editable armature and transparent
diagnostics using Cycles on the CPU. The checked upstream files are CC0.
"""
import gzip
import hashlib
import json
import math
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector


ROOT = Path(__file__).resolve().parents[1]
COMMIT = "6ff1eb358f6c1959ced77e79e6dd2406d9a71f49"
RAW = f"https://raw.githubusercontent.com/makehumancommunity/mpfb2/{COMMIT}"
SOURCES = {
    "LICENSE.ASSETS.md": ("LICENSE.ASSETS.md", "f6089cba01cb570a24712b41ab8a586ccd3cc5ef53dc266ca50b95c288956d2c"),
    "base.obj": ("src/mpfb/data/3dobjs/base.obj", "8e761e6624b8f54536409135d1636da63b32486a90d4897f84e121d144f6fb4c"),
    "rig.game_engine.json": ("src/mpfb/data/rigs/standard/rig.game_engine.json", "b324ddb4b707721c19630bfadb87c3e3b38eed3b6e4590bb3cead43ea918f799"),
    "weights.game_engine.json": ("src/mpfb/data/rigs/standard/weights.game_engine.json", "9f4a773e74ce5ba08415b4f30070338e9f75bae5971b5075b10cd6b9caa58473"),
    "african-female-young.target.gz": ("src/mpfb/data/targets/macrodetails/african-female-young.target.gz", "1147ae55ecb0f66bade3f45176b3af187e265878322db172ad1090e9f3108e84"),
    "asian-female-young.target.gz": ("src/mpfb/data/targets/macrodetails/asian-female-young.target.gz", "ee17da733288434e5b6fa120497f1fa6e72bf7faad5d694b0431d7275139170d"),
    "caucasian-female-young.target.gz": ("src/mpfb/data/targets/macrodetails/caucasian-female-young.target.gz", "e9d6212373ac5f1e2c596fa145e363385f4d169c3c6c88ede3bab93b681af041"),
}
ORIGINAL_SHA = "3fe241d03899653c8071b9178d3ddd268163548b772fd5865bce8e5afe436c28"
CROP = (0, 21, 903, 1379)
SCALE = 660
HEIGHT = 1379
WIDTH = 903

# x and y are projected crop pixels. Depth grows away from the camera. The
# angle can only be inferred from a single painting, so keep every depth editable.
TORSO = {
    "ground": (414, 1354, 0),
    "pelvis": (414, 555, 0),
    "spine-4": (417, 497, 12),
    "spine-3": (420, 452, 17),
    "spine-2": (425, 403, 20),
    "spine-1": (429, 324, 16),
    "neck": (424, 272, 6),
    "head": (421, 210, -12),
    "head-2": (418, 110, -4),
    "l-clavicle": (451, 295, -13),
    "r-clavicle": (411, 288, 4),
}
SIDES = {
    # MPFB's anatomical left is image-right.
    "l": {
        # The original image gives only x/y here. Place this hidden knee on
        # the same forward side as its toe while retaining the shoe depth.
        "hip": (450, 562, 8.0196), "knee": (466, 884), "ankle": (476, 1218),
        "ankle_depth_sign": 1, "knee_depth_sign": -1,
        "shoulder": (510, 300, -32), "elbow": (582, 495), "wrist": (649, 573),
        "elbow_depth_sign": 1, "wrist_depth_sign": -1, "knuckle": (665, 586, -85),
        "ball": (454, 1284, -6), "toe": (441, 1291, -43),
    },
    "r": {
        "hip": (378, 559, -36), "knee": (374, 853), "ankle": (396, 1168),
        "ankle_depth_sign": 1, "knee_depth_sign": -1,
        "shoulder": (365, 291, 29), "elbow": (307, 445), "wrist": (295, 358),
        "elbow_depth_sign": -1, "wrist_depth_sign": -1, "knuckle": (308, 342, -220),
        "ball": (408, 1328, -40), "toe": (411, 1344, -63),
    },
}
LENGTH = {"upper_arm": 214, "forearm": 147, "femur": 328, "tibia": 342}
ARM_LOW = ((511, 298), (591.771663710136, 489.5331259638831), (675.1291867575409, 549.7371403765562))
# Shoe contacts are from the illustrated sole. Only their depth is inferred.
SOLE = {
    "nearHeel": (391, 1320, 6), "nearBall": (408, 1332, -40), "nearToe": (411, 1347, -63),
    "farHeel": (508, 1256, 53), "farBall": (454, 1287, -6), "farToe": (441, 1293, -43),
}


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_mesh(path, morphs):
    vertices = []
    faces = []
    groups = {}
    group = ""
    with path.open() as stream:
        for line in stream:
            if line.startswith("v "):
                vertices.append([float(word) for word in line.split()[1:4]])
            elif line.startswith("g "):
                group = line.split()[1]
            elif line.startswith("f "):
                face = tuple(int(word.split("/")[0]) - 1 for word in line.split()[1:])
                if group == "body":
                    faces.append(face)
                if group.startswith("joint-"):
                    groups.setdefault(group, set()).update(face)
    vertices = np.asarray(vertices)
    for path in morphs:
        with gzip.open(path, "rt") as stream:
            for line in stream:
                if line.strip() and not line.lstrip().startswith("#"):
                    index, dx, dy, dz = line.split()
                    vertices[int(index)] += np.array([float(dx), float(dy), float(dz)]) / len(morphs)
    # MPFB Wavefront values are decimeters, with +Y up and +Z forward.
    vertices = vertices[:, [0, 2, 1]] * np.array([.1, -.1, .1])
    return vertices, faces, {name: vertices[sorted(indices)].mean(axis=0) for name, indices in groups.items()}


def upstream_end(specification, joints, origin):
    if specification.get("cube_name") in joints:
        return Vector(joints[specification["cube_name"]] - origin)
    return Vector(specification["default_position"])


def world(point):
    x, y, depth = point
    return Vector(((x - WIDTH / 2) / SCALE, depth / SCALE, (HEIGHT - y) / SCALE))


def projected(point):
    return [point.x * SCALE + WIDTH / 2, HEIGHT - point.z * SCALE, point.y * SCALE]


def from_bone(start, end_xy, length, depth_sign):
    dx = end_xy[0] - start[0]
    dy = end_xy[1] - start[1]
    delta = length * length - dx * dx - dy * dy
    if delta < 0:
        raise ValueError(f"Projection exceeds the available bone length: {start} to {end_xy}")
    return (*end_xy, start[2] + depth_sign * math.sqrt(delta))


def calibrate():
    anchors = {"joint-" + name: world(point) for name, point in TORSO.items()}
    for side, plan in SIDES.items():
        start = plan["hip"]
        knee = from_bone(start, plan["knee"], LENGTH["femur"], plan["knee_depth_sign"])
        ankle = from_bone(knee, plan["ankle"], LENGTH["tibia"], plan["ankle_depth_sign"])
        shoulder = plan["shoulder"]
        elbow = from_bone(shoulder, plan["elbow"], LENGTH["upper_arm"], plan["elbow_depth_sign"])
        wrist = from_bone(elbow, plan["wrist"], LENGTH["forearm"], plan["wrist_depth_sign"])
        anchors.update({
            f"joint-{side}-{name}": world(point) for name, point in {
                "upper-leg": start, "knee": knee, "ankle": ankle,
                "foot-1": plan["ball"], "toe-2-4": plan["toe"],
                "shoulder": shoulder, "elbow": elbow, "hand": wrist, "hand-3": plan["knuckle"],
            }.items()
        })
    return anchors


def matrix_frame(head, tail, guide):
    forward = (tail - head).normalized()
    lateral = forward.cross(guide)
    if lateral.length < 1e-6:
        lateral = forward.cross(Vector((1, 0, 0)))
    lateral.normalize()
    up = lateral.cross(forward).normalized()
    result = Matrix((lateral, forward, up)).transposed().to_4x4()
    result.translation = head
    return result


def ordered(rig):
    names = []
    while len(names) < len(rig):
        ready = [name for name, bone in rig.items()
                 if name not in names and (not bone["parent"] or bone["parent"] in names)]
        if not ready:
            raise ValueError("Upstream armature hierarchy is cyclic")
        names.extend(ready)
    return names


def alignment_matrices(rig, joints, anchors):
    origin = joints["joint-pelvis"] - np.array(rig["pelvis"]["head"]["default_position"])
    names = ordered(rig)
    matrices = {}
    for name in names:
        plan = rig[name]
        head = upstream_end(plan["head"], joints, origin)
        tail = upstream_end(plan["tail"], joints, origin)
        head_id, tail_id = plan["head"].get("cube_name"), plan["tail"].get("cube_name")
        direction = tail - head
        parent = matrices.get(plan["parent"])
        if name == "Root":
            source = matrix_frame(head, tail, Vector((0, -1, 0)))
            fitted = matrix_frame(anchors["joint-ground"], anchors["joint-pelvis"], Vector((0, -1, 0)))
            matrix = fitted @ Matrix.Diagonal((1.02, 1.02, 1.02, 1)) @ source.inverted()
            matrices[name] = (matrix, fitted, anchors["joint-pelvis"])
            continue
        if head_id not in anchors:
            if parent is None:
                raise ValueError(f"Uncalibrated primary bone {name}")
            matrix = parent[0]
            fitted = matrix_frame(matrix @ head, matrix @ tail, parent[1].to_3x3().col[2])
            matrices[name] = (matrix, fitted, matrix @ tail)
            continue
        fitted_head = anchors[head_id]
        fitted_tail = anchors[tail_id]
        # Forward (-Y) provides stable roll on the legs. On the hands, inherit
        # forearm roll before conforming finger offsets, to keep fingers coherent.
        guide = Vector((0, -1, 0))
        source = matrix_frame(head, tail, guide)
        target_axis = (fitted_tail - fitted_head).normalized()
        rotation = direction.normalized().rotation_difference(target_axis)
        target_guide = rotation @ source.to_3x3().col[2]
        if name.startswith(("thigh_", "calf_")):
            target_guide = guide
        if name.startswith("clavicle"):
            target_guide = Vector((0, 0, 1))
            source = matrix_frame(head, tail, target_guide)
        fitted = matrix_frame(fitted_head, fitted_tail, target_guide)
        axial = (fitted_tail - fitted_head).length / direction.length
        girth = 1.08
        if name in ("pelvis", "spine_01", "spine_02", "spine_03"):
            girth = .96
        if name.startswith(("thigh_", "calf_")):
            girth = 1.12
        if name in ("head", "neck_01"):
            girth = 1.05
        matrices[name] = (
            fitted @ Matrix.Diagonal((girth, axial, girth, 1)) @ source.inverted(), fitted, fitted_tail,
        )
    return names, matrices, origin


def new_material():
    mat = bpy.data.materials.new("Graphite study suit and exposed silhouette")
    mat.diffuse_color = (.33, .40, .47, 1)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    shader = nodes.get("Principled BSDF")

    def tint_mask(name, width):
        attr = nodes.new("ShaderNodeAttribute")
        attr.attribute_name = name
        mask = nodes.new("ShaderNodeMapRange")
        mask.interpolation_type = "SMOOTHSTEP"
        mask.inputs["From Min"].default_value = -width
        mask.inputs["From Max"].default_value = width
        links.new(attr.outputs["Fac"], mask.inputs["Value"])
        return mask.outputs["Result"]

    suit = nodes.new("ShaderNodeMixRGB")
    suit.inputs[1].default_value = (.41, .47, .53, 1)
    suit.inputs[2].default_value = (.11, .15, .20, 1)
    links.new(tint_mask("Study suit signed distance", .003), suit.inputs[0])
    shoes = nodes.new("ShaderNodeMixRGB")
    shoes.inputs[2].default_value = (.17, .23, .30, 1)
    links.new(tint_mask("Study shoe signed distance", .005), shoes.inputs[0])
    links.new(suit.outputs[0], shoes.inputs[1])
    links.new(shoes.outputs[0], shader.inputs["Base Color"])
    shader.inputs["Roughness"].default_value = .78
    return mat


def create_armature(rig, names, matrices):
    data = bpy.data.armatures.new("MPFB · registered anatomy")
    armature = bpy.data.objects.new("White Dragon · Anatomy Rig", data)
    bpy.context.collection.objects.link(armature)
    bpy.context.view_layer.objects.active = armature
    armature.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    for name in names:
        _, frame, tail = matrices[name]
        bone = data.edit_bones.new(name)
        bone.head = frame.translation
        bone.tail = tail
        bone.align_roll(frame.to_3x3().col[2])
        parent = rig[name]["parent"]
        if parent:
            bone.parent = data.edit_bones[parent]
            if (bone.parent.tail - bone.head).length < 1e-5 and name != "pelvis":
                bone.use_connect = True
    bpy.ops.object.mode_set(mode="OBJECT")
    armature.show_in_front = True
    armature.display_type = "WIRE"
    for name in names:
        armature.pose.bones[name].rotation_mode = "QUATERNION"
    armature["purpose"] = "Editable professional human reference, canonical image space x-right y-down"
    armature["source"] = RAW
    return armature


def retain_painted_leg_taper(result, normalized_weights):
    # Preserve the slimmer illustrated cross-sections at the same physical
    # anatomy checkpoints. This changes camera-facing girth, not the leg axes
    # or the depth used for active rotation.
    sample_y = np.array((559, 606, 740, 853, 931, 1005, 1169, 1225))
    factors = np.array((1, .99, .82, .80, .85, .79, 1.08, 1))
    y = HEIGHT - result[:, 2] * SCALE
    x = result[:, 0] * SCALE + WIDTH / 2
    delta = np.zeros(len(result))
    for side, plan in SIDES.items():
        hip_x, hip_y, _ = plan["hip"]
        knee_x, knee_y = plan["knee"]
        ankle_x, ankle_y = plan["ankle"]
        mapped_y = np.interp(y, (hip_y, knee_y, ankle_y, ankle_y + 56), (559, 853, 1168, 1224))
        anchor = np.interp(y, (hip_y, knee_y, ankle_y, ankle_y + 56),
                           (hip_x, knee_x, ankle_x, ankle_x))
        band = np.clip(np.searchsorted(sample_y, mapped_y) - 1, 0, len(sample_y) - 2)
        t = (mapped_y - sample_y[band]) / (sample_y[band + 1] - sample_y[band])
        taper = factors[band] + (factors[band + 1] - factors[band]) * t * t * (3 - 2 * t)
        influence = np.zeros(len(result))
        for bone in (f"thigh_{side}", f"calf_{side}", f"foot_{side}"):
            indices, weights = normalized_weights[bone]
            influence[indices] += weights
        taper[(y <= hip_y) | (y >= ankle_y + 56)] = 1
        delta += (x - anchor) * (taper - 1) * influence
    result[:, 0] += delta / SCALE


def build_skin(vertices, faces, raw_weights, matrices, origin, armature):
    kept = np.array(sorted({index for face in faces for index in face}))
    remap = {old: new for new, old in enumerate(kept)}
    original = vertices[kept] - origin
    homogeneous = np.column_stack([original, np.ones(len(kept))])
    total = np.zeros(len(kept))
    result = np.zeros_like(original)
    known_weights = {}
    for name, pairs in raw_weights.items():
        filtered = [(remap[index], weight) for index, weight in pairs if index in remap and weight > 0]
        if not filtered:
            continue
        indices = np.array([index for index, _ in filtered])
        weights = np.array([weight for _, weight in filtered])
        transformed = (homogeneous[indices] @ np.asarray(matrices[name][0]).T)[:, :3]
        result[indices] += transformed * weights[:, None]
        total[indices] += weights
        known_weights[name] = (indices, weights)
    if min(total) <= 1e-5:
        raise ValueError(f"Body has vertices without official skin weights: {int((total <= 1e-5).sum())}")
    result /= total[:, None]
    normalized_weights = {name: (indices, weights / total[indices])
                          for name, (indices, weights) in known_weights.items()}
    retain_painted_leg_taper(result, normalized_weights)
    new_faces = [tuple(remap[index] for index in face) for face in faces]
    mesh = bpy.data.meshes.new("MakeHuman · original topology")
    mesh.from_pydata(result, [], new_faces)
    mesh.update()
    body = bpy.data.objects.new("Matte study suit · continuous body", mesh)
    bpy.context.collection.objects.link(body)
    body.parent = armature
    for name, (indices, weights) in normalized_weights.items():
        group = body.vertex_groups.new(name=name)
        for index, weight in zip(indices, weights):
            group.add([int(index)], float(weight), "REPLACE")
    arm = body.modifiers.new("MakeHuman normalized weights · volume preserved", "ARMATURE")
    arm.object = armature
    arm.use_deform_preserve_volume = True
    mesh.materials.append(new_material())
    # A continuous surface tint keeps the diagnostic free of artificial cuts
    # from material face groups. It travels with the original body vertices.
    x = abs(original[:, 0])
    z = original[:, 2]
    torso = np.minimum(.220 - x + (.44 - z) * .15, .57 - z)
    masks = {"Study suit signed distance": np.minimum(torso, z + .205),
             "Study shoe signed distance": .27 - result[:, 2]}
    for name, values in masks.items():
        layer = mesh.attributes.new(name=name, type="FLOAT", domain="POINT")
        layer.data.foreach_set("value", values)
    for polygon in mesh.polygons:
        polygon.use_smooth = True
    soften = body.modifiers.new("Blend corrective smooth at fitted joints", "CORRECTIVE_SMOOTH")
    soften.factor = .38
    soften.iterations = 4
    subdivide = body.modifiers.new("Study silhouette subdivision", "SUBSURF")
    subdivide.levels = subdivide.render_levels = 1
    return body


def smoothstep(amount):
    t = max(0, min(1, amount))
    return t * t * (3 - 2 * t)


def solve_knee(hip, ankle, pole, femur, tibia):
    axis = ankle - hip
    span = axis.length
    if not abs(femur - tibia) < span < femur + tibia:
        raise ValueError("Ankle target lies outside the leg's physical reach")
    axis.normalize()
    along = (femur ** 2 - tibia ** 2 + span ** 2) / (2 * span)
    offset = pole - hip
    outward = (offset - axis * offset.dot(axis)).normalized()
    return hip + axis * along + outward * math.sqrt(femur ** 2 - along ** 2)


def stance_matrices(rest, amount):
    """Shift the pelvis over the planted shoe, then lift the other leg in depth."""
    transfer = smoothstep(amount / .78)
    lift = smoothstep((amount - .16) / .84)
    pivot = rest["pelvis"].translation
    pelvis_turn = Matrix.Rotation(math.radians(.8) * transfer, 4, "Y")
    pelvis_shift = Vector((29, 10, -3)) * (transfer / SCALE)
    pelvis_motion = Matrix.Translation(pivot + pelvis_shift) @ pelvis_turn @ Matrix.Translation(-pivot)
    animated = {"pelvis": pelvis_motion @ rest["pelvis"]}
    for side in "rl":
        thigh, calf, foot = (f"{name}_{side}" for name in ("thigh", "calf", "foot"))
        old_hip, old_knee, old_ankle = (rest[name].translation for name in (thigh, calf, foot))
        femur, tibia = old_knee - old_hip, old_ankle - old_knee
        hip = pelvis_motion @ old_hip
        ankle = old_ankle.copy()
        knee_pole = pelvis_motion @ old_knee
        if side == "r" and lift > 0:
            # X rotation bends into camera depth. Y angles keep the knee and
            # instep comfortably inside the original front silhouette.
            thigh_turn = Matrix.Rotation(math.radians(5) * lift, 3, "Y") @ Matrix.Rotation(math.radians(-6) * lift, 3, "X")
            shin_turn = Matrix.Rotation(math.radians(3) * lift, 3, "Y") @ Matrix.Rotation(math.radians(8) * lift, 3, "X")
            knee_pole = hip + thigh_turn @ femur
            ankle = old_ankle.lerp(knee_pole + shin_turn @ tibia, lift)
            ankle.z += 8 / SCALE * math.sin(math.pi * lift)
        knee = solve_knee(hip, ankle, knee_pole, femur.length, tibia.length)
        animated[thigh], animated[calf] = (hip, knee), (knee, ankle)
        foot_basis = rest[foot].copy()
        if side == "r" and lift > 0:
            swing = tibia.normalized().rotation_difference((ankle - knee).normalized())
            shoe_turn = swing.slerp(Matrix.Identity(3).to_quaternion(), 1 - smoothstep(lift / .28))
            foot_basis = shoe_turn.to_matrix().to_4x4() @ foot_basis
            foot_basis.translation = ankle
        animated[foot] = foot_basis
    return animated


def alter_pose(armature, names, variant, stance_amount=1):
    bpy.context.view_layer.update()
    rest = {name: armature.data.bones[name].matrix_local.copy() for name in names}
    animated = {}
    if variant == "low-forearm":
        shoulder = (*ARM_LOW[0], SIDES["l"]["shoulder"][2])
        elbow = from_bone(shoulder, ARM_LOW[1], LENGTH["upper_arm"], SIDES["l"]["elbow_depth_sign"])
        wrist = from_bone(elbow, ARM_LOW[2], LENGTH["forearm"], SIDES["l"]["wrist_depth_sign"])
        clavicle = rest["clavicle_l"].copy()
        clavicle.translation += world(shoulder) - rest["upperarm_l"].translation
        animated["clavicle_l"] = clavicle
        animated.update(upperarm_l=(world(shoulder), world(elbow)), lowerarm_l=(world(elbow), world(wrist)))
    if variant == "front-knee" and stance_amount > 0:
        animated = stance_matrices(rest, stance_amount)
    desired = {}
    for name in names:
        bone = armature.pose.bones[name]
        parent = bone.parent
        original = rest[name]
        if name in animated:
            target = animated[name]
            if isinstance(target, Matrix):
                matrix = target
            else:
                head, tail = target
                direction = original.to_3x3().col[1].normalized()
                roll = direction.rotation_difference((tail - head).normalized()) @ original.to_3x3().col[2]
                matrix = matrix_frame(head, tail, roll)
        elif parent:
            matrix = desired[parent.name] @ rest[parent.name].inverted() @ original
        else:
            matrix = original
        desired[name] = matrix
        if parent:
            bone.matrix_basis = bone.bone.convert_local_to_pose(
                matrix, original, parent_matrix=desired[parent.name],
                parent_matrix_local=rest[parent.name], invert=True,
            )
        else:
            bone.matrix_basis = bone.bone.convert_local_to_pose(matrix, original, invert=True)
    bpy.context.view_layer.update()


def insert_pose_keyframe(armature, frame):
    for bone in armature.pose.bones:
        for prop in ("location", "rotation_quaternion", "scale"):
            bone.keyframe_insert(data_path=prop, frame=frame, group=bone.name)


def camera(scene, name, location, aim):
    data = bpy.data.cameras.new(name)
    data.type = "ORTHO"
    data.sensor_fit = "VERTICAL"
    data.ortho_scale = HEIGHT / SCALE
    result = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(result)
    result.location = location
    result.rotation_euler = (Vector(aim) - result.location).to_track_quat("-Z", "Y").to_euler()
    return result


def add_area(name, location, aim, power, size, color):
    data = bpy.data.lights.new(name, "AREA")
    data.energy, data.shape, data.size, data.color = power, "DISK", size, color
    light = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(light)
    light.location = location
    light.rotation_euler = (Vector(aim) - light.location).to_track_quat("-Z", "Y").to_euler()


def arrange_scene():
    scene = bpy.context.scene
    z = HEIGHT / (2 * SCALE)
    canonical = camera(scene, "A · Original projection · 903×1379", (0, -5, z), (0, 0, z))
    angle = camera(scene, "B · Anatomy inspection · 55°", (4.10, -2.87, z), (0, 0, z))
    scene.camera = canonical
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 16
    scene.cycles.use_denoising = True
    scene.render.threads_mode = "FIXED"
    scene.render.threads = 4
    scene.render.resolution_x, scene.render.resolution_y = WIDTH, HEIGHT
    scene.render.resolution_percentage = 100
    scene.render.fps = 60
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.view_settings.view_transform = "AgX"
    scene.world.color = (.28, .28, .28)
    add_area("Large north window", (-2.9, -3.8, 4.2), (0, 0, 1.05), 495, 3.2, (.93, .96, 1))
    add_area("Warm soft fill", (2.0, -2.0, 2.1), (0, 0, 1.05), 125, 2.6, (1, .92, .86))
    add_area("Back contour", (1.7, 1.8, 2.9), (0, 0, 1.05), 245, 2.25, (.66, .79, 1))
    return scene, canonical, angle


def set_viewport_reference(camera_object, source):
    original = bpy.data.images.load(str(source))
    input_width, input_height = original.size
    pixels = np.empty(input_width * input_height * 4, dtype=np.float32)
    original.pixels.foreach_get(pixels)
    x, y, width, height = CROP
    bottom = input_height - y - height
    rgba = pixels.reshape(input_height, input_width, 4)[bottom:bottom + height, x:x + width]
    crop = bpy.data.images.new("Original White Dragon · exact canonical crop", width, height, alpha=True)
    crop.pixels.foreach_set(rgba.ravel())
    crop.pack()
    bpy.data.images.remove(original)
    bg = camera_object.data.background_images.new()
    bg.image = crop
    bg.alpha = .45
    bg.display_depth = "FRONT"
    camera_object.data.show_background_images = False
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                area.spaces.active.region_3d.view_perspective = "CAMERA"
                area.spaces.active.overlay.show_overlays = False
                area.spaces.active.shading.color_type = "MATERIAL"


def check_projection(scene, camera_object, armature, names):
    from bpy_extras.object_utils import world_to_camera_view
    result = {}
    for name in names:
        bone = armature.pose.bones[name]
        coords = [projected(bone.head), projected(bone.tail)]
        for point, position in zip((bone.head, bone.tail), coords):
            actual = world_to_camera_view(scene, camera_object, point)
            if abs(actual.x * WIDTH - position[0]) > 1e-3 or abs((1 - actual.y) * HEIGHT - position[1]) > 1e-3:
                raise ValueError("Camera alignment drift")
        result[name] = {
            "head": [round(value, 5) for value in coords[0]],
            "tail": [round(value, 5) for value in coords[1]],
            "length3dPixels": round((bone.tail - bone.head).length * SCALE, 6),
        }
    return result


def stance_sample(armature, amount):
    def coords(point):
        return [round(value, 5) for value in projected(point)]

    def leg(side, key):
        thigh, calf, foot = (armature.pose.bones[f"{name}_{side}"] for name in ("thigh", "calf", "foot"))
        foot_motion = foot.matrix @ foot.bone.matrix_local.inverted()
        contacts = {name.lower(): coords(foot_motion @ world(SOLE[key + name])) for name in ("Heel", "Ball", "Toe")}
        ankle = coords(calf.tail)
        dx = contacts["toe"][0] - ankle[0]
        dy = contacts["toe"][1] - ankle[1]
        rest_dx = SOLE[key + "Toe"][0] - SIDES[side]["ankle"][0]
        rest_dy = SOLE[key + "Toe"][1] - SIDES[side]["ankle"][1]
        screen_angle = math.degrees(math.atan2(rest_dx * dy - rest_dy * dx, rest_dx * dx + rest_dy * dy))
        flexion = math.degrees((thigh.tail - thigh.head).angle(calf.tail - calf.head))
        return {"hip": coords(thigh.head), "knee": coords(calf.head), "ankle": ankle, **contacts,
                "shoeRollDegrees": round(screen_angle, 5), "flexionDegrees3d": round(flexion, 5)}

    return {"amount": amount, "transfer": round(smoothstep(amount / .78), 6),
            "lift": round(smoothstep((amount - .16) / .84), 6),
            "pelvis": coords(armature.pose.bones["pelvis"].head),
            "pelvisRollDegrees": round(.8 * smoothstep(amount / .78), 5),
            "near": leg("r", "near"), "far": leg("l", "far")}


def verify_stance_path(samples):
    rest, apex = samples[0], samples[-1]
    for sample in samples:
        for side in ("near", "far"):
            leg = sample[side]
            if abs(math.dist(leg["hip"], leg["knee"]) - LENGTH["femur"]) > .003:
                raise ValueError("Femur length changed in the stance path")
            if abs(math.dist(leg["knee"], leg["ankle"]) - LENGTH["tibia"]) > .003:
                raise ValueError("Tibia length changed in the stance path")
        for contact in ("ankle", "heel", "ball", "toe"):
            if math.dist(sample["far"][contact], rest["far"][contact]) > .003:
                raise ValueError(f"Distant support shoe slipped at {sample['amount']}: {contact}")
            if sample["lift"] == 0 and math.dist(sample["near"][contact], rest["near"][contact]) > .003:
                raise ValueError(f"Front shoe moved before weight transfer: {contact}")
        for contact in ("heel", "ball", "toe"):
            near = sample["near"]
            old = rest["near"]
            if abs(math.dist(near["ankle"], near[contact]) - math.dist(old["ankle"], old[contact])) > .003:
                raise ValueError("The free shoe should remain rigid about the ankle")
            if near[contact][1] > old[contact][1] + .003:
                raise ValueError("A front shoe marker penetrates the original projected ground")
    if abs(apex["near"]["knee"][0] - rest["near"]["knee"][0]) > 20:
        raise ValueError("The knee should flex mainly in depth, not swing laterally")
    if apex["near"]["knee"][2] > rest["near"]["knee"][2] - 16:
        raise ValueError("The active knee should approach the camera")
    if apex["near"]["toe"][1] > rest["near"]["toe"][1] - 20:
        raise ValueError("The lift does not clear the projected floor")
    if apex["near"]["flexionDegrees3d"] < rest["near"]["flexionDegrees3d"] + 8:
        raise ValueError("The active knee should show actual 3D flexion")


def verify_pose_targets(poses):
    neutral = poses["neutral"]["landmarks"]
    for name, length in (("upperarm", LENGTH["upper_arm"]), ("lowerarm", LENGTH["forearm"]),
                         ("thigh", LENGTH["femur"]), ("calf", LENGTH["tibia"])):
        for side in SIDES:
            name_side = f"{name}_{side}"
            for pose in poses.values():
                actual = pose["landmarks"][name_side]["length3dPixels"]
                if abs(actual - length) > .003:
                    raise ValueError(f"Physical limb length changed: {name_side}: {actual:.6f}px")
    for side, plan in SIDES.items():
        for name, at, target in (
            ("upperarm", "head", plan["shoulder"]), ("lowerarm", "head", plan["elbow"]),
            ("lowerarm", "tail", plan["wrist"]), ("thigh", "head", plan["hip"]),
            ("calf", "head", plan["knee"]), ("calf", "tail", plan["ankle"]),
        ):
            actual = neutral[f"{name}_{side}"][at]
            if math.dist(actual[:2], target[:2]) > .003:
                raise ValueError(f"Neutral landmark drift: {name}_{side}: {actual}")
    current = poses["low-forearm"]["landmarks"]
    actuals = current["upperarm_l"]["head"], current["lowerarm_l"]["head"], current["lowerarm_l"]["tail"]
    for actual, target in zip(actuals, ARM_LOW):
        if math.dist(actual[:2], target[:2]) > .003:
            raise ValueError(f"Active landmark drift: low-forearm: {actual} expected {target}")


def main():
    assets_arg, output_arg, *flags = sys.argv[sys.argv.index("--") + 1:]
    if flags not in ([], ["--projection-only"]):
        raise ValueError("Use asset-dir output-dir [--projection-only]")
    assets, output = Path(assets_arg).resolve(), Path(output_arg).resolve()
    output.mkdir(parents=True, exist_ok=True)
    for filename, (_, digest) in SOURCES.items():
        if sha(assets / filename) != digest:
            raise ValueError(f"Unexpected upstream input: {filename}")
    original = ROOT / "apps/desktop/src/renderer/public/characters/white-dragon.png"
    if sha(original) != ORIGINAL_SHA:
        raise ValueError("Original changed")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.world = bpy.data.worlds.new("Reference ambient")
    rig = json.loads((assets / "rig.game_engine.json").read_text())
    weights = json.loads((assets / "weights.game_engine.json").read_text())["weights"]
    vertices, faces, joints = read_mesh(assets / "base.obj",
                                        [assets / name for name in SOURCES if name.endswith(".target.gz")])
    anchors = calibrate()
    names, matrices, origin = alignment_matrices(rig, joints, anchors)
    armature = create_armature(rig, names, matrices)
    body = build_skin(vertices, faces, weights, matrices, origin, armature)
    scene, canonical, angle = arrange_scene()
    set_viewport_reference(canonical, original)
    scene.frame_start, scene.frame_end = 1, 225
    records = {}
    frames = [(1, "neutral", "原画站姿"), (9, "neutral", ""), (56, "low-forearm", "低位屈肘"),
              (68, "low-forearm", ""), (112, "neutral", "收势"), (121, "neutral", "移重心")]
    anchors_of_interest = ("pelvis", "spine_01", "spine_02", "spine_03", "neck_01", "head",
                           "clavicle_l", "upperarm_l", "lowerarm_l", "hand_l",
                           "clavicle_r", "upperarm_r", "lowerarm_r", "hand_r",
                           "thigh_l", "calf_l", "foot_l", "ball_l", "thigh_r", "calf_r", "foot_r", "ball_r")
    for frame, variant, marker in frames:
        scene.frame_set(frame)
        alter_pose(armature, names, variant)
        insert_pose_keyframe(armature, frame)
        if marker:
            scene.timeline_markers.new(marker, frame=frame)
        if variant not in records:
            records[variant] = {
                "frame": frame,
                "landmarks": check_projection(scene, canonical, armature, anchors_of_interest),
            }
    for frame in range(122, 226):
        scene.frame_set(frame)
        amount = smoothstep(min((frame - 121) / 44, (225 - frame) / 48))
        alter_pose(armature, names, "front-knee", amount)
        insert_pose_keyframe(armature, frame)
        if frame == 165:
            scene.timeline_markers.new("前腿屈膝", frame=frame)
            records["front-knee"] = {
                "frame": frame,
                "landmarks": check_projection(scene, canonical, armature, anchors_of_interest),
            }
        if frame == 225:
            scene.timeline_markers.new("原姿恢复", frame=frame)
    samples = []
    for index in range(41):
        amount = index / 40
        alter_pose(armature, names, "front-knee", amount)
        samples.append(stance_sample(armature, amount))
    verify_stance_path(samples)
    verify_pose_targets(records)
    data = {
        "source": {"name": "MakeHuman HM08 / MPFB game-engine rig", "commit": COMMIT,
                   "license": "CC0 1.0 Universal",
                   "files": {filename: {"url": RAW + "/" + path, "sha256": digest}
                             for filename, (path, digest) in SOURCES.items()}},
        "registration": {"originalSha256": ORIGINAL_SHA, "crop": CROP, "pixelsPerMetre": SCALE,
                         "coordinates": ["imageX", "imageY", "inferredDepthAwayFromCamera"],
                         "depthIsInferred": True, "sideMapping": {"image-left": "MPFB r", "image-right": "MPFB l"}},
        "mesh": {"vertices": len(body.data.vertices), "faces": len(body.data.polygons), "bones": len(armature.data.bones)},
        "renderer": f"Blender {bpy.app.version_string} Cycles CPU",
        "poses": records,
        "frontKneePath": samples,
    }
    (output / "projection.json").write_text(json.dumps(data, indent=2) + "\n")
    if flags:
        return
    scene.frame_set(1)
    scene.camera = canonical
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(output / "white-dragon-anatomy.blend"), compress=True)
    for variant, result in records.items():
        scene.frame_set(result["frame"])
        scene.render.filepath = str(output / f"{variant}.png")
        bpy.ops.render.render(write_still=True)
    scene.frame_set(1)
    scene.camera = angle
    scene.render.filepath = str(output / "depth-study.png")
    bpy.ops.render.render(write_still=True)
    scene.frame_set(records["front-knee"]["frame"])
    scene.render.filepath = str(output / "front-knee-side.png")
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    main()
