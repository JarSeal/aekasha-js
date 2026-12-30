"""Builds the toolkit's high-poly human (p381 Phase 3) with MPFB 2 (the MakeHuman add-on for
Blender, an extension of the user's Blender: `MPFB_VERSION`, with its CC0 "makehuman system assets"
pack), and the humanoid library's clips retargeted onto it, so both can be made again.

- human: src/toolkit/models/characters/mpfbHuman/mpfbHuman.glb, an MPFB human on MPFB's `default`
  skeleton (163 bones: the body's, 30 finger, 28 toe and 59 face bones) plus `ground`, a root-motion
  bone at the origin above MPFB's `root` (which is the hips: `GROUND`), its body, clothes, hair,
  eyes, brows and lashes from the pack (`HUMAN`), joined into one skinned mesh, a material per part
  (MPFB's `GAMEENGINE` materials, the alpha cut out on the cards: `CUTOUT`) and its textures scaled
  down (`TEXTURE_SIZES`; the asset pipeline encodes them), the tee's MakeHuman logo painted out
  (`paint_out_logo`). MPFB's rest pose (its A-pose), facing Blender's -Y (the engine's +z). No clips
  (p381 R4). Beside it in the GLB, its distant level (p388 Phase 5 section 3): `MpfbHuman__lod1`,
  the mesh without the lash and brow cards, decimated to about `LEVEL_TRIANGLES`, on the same skin
  (the same armature: its joints and their order are the base's), in one material over one atlas
  (`LEVEL_TILES`: each part's base colour in a tile, its UVs moved into it; no normal maps), the
  hair's alpha cut out, drawn from both sides.
- clips: src/toolkit/models/characters/mpfbHuman/mpfbHumanClips.glb, the library's clips (its source
  GLB, ualHumanoid.glb: every frame of every kept clip on the library's deform skeleton, so the
  .blend downloads aren't needed) retargeted onto the human's skeleton (`retarget.py`, the bone map
  `retarget_map()`) and baked per frame; the human's skeleton and the clips, no mesh. The face and
  toe bones stay at rest. And mpfbHumanGapClips.glb beside it, the library's gap clips
  (ualHumanoid_gapClips.glb, our own, p381 Phase 5) the same way: a GLB apart, as the library's
  are; and mpfbHumanRifleClips.glb, the rifle stance's clips (ualHumanoid_rifleClips.glb, our own,
  p404 Phase 5), the rig JSON's `rifleBack` for the human printed from its retargeted draw (where
  the hand's `weaponR` holds the rifle at the draw's and the holster's grips, on `SPINE_3`).

The human is made through MPFB's own services (`HumanService.deserialize_from_dict`, what loading
one of its presets runs), then baked for export: the macro shape keys applied, the helper and
clothes-delete masks applied, every vertex group that isn't a bone removed. Both outputs build the
human (it is deterministic), so the clips' skeleton is the character's.

`--renders <dir>`: the human from the front, the side and the back (human), and the retargeted
clips at a few frames beside Quaternius' mannequin playing the library's (clips), into <dir>; the
clips' check (`report.json` and `gapReport.json`: the feet against the library's, per clip) goes
there too.

Nothing is saved as a .blend.

Run (a Windows blender.exe from WSL2 takes `wslpath -w` paths; MPFB is enabled by the script, so
--factory-startup is fine):
blender -b --factory-startup --python-exit-code 1 --python buildMpfbHuman.py -- <repo root> [--renders <dir>] [human] [clips] [rifleClips]
then `yarn assets --only mpfbHuman --only mpfbHumanClips --only mpfbHumanGapClips --only mpfbHumanRifleClips`.
"""

import addon_utils
import importlib.util
import json
import math
import os
import re
import sys

import bpy
from mathutils import Matrix, Vector

sys.dont_write_bytecode = True

args = sys.argv[sys.argv.index("--") + 1 :]
REPO_ROOT = args[0]
RENDERS = None
if "--renders" in args:
    at = args.index("--renders")
    RENDERS = args[at + 1]
    del args[at : at + 2]
ONLY = set(args[1:])
TARGETS = ("human", "clips", "rifleClips")
for name in ONLY:
    if name not in TARGETS:
        raise SystemExit(f"Unknown output {name!r}: one of {', '.join(TARGETS)}")

