"""Builds the toolkit's high-poly human (p381 Phase 3) with MPFB 2 (the MakeHuman add-on for
Blender, an extension of the user's Blender: `MPFB_VERSION`, with its CC0 "makehuman system assets"
pack), so it can be made again.

- human: src/toolkit/models/characters/mpfbHuman/mpfbHuman.glb, an MPFB human on MPFB's `default`
  skeleton (163 bones: the body's, 30 finger, 28 toe and 59 face bones) plus `ground`, a root-motion
  bone at the origin above MPFB's `root` (which is the hips: `GROUND`), its body, clothes, hair,
  eyes, brows and lashes from the pack (`HUMAN`), joined into one skinned mesh, a material per part
  (MPFB's `GAMEENGINE` materials, the alpha cut out on the cards: `CUTOUT`) and its textures scaled
  down (`TEXTURE_SIZES`; the asset pipeline encodes them). MPFB's rest pose (its A-pose), facing
  Blender's -Y (the engine's +z). No clips (p381 R4): `mpfbHumanClips` holds the library's,
  retargeted.

The human is made through MPFB's own services (`HumanService.deserialize_from_dict`, what loading
one of its presets runs), then baked for export: the macro shape keys applied, the helper and
clothes-delete masks applied, every vertex group that isn't a bone removed.

`--renders <dir>` renders the human from the front, the side and the back into <dir>, to look at.

Nothing is saved as a .blend.

Run (a Windows blender.exe from WSL2 takes `wslpath -w` paths; MPFB is enabled by the script, so
--factory-startup is fine):
blender -b --factory-startup --python-exit-code 1 --python buildMpfbHuman.py -- <repo root> [--renders <dir>] [human]
then `yarn assets --only mpfbHuman`.
"""

import addon_utils
import os
import re
import sys

import bpy
from mathutils import Vector

sys.dont_write_bytecode = True

args = sys.argv[sys.argv.index("--") + 1 :]
REPO_ROOT = args[0]
RENDERS = None
if "--renders" in args:
    at = args.index("--renders")
    RENDERS = args[at + 1]
    del args[at : at + 2]
ONLY = set(args[1:])
TARGETS = ("human",)
for name in ONLY:
    if name not in TARGETS:
        raise SystemExit(f"Unknown output {name!r}: one of {', '.join(TARGETS)}")

CHARACTERS = os.path.join(REPO_ROOT, "src", "toolkit", "models", "characters")
HUMAN_GLB = os.path.join(CHARACTERS, "mpfbHuman", "mpfbHuman.glb")

MPFB = "bl_ext.blender_org.mpfb"
# The version the outputs were made with; another one may make a different mesh or weights
MPFB_VERSION = "2.0.18"

ARMATURE = "Armature"
MESH = "MpfbHuman"
# The root-motion bone: MPFB's `root` is the hips, so the library's root motion needs a bone of its
# own on the ground under them (unweighted, at the origin, as the library's `root` is)
GROUND = "ground"

# The human, as MPFB's presets write one (`HumanService.serialize_to_json_string`); asset paths are
# `<folder>/<file>` in the pack. A young adult man of average build.
HUMAN = {
    "phenotype": {
        "gender": 1.0,
        "age": 0.5,
        "muscle": 0.5,
        "weight": 0.5,
        "proportions": 0.5,
        "height": 0.5,
        "cupsize": 0.5,
        "firmness": 0.5,
        "race": {"asian": 0.33, "caucasian": 0.33, "african": 0.33},
    },
    "rig": "default",
    "skin_mhmat": "young_caucasian_male/young_caucasian_male.mhmat",
    "skin_material_type": "GAMEENGINE",
    "eyes": "low-poly/low-poly.mhclo",
    "eyes_material_type": "GAMEENGINE",
    "eyebrows": "eyebrow001/eyebrow001.mhclo",
    "eyelashes": "eyelashes01/eyelashes01.mhclo",
    "hair": "short02/short02.mhclo",
    "clothes": ["male_casualsuit06/male_casualsuit06.mhclo", "shoes01/shoes01.mhclo"],
    "clothes_material_type": "GAMEENGINE",
}
DESERIALIZATION = {
    "mask_helpers": True,
    "detailed_helpers": True,
    "extra_vertex_groups": True,
    "feet_on_ground": True,
    "scale": 0.1,
    "subdiv_levels": 0,
    "load_clothes": True,
    "override_skin_model": "PRESET",
    "override_rig": "PRESET",
    "material_instances": "NEVER",
}
# The parts whose alpha is cut out (cards: drawn from both sides), by the asset's name in the part's
# object name; the others are opaque
CUTOUT = ("eyebrow001", "eyelashes01", "short02")
# A material's name by its part (the asset's name), where the asset's name doesn't say it
MATERIAL_NAMES = {"body": "skin", "low-poly": "eyes"}
# The largest side of each part's textures, by the image file's name (the first match); the asset
# pipeline encodes them at its own maxSize (1024)
TEXTURE_SIZES = (
    ("eyebrow", 256),
    ("eyelashes", 256),
    ("_eye", 512),
    ("short02", 512),
    ("shoes", 512),
    ("", 1024),
)
# The opaque parts' base colour images (set_up_material fills it): JPEGs in the GLB (quality 90);
# the normal maps and the cutouts' alpha stay PNG
JPEG_IMAGES = set()
JPEG_QUALITY = 90


