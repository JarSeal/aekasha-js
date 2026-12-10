"""The glTF export the character and clip build scripts share (buildUalHumanoid.py,
buildMpfbHuman.py), loaded beside them (`load_sibling`): one set of exporter settings for every
skeleton, character and clip GLB the toolkit's humanoids ship (p381 Phases 2-3)."""

import bpy


def export_glb(path, animations):
    """The selection as a GLB: deform bones only, rest position armature, every frame sampled, every
    channel kept (Quaternius' own export settings), but the exporter's optimizer on: it drops the
    keys its neighbours repeat, losslessly (7e-6 against the full export, 11.3 -> 4.4 MB), the
    asset pipeline doing the rest. Images as they are (AUTO: a JPEG image stays one)."""
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_extras=False,
        export_materials="EXPORT",
        export_image_format="AUTO",
        export_vertex_color="MATERIAL",
        export_tangents=False,
        export_draco_mesh_compression_enable=False,
        export_skins=True,
        export_def_bones=True,
        export_rest_position_armature=True,
        export_animations=animations,
        export_animation_mode="ACTIONS",
        export_anim_single_armature=True,
        export_force_sampling=True,
        export_frame_step=1,
        export_frame_range=False,
        export_anim_slide_to_zero=False,
        export_negative_frame="SLIDE",
        export_optimize_animation_size=True,
        export_optimize_animation_keep_anim_armature=True,
        export_bake_animation=False,
    )