CHARACTERS = os.path.join(REPO_ROOT, "src", "toolkit", "models", "characters")
HUMAN_GLB = os.path.join(CHARACTERS, "mpfbHuman", "mpfbHuman.glb")
CLIPS_GLB = os.path.join(CHARACTERS, "mpfbHuman", "mpfbHumanClips.glb")
GAP_CLIPS_GLB = os.path.join(CHARACTERS, "mpfbHuman", "mpfbHumanGapClips.glb")
RIFLE_CLIPS_GLB = os.path.join(CHARACTERS, "mpfbHuman", "mpfbHumanRifleClips.glb")
RIG_JSON = os.path.join(CHARACTERS, "mpfbHuman", "mpfbHuman.rig.json")
LIBRARY_DIR = os.path.join(REPO_ROOT, "src", "toolkit", "animations", "ualHumanoid")
LIBRARY_GLB = os.path.join(LIBRARY_DIR, "ualHumanoid.glb")
GAP_GLB = os.path.join(LIBRARY_DIR, "ualHumanoid_gapClips.glb")
RIFLE_GLB = os.path.join(LIBRARY_DIR, "ualHumanoid_rifleClips.glb")
# The rifle clips' grips (rifleClips.py's RIFLE_DRAW and RIFLE_HOLSTER): the frames the right hand
# holds the slung rifle at
RIFLE_GRIPS = {"Rifle_Draw": 12, "Rifle_Holster": 29}
# The renders' reference: Quaternius' mannequin playing the library's clips as they are
UAL_MANNEQUIN_GLB = os.path.join(CHARACTERS, "ualMannequin", "ualMannequin.glb")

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
# The tee's print (p382 Phase 7): the pack's texture is CC0, but its MakeHuman logo is a trademark,
# which CC0 doesn't license, so it's painted out (`paint_out_logo`). The image, by its file's name,
# and the print's boxes in it: (left, top, right, bottom) as fractions of the image, from its top
# left, the front's, the back's and a fragment on the sleeve. The normal map has no print.
LOGO_IMAGE = "male_casualsuit06_diffuse"
LOGO_BOXES = (
    (460 / 1024, 127 / 1024, 634 / 1024, 207 / 1024),
    (205 / 1024, 123 / 1024, 297 / 1024, 165 / 1024),
    (752 / 1024, 159 / 1024, 769 / 1024, 180 / 1024),
)
# A print pixel in a box: saturated (the orange) or darker than the fabric by this much (the grey
# letters and ring; the fabric's folds are within it), grown by LOGO_GROW pixels (the edges' blend)
LOGO_MIN_SATURATION = 0.2
LOGO_MIN_DARKER = 0.1
LOGO_GROW = 2
# Fewer print pixels than these (all boxes, one box): the pack's texture changed, so the boxes are
# checked by hand
LOGO_MIN_PIXELS = 3000
LOGO_MIN_BOX_PIXELS = 20

# The distant level (p388 Phase 5 section 3): the mesh object's name, its triangles after the
# decimation (about: the collapse stops near it), the parts it leaves out (cards nobody sees at its
# distance), its material, and its atlas: each part's base colour by its material's name in a tile
# (x, y from the top left, its side, px), inset by `LEVEL_PADDING` px whose edge pixels fill the
# border (the mip chain's bleed between tiles stays in a part's own colours down to its 8th of a tile)
LEVEL_MESH = f"{MESH}__lod1"
LEVEL_TRIANGLES = 6000
LEVEL_LEFT_OUT = ("eyelashes01", "eyebrow001")
LEVEL_MATERIAL = "mpfbHuman_lod1"
LEVEL_ATLAS = "mpfbHuman_lod1_atlas"
LEVEL_ATLAS_SIZE = (1024, 768)
LEVEL_TILES = {
    "skin": (0, 0, 512),
    "male_casualsuit06": (512, 0, 512),
    "short02": (0, 512, 256),
    "shoes01": (256, 512, 256),
    "eyes": (512, 512, 256),
}
LEVEL_PADDING = 4
# The parts whose alpha the atlas keeps (the others opaque); the level's roughness (the parts'
# 0.5-0.8, no normal maps)
LEVEL_CUTOUT = ("short02",)
# The decimation's vertex group (the vertices it may move) and the parts it leaves whole
LEVEL_DECIMATED = "lod_decimated"
LEVEL_KEPT_PARTS = ("eyes",)
LEVEL_ROUGHNESS = 0.65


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


def interpolate_holes(values, holes):
    """Each hole in a row of an image's pixels (rows × columns × RGB, numpy) interpolated between the
    unmasked pixels on its left and right"""
    import numpy as np

    out = values.copy()
    for row in range(values.shape[0]):
        kept = np.flatnonzero(~holes[row])
        gaps = np.flatnonzero(holes[row])
        if len(gaps):
            for c in range(3):
                out[row, gaps, c] = np.interp(gaps, kept, values[row, kept, c])
    return out