def progress(line):
    print(f"[aek] {line}", flush=True)


def new_file():
    bpy.ops.wm.read_homefile(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = 30
    scene.render.fps_base = 1
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1


def enable_mpfb():
    """MPFB's HumanService; fails when the extension isn't installed"""
    addon_utils.enable(MPFB, default_set=True)
    if MPFB not in sys.modules:
        raise SystemExit(
            "MPFB isn't installed in this Blender: Get Extensions, MPFB (extensions.blender.org), "
            "then its makehuman system assets pack (p381 Phase 0 step 2)"
        )
    manifest = os.path.join(os.path.dirname(sys.modules[MPFB].__file__), "blender_manifest.toml")
    with open(manifest, encoding="utf-8") as file:
        version = re.search(r'^version\s*=\s*"([^"]+)"', file.read(), re.M).group(1)
    if version != MPFB_VERSION:
        progress(f"warning: MPFB {version}, the outputs were made with {MPFB_VERSION}")
    from bl_ext.blender_org.mpfb.services.humanservice import HumanService

    return HumanService


def select_only(objects):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]


def bake_mesh(obj):
    """The mesh as it shows: the shape keys (MPFB's macro targets) applied, the masks (the helpers,
    the body under the clothes) applied, the subdivision removed; the armature modifier kept"""
    select_only([obj])
    if obj.data.shape_keys:
        bpy.ops.object.shape_key_remove(all=True, apply_mix=True)
    for modifier in list(obj.modifiers):
        if modifier.type == "MASK":
            bpy.ops.object.modifier_move_to_index(modifier=modifier.name, index=0)
            bpy.ops.object.modifier_apply(modifier=modifier.name)
        elif modifier.type != "ARMATURE":
            obj.modifiers.remove(modifier)


def set_up_material(material, cutout):
    """MPFB's GAMEENGINE material (a Principled BSDF over the mhmat's diffuse and normal maps, the
    alpha from a second node on the diffuse image) as the glTF exporter reads it: opaque, or the
    diffuse's alpha cut out at 0.5 (a Math Round, which the exporter writes as MASK)"""
    tree = material.node_tree
    bsdf = tree.nodes["Principled BSDF"]
    diffuse = tree.nodes.get("DiffuseTexture")
    second = tree.nodes.get("AlphaMapTexture")
    if second:
        tree.nodes.remove(second)
    for link in list(bsdf.inputs["Alpha"].links):
        tree.links.remove(link)
    bsdf.inputs["Alpha"].default_value = 1.0
    material.use_backface_culling = not cutout
    if diffuse and not cutout:
        JPEG_IMAGES.add(diffuse.image.name)
    if cutout:
        if not diffuse:
            raise SystemExit(f"{material.name}: a cutout part without a diffuse texture")
        clip = tree.nodes.new("ShaderNodeMath")
        clip.operation = "ROUND"
        tree.links.new(diffuse.outputs["Alpha"], clip.inputs[0])
        tree.links.new(clip.outputs[0], bsdf.inputs["Alpha"])
        material.surface_render_method = "DITHERED"


def scale_textures():
    for image in bpy.data.images:
        if image.size[0] == 0:
            continue
        name = os.path.basename(image.filepath).lower()
        size = next(limit for key, limit in TEXTURE_SIZES if key in name)
        width, height = image.size
        if max(width, height) > size:
            factor = size / max(width, height)
            image.scale(round(width * factor), round(height * factor))
            progress(f"{name}: {width}x{height} -> {image.size[0]}x{image.size[1]}")
        if image.name in JPEG_IMAGES:
            # The exporter's AUTO copies an image's file when it's a JPEG (by its path): saved as
            # one in Blender's temp folder (gone at exit), a smaller source GLB
            path = os.path.join(bpy.app.tempdir, os.path.splitext(name)[0] + ".jpg")
            image.file_format = "JPEG"
            image.save(filepath=path, quality=JPEG_QUALITY)
            image.filepath_raw = path
            image.reload()


