"""Reopen the delivered Blender project and sample every saved timeline frame."""
import json
from math import dist
from pathlib import Path

import bpy
from bpy_extras.object_utils import world_to_camera_view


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
    limb_names = [f"{bone}_{side}" for bone in ("upperarm", "lowerarm", "thigh", "calf") for side in "lr"]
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
        "closurePositionErrorPx": closure,
        "closureOrientationMatrixError": matrix_error,
        "packedOriginal": True,
    }, indent=2))


if __name__ == "__main__":
    verify()