def paint_out_logo(image):
    """The tee's print (`LOGO_BOXES`) replaced by the fabric around it: each print pixel takes the
    mean of the fabric interpolated across its row and its column from the nearest fabric pixels,
    so the folds' shading carries through. Fails when a box finds no print (the texture changed)."""
    import numpy as np

    width, height = image.size
    channels = image.channels
    pixels = np.empty(width * height * channels, dtype=np.float32)
    image.pixels.foreach_get(pixels)
    # Blender's rows start at the bottom: flipped, so a box's top is row 0's side
    rgb = pixels.reshape(height, width, channels)[::-1, :, :3].copy()
    painted = 0
    for left, top, right, bottom in LOGO_BOXES:
        x0, x1 = round(left * width), round(right * width)
        y0, y1 = round(top * height), round(bottom * height)
        box = rgb[y0:y1, x0:x1]
        high = box.max(axis=2)
        saturation = np.where(high > 0, (high - box.min(axis=2)) / np.maximum(high, 1e-6), 0)
        fabric_value = np.median(high)
        mask = (saturation > LOGO_MIN_SATURATION) | (high < fabric_value - LOGO_MIN_DARKER)
        for _ in range(LOGO_GROW):
            grown = mask.copy()
            grown[1:] |= mask[:-1]
            grown[:-1] |= mask[1:]
            grown[:, 1:] |= mask[:, :-1]
            grown[:, :-1] |= mask[:, 1:]
            mask = grown
        # The box's edge is fabric: its print must keep inside it
        mask[0, :] = mask[-1, :] = mask[:, 0] = mask[:, -1] = False
        count = int(mask.sum())
        if count < LOGO_MIN_BOX_PIXELS:
            raise SystemExit(f"{image.name}: no print in the box {(left, top, right, bottom)}")
        painted += count

        rows = interpolate_holes(box, mask)
        columns = interpolate_holes(box.transpose(1, 0, 2), mask.T).transpose(1, 0, 2)
        box[mask] = (rows[mask] + columns[mask]) / 2
    if painted < LOGO_MIN_PIXELS:
        raise SystemExit(f"{image.name}: {painted} print pixels, expected at least {LOGO_MIN_PIXELS}")
    pixels.reshape(height, width, channels)[::-1, :, :3] = rgb
    image.pixels.foreach_set(pixels)
    image.update()
    progress(f"{image.name}: the logo painted out ({painted} pixels)")


def scale_textures():
    logo_found = False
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
        if LOGO_IMAGE in name:
            paint_out_logo(image)
            logo_found = True
        if image.name in JPEG_IMAGES:
            # The exporter's AUTO copies an image's file when it's a JPEG (by its path): saved as
            # one in Blender's temp folder (gone at exit), a smaller source GLB
            path = os.path.join(bpy.app.tempdir, os.path.splitext(name)[0] + ".jpg")
            image.file_format = "JPEG"
            image.save(filepath=path, quality=JPEG_QUALITY)
            image.filepath_raw = path
            image.reload()
    if not logo_found:
        raise SystemExit(f"no image named like {LOGO_IMAGE}: its logo can't be painted out")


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


def load_sibling(name):
    """A module beside this script (Blender runs it with no package around it)"""
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), f"{name}.py")
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


export_glb = load_sibling("exportGlb").export_glb
retarget = load_sibling("retarget")


def count_triangles(obj):
    return sum(len(polygon.vertices) - 2 for polygon in obj.data.polygons)


def make_human():
    """The human in a fresh file: its armature (with `GROUND`) and its one mesh"""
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
    return armature, mesh


def build_human(armature, mesh):
    os.makedirs(os.path.dirname(HUMAN_GLB), exist_ok=True)
    level = make_level(mesh)
    select_only([armature, mesh, level])
    export_glb(HUMAN_GLB, animations=False)
    progress(
        f"human: {count_triangles(mesh)} triangles, {len(mesh.data.vertices)} vertices, "
        f"{len(armature.data.bones)} bones, {len(mesh.material_slots)} materials; its level "
        f"{count_triangles(level)} triangles, {len(level.data.vertices)} vertices, 1 material; "
        f"{os.path.getsize(HUMAN_GLB) / 1e6:.2f} MB -> {HUMAN_GLB}"
    )
    if RENDERS:
        for shown, name in ((mesh, "mpfbHuman"), (level, "mpfbHuman_lod1")):
            for obj in (mesh, level):
                obj.hide_render = obj is not shown
            render_views(name, shown)
        mesh.hide_render = level.hide_render = False