def add_ground_bone(armature):
    """`GROUND` at the origin, MPFB's `root` (the hips) parented to it; pointing along +Y, the bone
    axis the library's `root` has"""
    select_only([armature])
    bpy.ops.object.mode_set(mode="EDIT")
    bones = armature.data.edit_bones
    ground = bones.new(GROUND)
    ground.head = (0, 0, 0)
    ground.tail = (0, 0.1, 0)
    ground.roll = 0
    bones["root"].parent = ground
    bones["root"].use_connect = False
    bpy.ops.object.mode_set(mode="OBJECT")


def export_glb(path):
    """The selection as a GLB: deform bones only, rest position armature, no animation; the same
    exporter settings as the library's characters (buildUalHumanoid.py)"""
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
        export_animations=False,
    )


def count_triangles(obj):
    return sum(len(polygon.vertices) - 2 for polygon in obj.data.polygons)


def build_human():
    new_file()
    human_service = enable_mpfb()
    basemesh = human_service.deserialize_from_dict(dict(HUMAN), dict(DESERIALIZATION))
    armature = basemesh.parent
    if not armature or armature.type != "ARMATURE":
        raise SystemExit("MPFB made no rig")
    parts = [obj for obj in bpy.data.objects if obj.type == "MESH"]
    for obj in parts:
        bake_mesh(obj)
        cutout = any(key in obj.name for key in CUTOUT)
        # MPFB names a part `Human.<asset>` and the body `Human`; a material is named for its part
        part = obj.name.split(".", 1)[1] if "." in obj.name else "body"
        for slot in obj.material_slots:
            set_up_material(slot.material, cutout)
            slot.material.name = MATERIAL_NAMES.get(part, part)
        progress(f"{obj.name}: {count_triangles(obj)} triangles, {len(obj.data.vertices)} vertices")
    # One mesh, one skin: a primitive per material
    select_only([basemesh] + [obj for obj in parts if obj != basemesh])
    bpy.ops.object.join()
    mesh = basemesh
    mesh.name = mesh.data.name = MESH
    bones = set(armature.data.bones.keys())
    for group in [g for g in mesh.vertex_groups if g.name not in bones]:
        mesh.vertex_groups.remove(group)
    armature.name = armature.data.name = ARMATURE
    add_ground_bone(armature)
    scale_textures()
    os.makedirs(os.path.dirname(HUMAN_GLB), exist_ok=True)
    select_only([armature, mesh])
    export_glb(HUMAN_GLB)
    progress(
        f"human: {count_triangles(mesh)} triangles, {len(mesh.data.vertices)} vertices, "
        f"{len(armature.data.bones)} bones, {len(mesh.material_slots)} materials, "
        f"{os.path.getsize(HUMAN_GLB) / 1e6:.2f} MB -> {HUMAN_GLB}"
    )
    if RENDERS:
        render_views("mpfbHuman", mesh)


def render_views(name, mesh):
    """The human from the front, the side and the back at rest, with Workbench's textured shading,
    into RENDERS/<name>_<view>.png"""
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "TEXTURE"
    scene.display.shading.show_cavity = True
    scene.render.resolution_x, scene.render.resolution_y = 800, 800
    camera = bpy.data.objects.new("Camera", bpy.data.cameras.new("Camera"))
    camera.data.type = "ORTHO"
    scene.collection.objects.link(camera)
    scene.camera = camera
    corners = [mesh.matrix_world @ Vector(c) for c in mesh.bound_box]
    low = Vector([min(c[i] for c in corners) for i in range(3)])
    high = Vector([max(c[i] for c in corners) for i in range(3)])
    middle = (low + high) / 2
    for view, direction in (("front", (0, -1, 0)), ("side", (1, 0, 0)), ("back", (0.6, 1, 0.3))):
        camera.data.ortho_scale = max(high - low) * 1.1
        camera.location = middle + Vector(direction).normalized() * 6
        camera.rotation_euler = (middle - camera.location).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = os.path.join(RENDERS, f"{name}_{view}.png")
        bpy.ops.render.render(write_still=True)
    progress(f"{name}: renders in {RENDERS}")


if not ONLY or "human" in ONLY:
    build_human()
