"""Reopen the delivered Blender project and sample every saved timeline frame."""
import json
from math import dist
from pathlib import Path

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector


def verify():
    scene = bpy.context.scene
    armature = bpy.data.objects["White Dragon · Anatomy Rig"]
    body = bpy.data.objects["Matte study suit · continuous body"]
    camera = bpy.data.objects["A · Original projection · 903×1379"]
    width, height = scene.render.resolution_x, scene.render.resolution_y
    source = camera.data.background_images[0].image
    if not source.packed_file or tuple(source.size) != (width, height):
        raise ValueError("The project must include the canonical original as a packed image")
    if scene.cycles.device != "CPU" or len(body.data.vertices) != 13380 or len(armature.data.bones) != 53:
        raise ValueError("Unexpected rendering device, source mesh, or skeleton")

    projection_file = Path(bpy.data.filepath).with_name("projection.json")
    reference = json.loads(projection_file.read_text())
    pixel_scale = reference["registration"]["pixelsPerMetre"]
    limb_names = [f"{bone}_{side}" for bone in ("upperarm", "lowerarm", "thigh", "calf", "foot", "ball") for side in "lr"]
    fitted_foot_lengths = {}
    for side in "lr":
        calf, foot, ball = (armature.data.bones[f"{name}_{side}"] for name in ("calf", "foot", "ball"))
        if (calf.tail_local - foot.head_local).length * pixel_scale > .003:
            raise ValueError("Anatomical ankle separated from the calf")
        if (foot.tail_local - ball.head_local).length * pixel_scale > .003:
            raise ValueError("Anatomical MTP separated from the toe chain")
        fitted_foot_lengths[side] = {"ankleToMtpPx": foot.length * pixel_scale,
                                     "mtpToToeJointPx": ball.length * pixel_scale}
        if any(abs(value - reference["anatomicalFoot"][name]) > .003
               for name, value in fitted_foot_lengths[side].items()):
            raise ValueError("The fitted foot changed its anatomical reference proportions")
    maximum_length_error = 0
    maximum_tip_step = 0
    prior_tip = {}
    for frame in range(scene.frame_start, scene.frame_end + 1):
        scene.frame_set(frame)
        for name in limb_names:
            bone = armature.pose.bones[name]
            difference = abs((bone.tail - bone.head).length - bone.bone.length) * pixel_scale
            maximum_length_error = max(maximum_length_error, difference)
            if name in prior_tip:
                step = (bone.tail - prior_tip[name]).length * pixel_scale
                maximum_tip_step = max(maximum_tip_step, step)
            prior_tip[name] = bone.tail.copy()
    if maximum_length_error > .006 or maximum_tip_step > 10:
        raise ValueError("Discontinuous motion or changing limb lengths in the saved project")

    projection_error = 0
    for pose in reference["poses"].values():
        scene.frame_set(pose["frame"])
        for name, data in pose["landmarks"].items():
            bone = armature.pose.bones[name]
            for endpoint in ("head", "tail"):
                view = world_to_camera_view(scene, camera, getattr(bone, endpoint))
                measured = (view.x * width, (1 - view.y) * height)
                projection_error = max(projection_error, dist(measured, data[endpoint][:2]))
    if projection_error > .003:
        raise ValueError("Projection does not match the published key pose coordinates")

    scene.frame_set(scene.frame_start)
    rest = {bone.name: bone.matrix.copy() for bone in armature.pose.bones}
    path = reference["frontKneePath"]
    stance_rest = path[0]
    contact_bone = armature.pose.bones["foot_l"]
    def world(position):
        x, y, depth = position
        return Vector(((x - width / 2) / pixel_scale, depth / pixel_scale, (height - y) / pixel_scale))
    def projected(position):
        return ((position.x * pixel_scale) + width / 2, height - position.z * pixel_scale, position.y * pixel_scale)
    rest_foot_inverse = rest["foot_l"].inverted()
    contacts = {key: world(stance_rest["far"][key]) for key in ("heel", "ball", "toe")}
    near_rest_inverse = rest["foot_r"].inverted()
    near_contacts = {key: world(stance_rest["near"][key]) for key in ("heel", "ball", "toe")}
    transfer_frame = reference["poses"]["retake-transfer"]["frame"]
    support_error = 0
    near_plant_error = 0
    pelvis_attachment_error = 0
    for frame in range(121, scene.frame_end + 1):
        scene.frame_set(frame)
        support_pose = contact_bone.matrix @ rest_foot_inverse
        support_error = max(support_error, *(dist(point, support_pose @ point) * pixel_scale
                                             for point in contacts.values()))
        if frame <= transfer_frame:
            planted = armature.pose.bones["foot_r"].matrix @ near_rest_inverse
            near_plant_error = max(near_plant_error, *(dist(point, planted @ point) * pixel_scale
                                                       for point in near_contacts.values()))
        pelvis_motion = armature.pose.bones["pelvis"].matrix @ rest["pelvis"].inverted()
        for side in "rl":
            name = f"thigh_{side}"
            expected = pelvis_motion @ rest[name].translation
            pelvis_attachment_error = max(pelvis_attachment_error, dist(expected, armature.pose.bones[name].head) * pixel_scale)
    if max(support_error, near_plant_error, pelvis_attachment_error) > .003:
        raise ValueError("The saved motion loses ground lock or a hip disconnects from its pelvis")
    scene.frame_set(reference["poses"]["front-knee"]["frame"])
    apex_error = 0
    for side, key in (("r", "near"), ("l", "far")):
        joints = {"hip": armature.pose.bones[f"thigh_{side}"].head,
                  "knee": armature.pose.bones[f"calf_{side}"].head,
                  "ankle": armature.pose.bones[f"calf_{side}"].tail}
        for joint, point in joints.items():
            apex_error = max(apex_error, dist(projected(point), path[-1][key][joint]))
    if apex_error > .003:
        raise ValueError("The saved apex does not match the published 3D stance path")

    scene.frame_set(scene.frame_end)
    closure = max((matrix.translation - armature.pose.bones[name].matrix.translation).length * pixel_scale
                  for name, matrix in rest.items())
    matrix_error = max(abs(matrix[row][col] - armature.pose.bones[name].matrix[row][col])
                       for name, matrix in rest.items() for row in range(3) for col in range(3))
    if closure > .001 or matrix_error > .000001:
        raise ValueError("The last frame does not return to the original rig pose")
    print(json.dumps({
        "sampledFrames": scene.frame_end - scene.frame_start + 1,
        "maximumLimbLengthErrorPx": maximum_length_error,
        "maximumInterframeTipDisplacementPx": maximum_tip_step,
        "reopenedCameraProjectionErrorPx": projection_error,
        "maximumFarShoeContactDriftPx": support_error,
        "maximumNearPreliftContactDriftPx": near_plant_error,
        "fittedFootLengths": fitted_foot_lengths,
        "maximumHipAttachmentErrorPx": pelvis_attachment_error,
        "savedApexToStancePathErrorPx": apex_error,
        "closurePositionErrorPx": closure,
        "closureOrientationMatrixError": matrix_error,
        "packedOriginal": True,
    }, indent=2))


if __name__ == "__main__":
    verify()