def part_image(material):
    """A part's base colour image: its material's `DiffuseTexture` (MPFB's GAMEENGINE material)"""
    node = material.node_tree.nodes.get("DiffuseTexture")
    if not node or not node.image:
        raise SystemExit(f"{material.name}: no DiffuseTexture image for the level's atlas")
    return node.image


def tile_pixels(image, side, keep_alpha):
    """An image's pixels resized into a tile of `side` px less the padding, the padding filled
    with its edge pixels: rows × columns × RGBA from the top, numpy"""
    import numpy as np

    inner = side - 2 * LEVEL_PADDING
    copy = image.copy()
    copy.scale(inner, inner)
    pixels = np.empty(inner * inner * 4, dtype=np.float32)
    copy.pixels.foreach_get(pixels)
    bpy.data.images.remove(copy)
    # Blender's rows go up from the bottom
    pixels = pixels.reshape(inner, inner, 4)[::-1]
    if not keep_alpha:
        pixels[:, :, 3] = 1
    pad = LEVEL_PADDING
    return np.pad(pixels, ((pad, pad), (pad, pad), (0, 0)), mode="edge")


def make_atlas(materials):
    """The level's atlas: each part's base colour in its tile (`LEVEL_TILES`), saved as a PNG in
    Blender's temp folder (the exporter's AUTO keeps a PNG)"""
    import numpy as np

    width, height = LEVEL_ATLAS_SIZE
    pixels = np.zeros((height, width, 4), dtype=np.float32)
    for name, (x, y, side) in LEVEL_TILES.items():
        material = materials[name]
        pixels[y : y + side, x : x + side] = tile_pixels(
            part_image(material), side, name in LEVEL_CUTOUT
        )
    atlas = bpy.data.images.new(LEVEL_ATLAS, width, height, alpha=True)
    atlas.pixels.foreach_set(pixels[::-1].ravel())
    path = os.path.join(bpy.app.tempdir, f"{LEVEL_ATLAS}.png")
    atlas.filepath_raw = path
    atlas.file_format = "PNG"
    atlas.save()
    atlas.reload()
    return atlas


def make_level_material(atlas):
    """One material over the atlas: its alpha cut out at 0.5 (a Math Round, which the exporter
    writes as MASK; the opaque parts' alpha is 1), drawn from both sides (the hair's cards)"""
    material = bpy.data.materials.new(LEVEL_MATERIAL)
    material.use_nodes = True
    tree = material.node_tree
    bsdf = tree.nodes["Principled BSDF"]
    image = tree.nodes.new("ShaderNodeTexImage")
    image.image = atlas
    tree.links.new(image.outputs["Color"], bsdf.inputs["Base Color"])
    clip = tree.nodes.new("ShaderNodeMath")
    clip.operation = "ROUND"
    tree.links.new(image.outputs["Alpha"], clip.inputs[0])
    tree.links.new(clip.outputs[0], bsdf.inputs["Alpha"])
    bsdf.inputs["Roughness"].default_value = LEVEL_ROUGHNESS
    material.use_backface_culling = False
    material.surface_render_method = "DITHERED"
    return material


