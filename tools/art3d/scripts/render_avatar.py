"""Procedural stylised avatar (original model, no third-party mesh) rendered in 8 directions.
Run: blender -b -P render_avatar.py -- <outdir> [--quick] [--anims idle,walk,sit,type] [--dirs S,SE,...]
loose washed-black trousers, silver watch on the LEFT wrist, optional thin bracelet and ring.
Output: <outdir>/<anim>_<dir>_<frame>.png (linear 16-bit RGBA, neutral three-point lighting; the game tints it with the local light) + avatar_meta.json"""
import bpy, os, sys, math, json, mathutils
argv = sys.argv[sys.argv.index("--") + 1:]; OUT = argv[0]; QUICK = "--quick" in argv
ANIMS = argv[argv.index("--anims") + 1].split(",") if "--anims" in argv else ["idle", "walk", "sit", "type", "interact"]
DIRS = argv[argv.index("--dirs") + 1].split(",") if "--dirs" in argv else ["S", "SW", "W", "NW", "N", "NE", "E", "SE"]
VEC = {"S": (0, 1), "SW": (-1, 1), "W": (-1, 0), "NW": (-1, -1), "N": (0, -1), "NE": (1, -1), "E": (1, 0), "SE": (1, 1)}   # game (dx, dy)
FW, FH, CELL = 180, 238, 160; PXM = CELL / math.sqrt(2); SS = 1 if QUICK else 3; K = 0.25
bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene; sc.render.engine = "CYCLES"
pr = bpy.context.preferences.addons["cycles"].preferences; pr.compute_device_type = "OPTIX"; pr.get_devices()
for d in pr.devices: d.use = d.type != "CPU"
sc.cycles.device = "GPU"; sc.cycles.samples = 24 if QUICK else 96; sc.cycles.use_denoising = True; sc.cycles.denoiser = "OPENIMAGEDENOISE"
sc.render.film_transparent = True; sc.view_settings.view_transform = "Raw"; sc.view_settings.look = "None"
sc.render.image_settings.file_format = "PNG"; sc.render.image_settings.color_mode = "RGBA"; sc.render.image_settings.color_depth = "16"
sc.render.resolution_x, sc.render.resolution_y = FW * SS, FH * SS
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from avatar_model import Avatar
AV = Avatar(sc, K); root = AV.root
def pose(anim, f):
    if anim in ("idle", "walk", "interact"): AV.pose(anim, f)
    else: AV.seat_pose(1.0, 0.48, 0.42, 0.84, f if anim == "type" else None)   # sheet fallback only; the room uses the in-scene seated renders
FRAMES = {"idle": 4, "walk": 8, "sit": 1, "type": 4, "interact": 4}
# neutral lighting: soft key from the camera side, cool rim from behind, low white ambient
w = bpy.data.worlds.new("w"); w.use_nodes = True; sc.world = w; w.node_tree.nodes["Background"].inputs[0].default_value = (0.7, 0.75, 0.8, 1); w.node_tree.nodes["Background"].inputs[1].default_value = 0.5 * K
def sun(name, rot, e, col):
    ld = bpy.data.lights.new(name, "SUN"); ld.energy = e * K; ld.color = col; ld.angle = math.radians(18); o = bpy.data.objects.new(name, ld); sc.collection.objects.link(o); o.rotation_euler = rot
sun("key", (math.radians(55), 0, math.radians(35)), 3.2, (1, 0.97, 0.92)); sun("rim", (math.radians(110), 0, math.radians(215)), 2.0, (0.75, 0.9, 1.0))
cd = bpy.data.cameras.new("c"); cd.type = "ORTHO"; cd.ortho_scale = max(FW, FH) / PXM; cam = bpy.data.objects.new("c", cd); sc.collection.objects.link(cam); sc.camera = cam
el = math.radians(30); tgt = mathutils.Vector((0, 0, 0.85)); cam.location = tgt + mathutils.Vector((math.cos(el) * 0.7071, math.cos(el) * 0.7071, math.sin(el))) * 30
te = bpy.data.objects.new("t", None); te.location = tgt; sc.collection.objects.link(te); tc = cam.constraints.new("TRACK_TO"); tc.target = te; tc.track_axis = "TRACK_NEGATIVE_Z"; tc.up_axis = "UP_Y"
os.makedirs(OUT, exist_ok=True)
for anim in ANIMS:
    for dname in DIRS:
        dx, dy = VEC[dname]; root.rotation_euler = (0, 0, math.atan2(dy, -dx))
        for f in range(FRAMES[anim]):
            pose(anim, f); bpy.context.view_layer.update(); sc.render.filepath = os.path.join(OUT, f"{anim}_{dname}_{f}.png"); bpy.ops.render.render(write_still=True)
json.dump({"frame": [FW, FH], "ss": SS, "exposureK": K, "feetRow": round(FH / 2 + 0.85 * 0.61237 * CELL), "cell": CELL, "frames": {a: FRAMES[a] for a in ANIMS}, "dirs": DIRS}, open(os.path.join(OUT, "avatar_meta.json"), "w"), indent=1)
print("AVATAR_DONE")