def make_level(mesh):
    """The distant level (see the header): a copy of the mesh on the same armature, the left-out
    parts deleted, its UVs moved into the atlas's tiles, one material, decimated"""
    import bmesh

    level = mesh.copy()
    level.data = mesh.data.copy()
    level.name = level.data.name = LEVEL_MESH
    bpy.context.scene.collection.objects.link(level)
    materials = {slot.material.name: slot.material for slot in mesh.material_slots}
    for name in LEVEL_TILES:
        if name not in materials:
            raise SystemExit(f"the level's atlas names a part the human lacks: {name}")

    bm = bmesh.new()
    bm.from_mesh(level.data)
    names = [slot.material.name for slot in level.material_slots]
    bmesh.ops.delete(
        bm,
        geom=[face for face in bm.faces if names[face.material_index] in LEVEL_LEFT_OUT],
        context="FACES",
    )
    uv = bm.loops.layers.uv.active
    # Before the faces lose their parts' material indices; the indices as the mesh will have them
    bm.verts.index_update()
    kept = kept_vertices(bm, uv, names)
    width, height = LEVEL_ATLAS_SIZE
    outside = 0
    for face in bm.faces:
        name = names[face.material_index]
        if name not in LEVEL_TILES:
            raise SystemExit(f"the level keeps a part its atlas has no tile for: {name}")
        x, y, side = LEVEL_TILES[name]
        inner = side - 2 * LEVEL_PADDING
        for loop in face.loops:
            u, v = loop[uv].uv
            if not (0 <= u <= 1 and 0 <= v <= 1):
                outside += 1
                u, v = min(max(u, 0), 1), min(max(v, 0), 1)
            # The tile's top-left corner at (x, y) px from the atlas's top; UVs go up from its bottom
            loop[uv].uv = (
                (x + LEVEL_PADDING + u * inner) / width,
                1 - (y + LEVEL_PADDING + (1 - v) * inner) / height,
            )
        face.material_index = 0
    bm.to_mesh(level.data)
    bm.free()
    if outside:
        progress(f"warning: the level clamped {outside} UVs outside 0-1 into their tiles")

    atlas = make_atlas(materials)
    level.data.materials.clear()
    level.data.materials.append(make_level_material(atlas))

    # The decimation leaves the kept vertices alone (a group of the others at 1, removed after)
    group = level.vertex_groups.new(name=LEVEL_DECIMATED)
    group.add([v.index for v in level.data.vertices if v.index not in kept], 1.0, "REPLACE")
    before = count_triangles(level)
    select_only([level])
    decimate = level.modifiers.new("Decimate", "DECIMATE")
    decimate.decimate_type = "COLLAPSE"
    decimate.vertex_group = LEVEL_DECIMATED
    decimate.ratio = LEVEL_TRIANGLES / before
    decimate.use_symmetry = True
    decimate.symmetry_axis = "X"
    decimate.use_collapse_triangulate = True
    # Before the armature: the decimation applies to the rest mesh
    bpy.ops.object.modifier_move_to_index(modifier=decimate.name, index=0)
    bpy.ops.object.modifier_apply(modifier=decimate.name)
    level.vertex_groups.remove(level.vertex_groups[LEVEL_DECIMATED])
    progress(
        f"level: {before} -> {count_triangles(level)} triangles ({len(kept)} vertices kept: "
        "the UV seams, the open edges, the eyes)"
    )
    return level


def kept_vertices(bm, uv, names):
    """The vertices the decimation must keep: on a UV seam (its loops' UVs differ: a collapse
    there pulls a triangle across another part of the atlas), on an open edge (the sleeves', the
    neck's: the silhouette) and the eyes' (small, behind the lids: a collapse folds the face over
    them)"""
    kept = set()
    for vert in bm.verts:
        if any(names[face.material_index] in LEVEL_KEPT_PARTS for face in vert.link_faces):
            kept.add(vert.index)
            continue
        if any(edge.is_boundary for edge in vert.link_edges):
            kept.add(vert.index)
            continue
        first = None
        for loop in vert.link_loops:
            coords = tuple(round(c, 6) for c in loop[uv].uv)
            if first is None:
                first = coords
            elif coords != first:
                kept.add(vert.index)
                break
    return kept


def render_views(name, mesh):
    """The human from the front, the side and the back at rest, with Workbench's textured shading,
    into RENDERS/<name>_<view>.png"""
    scene = bpy.context.scene
    set_up_workbench(scene, 800, 800)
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
    bpy.data.objects.remove(camera)
    progress(f"{name}: renders in {RENDERS}")


def set_up_workbench(scene, width, height):
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "TEXTURE"
    scene.display.shading.show_cavity = True
    scene.render.resolution_x, scene.render.resolution_y = width, height


# The library's bones on the human's (R3's roles: `*.rig.json` names them per rig); the sides and
# the fingers by their names in each
SIDES = (("l", "L"), ("r", "R"))
FINGERS = (("thumb", "finger1"), ("index", "finger2"), ("middle", "finger3"), ("ring", "finger4"), ("pinky", "finger5"))


def retarget_map():
    """The library's 52 weighted bones and `root` on the human's skeleton (its toes, face and
    metacarpals left at rest relative to their parents):

    - The trunk by height: `pelvis` -> `root` (MPFB's hips), `spine_01`-`03` -> `spine04`, `spine02`,
      `spine01` (MPFB has five), `neck_01` -> `neck01` (of three), `Head` -> `head`; the bones
      between (`spine05`, `spine03`, `neck02`, `neck03`) take a share of the next mapped bone's
      rotation, so the bend spreads over the chain.
    - The limbs on each one's first segment: MPFB splits the upper and lower arm and leg in two (the
      second follows the first), and the forearm's second (`lowerarm02`) takes half the wrist's
      twist, so a turned hand twists the forearm along its length.
    - The rest correction poses the A-pose into the library's T-pose: the upper and lower arms, the
      hands (their palms too), every finger bone and the legs and feet swung along the library's
      segments; the trunk, clavicles and neck stand the same in both rests, so they aren't.
    - `ball` (the library's toes) has no MPFB counterpart: five toes, no bone over them."""
    bones = {
        "root": GROUND,
        "pelvis": "root",
        "spine_01": "spine04",
        "spine_02": "spine02",
        "spine_03": "spine01",
        "neck_01": "neck01",
        "Head": "head",
    }
    shares = {
        "spine05": ("spine04", 0.5, False),
        "spine03": ("spine02", 0.5, False),
        "neck02": ("head", 1 / 3, False),
        "neck03": ("head", 1 / 2, False),
    }
    align, across = [], {}
    for s, t in SIDES:
        bones.update(
            {
                f"clavicle_{s}": f"clavicle.{t}",
                f"upperarm_{s}": f"upperarm01.{t}",
                f"lowerarm_{s}": f"lowerarm01.{t}",
                f"hand_{s}": f"wrist.{t}",
                f"thigh_{s}": f"upperleg01.{t}",
                f"calf_{s}": f"lowerleg01.{t}",
                f"foot_{s}": f"foot.{t}",
            }
        )
        shares[f"lowerarm02.{t}"] = (f"wrist.{t}", 0.5, True)
        align += [
            (f"upperarm01.{t}", f"lowerarm01.{t}", f"upperarm_{s}", f"lowerarm_{s}"),
            (f"lowerarm01.{t}", f"wrist.{t}", f"lowerarm_{s}", f"hand_{s}"),
            (f"wrist.{t}", f"finger3-1.{t}", f"hand_{s}", f"middle_01_{s}"),
            (f"upperleg01.{t}", f"lowerleg01.{t}", f"thigh_{s}", f"calf_{s}"),
            (f"lowerleg01.{t}", f"foot.{t}", f"calf_{s}", f"foot_{s}"),
            (f"foot.{t}", f"toe3-1.{t}", f"foot_{s}", f"ball_{s}"),
        ]
        across[f"wrist.{t}"] = ((f"finger2-1.{t}", f"finger5-1.{t}"), (f"index_01_{s}", f"pinky_01_{s}"))
        for source, target in FINGERS:
            for i in (1, 2, 3):
                bones[f"{source}_0{i}_{s}"] = f"{target}-{i}.{t}"
                align.append(
                    (
                        f"{target}-{i}.{t}",
                        f"{target}-{i + 1}.{t}" if i < 3 else None,
                        f"{source}_0{i}_{s}",
                        f"{source}_0{i + 1}_{s}" if i < 3 else f"{source}_04_leaf_{s}",
                    )
                )
    return retarget.RetargetMap(
        bones=bones, root=("root", GROUND), hips=("pelvis", "root"), align=align, across=across, shares=shares
    )


def import_glb(path):
    """The GLB's objects, imported as the engine reads it (rest from the nodes), and the actions it
    brought"""
    objects, actions = set(bpy.data.objects), set(bpy.data.actions)
    bpy.ops.import_scene.gltf(filepath=path, guess_original_bind_pose=False, import_scene_as_collection=False)
    new = [o for o in bpy.data.objects if o not in objects]
    armature = next(o for o in new if o.type == "ARMATURE")
    if armature.animation_data:
        armature.animation_data.action = None
        for track in list(armature.animation_data.nla_tracks):
            armature.animation_data.nla_tracks.remove(track)
    return armature, [o for o in new if o.type == "MESH"], [a for a in bpy.data.actions if a not in actions]


# The clips' check: a foot counts as planted while the library's moves under PLANTED m/s
PLANTED = 0.15
# The renders: a clip's frame each, the human beside Quaternius' mannequin
GAP_RENDER_POSES = (
    ("Walk_Start_Fwd", 16),
    ("Walk_Stop_L", 10),
    ("Walk_Stop_R", 16),
    ("Jog_Start_Fwd", 24),
    ("Jog_Stop_R", 12),
    ("Jog_Pivot_L", 40),
    ("Walk_Start_90_R", 16),
    ("Crouch_Turn180_L", 28),
    ("Jump_Start_Running", 18),
    ("Tumble_Loop", 30),
    ("GetUp_Front", 14),
    ("Pistol_Draw", 14),
    ("Pistol_Holster", 12),
    ("Idle_Carry_Loop", 30),
    ("PickUp_Carry", 23),
    ("PickUp_Carry", 40),
    ("PickUp_Lantern", 25),
)
RIFLE_RENDER_POSES = (
    ("Rifle_Idle_Loop", 0),
    ("Rifle_Shoot", 4),
    ("Rifle_Reload", 16),
    ("Rifle_Aim_Up", 0),
    ("Rifle_Draw", 12),
    ("Rifle_Draw", 28),
)
RENDER_POSES = (
    ("Idle_Loop", 0),
    ("Walk_Fwd_Loop", 10),
    ("Jog_Fwd_Loop", 7),
    ("Crouch_Fwd_Loop", 15),
    ("Pistol_Idle_Loop", 10),
    ("Interact", 30),
    ("Roll", 22),
    ("Hit_Knockback", 12),
)


class FeetCheck:
    """Each clip's feet against the library's: the ankle's height off its rest against the library's
    (scaled), and how far a foot slides while the library's is planted"""

    def __init__(self, rig):
        self.rig, self.report, self.clip = rig, {}, None
        self.pairs = [(f"foot_{s}", f"foot.{t}") for s, t in SIDES]

    def start(self, clip):
        self.clip, self.previous = clip, None
        self.height, self.slide, self.planted = 0.0, 0.0, 0

    def on_frame(self, frame, source_pose, posed):
        rig = self.rig
        now = []
        for source, target in self.pairs:
            s = (rig.to_target @ source_pose[source]).translation
            t = posed[target].translation
            s_rest = rig.source_rest[source].translation
            t_rest = rig.rest[target].translation
            self.height = max(self.height, abs((t.z - t_rest.z) - (s.z - s_rest.z) * rig.scale))
            now.append((s, t))
        if self.previous:
            for (s, t), (s0, t0) in zip(now, self.previous):
                if (s - s0).xy.length * 30 < PLANTED:
                    self.planted += 1
                    self.slide = max(self.slide, (t - t0).xy.length * 30)
        self.previous = now

    def finish(self):
        self.report[self.clip] = {"ankleHeightMm": round(self.height * 1000, 1), "plantedSlideMs": round(self.slide, 3)}
        return self.report[self.clip]


def build_clips(armature, mesh, rifle_only=False):
    """The clip sets, each retargeted from its source GLB into its own clip GLB (`rifle_only`: the
    rifle's alone, the others' GLBs left as they are)"""
    sets = [
        (LIBRARY_GLB, CLIPS_GLB, "report.json", RENDER_POSES, None),
        (GAP_GLB, GAP_CLIPS_GLB, "gapReport.json", GAP_RENDER_POSES, None),
        (RIFLE_GLB, RIFLE_CLIPS_GLB, "rifleReport.json", RIFLE_RENDER_POSES, measure_rifle_back),
    ]
    for source_glb, output, report, poses, measure in sets[2:] if rifle_only else sets:
        build_clip_set(armature, mesh, source_glb, output, report, poses, measure)


def rig_socket(socket):
    """A rig JSON socket's offset in its bone's space, as the engine composes it (gapClips.py's
    `socket_matrix`: the position, then three's Euler XYZ in degrees)"""
    p, r = socket.get("position", {}), socket.get("rotation", {})
    rotation = Matrix.Identity(4)
    for axis in ("X", "Y", "Z"):
        rotation = rotation @ Matrix.Rotation(math.radians(r.get(axis.lower(), 0.0)), 4, axis)
    return Matrix.Translation(Vector([p.get(a, 0.0) for a in "xyz"])) @ rotation


def measure_rifle_back(armature, baked):
    """The human's `rifleBack` from its retargeted draw and holster: where its right hand's `weaponR`
    holds the rifle at each grip (RIFLE_GRIPS), on its `SPINE_3` bone, printed as rig JSON"""
    with open(RIG_JSON, encoding="utf-8") as file:
        rig = json.load(file)
    hand, spine = rig["roles"]["RIGHT_HAND"], rig["roles"]["SPINE_3"]
    weapon = rig_socket(rig["sockets"]["weaponR"])
    data = armature.animation_data or armature.animation_data_create()
    scene = bpy.context.scene
    for name, grip in RIFLE_GRIPS.items():
        action = baked[name]
        data.action = action
        if action.slots:
            data.action_slot = action.slots[0]
        frame = round(action.frame_range[0]) + grip
        scene.frame_set(frame)
        scene.frame_set(frame)
        bones = armature.pose.bones
        offset = bones[spine].matrix.inverted() @ bones[hand].matrix @ weapon
        position, rotation, _ = offset.decompose()
        # Three's Euler XYZ (Rx Ry Rz) is Blender's order "ZYX"
        euler = rotation.to_matrix().to_euler("ZYX")
        socket = {
            "role": "SPINE_3",
            "position": {a: round(position[i], 4) for i, a in enumerate("xyz")},
            "rotation": {a: round(math.degrees(euler[i]), 1) for i, a in enumerate("xyz")},
        }
        progress(f"rifleBack from {name} at frame {grip}: {json.dumps(socket)}")
    data.action = None


def build_clip_set(armature, mesh, source_glb, output, report_name, poses, measure=None):
    for modifier in mesh.modifiers:  # the bake reads poses only
        modifier.show_viewport = False
    source, source_meshes, actions = import_glb(source_glb)
    source.name = "Library"
    for obj in source_meshes:
        bpy.data.objects.remove(obj)
    rig = retarget.Retarget(source, armature, retarget_map())
    label = os.path.basename(output)
    progress(f"{label}: {len(actions)} clips, the hips scale {rig.scale:.4f}, {len(rig.keyed)} bones keyed")
    check = FeetCheck(rig)
    baked = []
    for action in actions:
        start, end = (round(f) for f in action.frame_range)
        check.start(action.name)
        baked.append(rig.bake(action, f"{action.name}.mpfb", range(start, end + 1), check.on_frame))
        result = check.finish()
        progress(f"{action.name}: {end - start + 1} frames, ankle {result['ankleHeightMm']} mm, slide {result['plantedSlideMs']} m/s")
    if measure:
        measure(armature, {a.name[:-5]: a for a in baked})
    for modifier in mesh.modifiers:
        modifier.show_viewport = True
    if RENDERS:
        with open(os.path.join(RENDERS, report_name), "w", encoding="utf-8") as file:
            json.dump(check.report, file, indent=1)
        render_clips(armature, mesh, source, {a.name: a for a in actions}, {a.name[:-5]: a for a in baked}, poses)
    # The library's actions out, the baked ones under their names: the exporter takes every action
    # the armature can play
    for action in actions:
        bpy.data.actions.remove(action)
    bpy.data.objects.remove(source)
    for action in baked:
        action.name = action.name[:-5]
    data = armature.animation_data
    data.action = baked[0]
    armature.location = (0, 0, 0)
    select_only([armature])
    export_glb(output, animations=True)
    progress(f"{label}: {len(baked)} clips, {os.path.getsize(output) / 1e6:.2f} MB -> {output}")
    # The next set's export takes every action the armature can play: this set's go
    data.action = None
    for action in baked:
        bpy.data.actions.remove(action)


def render_clips(armature, mesh, source, library_actions, baked_actions, poses):
    """`poses`' frames: Quaternius' mannequin playing the library's clip (left) and the human
    playing its retargeted one (right), 1 m apart, into RENDERS/clip_<clip>_<frame>.png"""
    scene = bpy.context.scene
    reference, _, brought = import_glb(UAL_MANNEQUIN_GLB)
    for action in brought:
        bpy.data.actions.remove(action)
    reference.location.x, armature.location.x = -0.5, 0.5
    set_up_workbench(scene, 1000, 800)
    camera = bpy.data.objects.new("ClipCamera", bpy.data.cameras.new("ClipCamera"))
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = 3
    scene.collection.objects.link(camera)
    scene.camera = camera
    for clip, frame in poses:
        for rig, action in ((reference, library_actions[clip]), (armature, baked_actions[clip])):
            for bone in rig.pose.bones:
                bone.matrix_basis = Matrix()
            data = rig.animation_data or rig.animation_data_create()
            data.action = action
            data.action_slot = action.slots[0]
        scene.frame_set(frame)
        middle = (
            reference.matrix_world @ reference.pose.bones["pelvis"].head
            + armature.matrix_world @ armature.pose.bones["root"].head
        ) / 2
        middle.z = max(middle.z, 0.6)
        camera.location = middle + Vector((0.55, -1, 0.15)).normalized() * 6
        camera.rotation_euler = (middle - camera.location).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = os.path.join(RENDERS, f"clip_{clip}_{frame}.png")
        bpy.ops.render.render(write_still=True)
    for rig in (reference, armature):
        rig.animation_data.action = None
    bpy.data.objects.remove(camera)
    for obj in [reference] + list(reference.children):
        bpy.data.objects.remove(obj)
    progress(f"clips: renders in {RENDERS}")


human_armature, human_mesh = make_human()
if not ONLY or "human" in ONLY:
    build_human(human_armature, human_mesh)
if not ONLY or "clips" in ONLY:
    build_clips(human_armature, human_mesh)
elif "rifleClips" in ONLY:
    build_clips(human_armature, human_mesh, rifle_only=True)
