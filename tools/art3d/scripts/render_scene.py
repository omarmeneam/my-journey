"""Blender (headless) renderer for the pre-rendered 2.5D world.
Run:  blender -b -P render_scene.py -- <layout.json> <outdir> [--quick] [--only id,id] [--shell-only] [--no-seat]
Output (linear 16-bit PNG, alpha = coverage, one set per light group):
  <outdir>/<pass>/shell.png, <outdir>/<pass>/<propId>.png, <outdir>/meta.json
Occlusion between props is baked: while one prop renders, every other base prop is a holdout (alpha 0 where it is in front),
so the runtime draw order between props cannot be wrong; only the avatar is sorted at runtime. Props flagged "movable" (the chair)
are not holdouts, because they move in the seated sequence. Each sprite carries a layer: floor (flat things on the floor: always
under the avatar), object (depth-sorted), overhead. The seated sequence (chair + avatar together, game.seatSeq) is rendered in the lit room.
Light groups (passes): world, window, lamp, screens, signal. The game/finisher sums them with per-state weights.
Coordinates: game (x,y,z) -> Blender (X=y, Y=x, Z=z); camera is true 2:1 dimetric (elevation 30 deg, yaw 45 deg)."""
import bpy, os, sys, json, math, mathutils, random
from bpy_extras.object_utils import world_to_camera_view
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import workstation as WS
from avatar_model import Avatar

argv = sys.argv[sys.argv.index("--") + 1:]
LAYOUT, OUT = argv[0], argv[1]
QUICK = "--quick" in argv
ONLY = argv[argv.index("--only") + 1].split(",") if "--only" in argv else None
SHELL_ONLY = "--shell-only" in argv
L = json.load(open(LAYOUT, encoding="utf-8"))
# --stage N: also build the workstation upgrades of stages 2..N and render ONLY those sprites (the base room is untouched)
STAGE = int(argv[argv.index("--stage") + 1]) if "--stage" in argv else 0
STAGE_IDS = {}
if STAGE:
    for k in range(2, STAGE + 1):
        st = L.get("stages", {}).get(str(k), {})
        for key in ("props", "scripted", "primitives", "cables", "extraLights"):
            for e in st.get(key, []):
                e = dict(e); e["stage"] = k; L.setdefault(key, []).append(e); STAGE_IDS[e.get("group", e["id"])] = k
    ONLY = [i for i, k in STAGE_IDS.items() if k == STAGE]
SRC = r"C:\Journey\My Journey Data\art-src"
PH = os.path.join(SRC, "polyhaven")
SS = 1 if QUICK else 2                      # supersampling factor (area-downsampled by the finisher)
SAMPLES = 24 if QUICK else 72
K = 0.25                                    # global exposure scale: finisher multiplies by 1/K (keeps highlights below 1.0 in the PNG)
PASSES = ["world", "window", "lamp", "screens", "spill", "signal"]   # "spill": the soft light the monitors throw on the room, weighted separately from the brightness of the screen faces (V2.1)
G2B = lambda x, y, z: (y, x, z)
FACE = {"S": 90, "N": -90, "E": 180, "W": 0}

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
prefs.compute_device_type = "OPTIX"; prefs.get_devices()
for d in prefs.devices: d.use = d.type != "CPU"
scene.cycles.device = "GPU"; scene.cycles.samples = SAMPLES
scene.cycles.use_denoising = True; scene.cycles.denoiser = "OPENIMAGEDENOISE"
scene.cycles.max_bounces = 7; scene.cycles.diffuse_bounces = 4; scene.cycles.glossy_bounces = 4
scene.cycles.sample_clamp_indirect = 8
scene.render.film_transparent = True
scene.view_settings.view_transform = "Raw"; scene.view_settings.look = "None"
scene.render.image_settings.file_format = "PNG"; scene.render.image_settings.color_mode = "RGBA"; scene.render.image_settings.color_depth = "16"
W, H, CELL = L["frame"]["width"], L["frame"]["height"], L["room"]["cellPx"]
PXM = CELL / math.sqrt(2)                   # horizontal pixels per metre along a grid axis
scene.render.resolution_x, scene.render.resolution_y = W * SS, H * SS
scene.render.resolution_percentage = 100

# ---------------------------------------------------------------- materials
# NOTE: transform_apply(scale=True) also applies location and rotation (their defaults are True), so a wall plane's object-space
# normal is horizontal: BOX projection then reads its UVs through a side face and the picture collapses to one colour.
# Only the PBR materials (object coordinates, triplanar) use BOX; UV-mapped pictures (rug, board, clock, poster, screens, photo)
# use FLAT (V2-R2 finding: the board, clock, poster and monitor contents had collapsed to one colour).
def img_node(nt, path, cs="sRGB", box=False):
    n = nt.nodes.new("ShaderNodeTexImage"); n.image = bpy.data.images.load(path); n.image.colorspace_settings.name = cs; n.extension = "REPEAT"
    n.projection = "BOX" if box else "FLAT"; n.projection_blend = 0.15; return n
def pbr(name, folder, scale=1.0, tint=(1, 1, 1), rough=None):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial"); bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    co = nt.nodes.new("ShaderNodeTexCoord"); mp = nt.nodes.new("ShaderNodeMapping"); mp.inputs["Scale"].default_value = (scale, scale, scale)
    nt.links.new(co.outputs["Object"], mp.inputs["Vector"])
    base = os.path.join(PH, "textures", folder); fs = os.listdir(base)
    f = lambda tag: os.path.join(base, [x for x in fs if tag in x][0])
    d = img_node(nt, f("_diff_"), box=True); a = img_node(nt, f("_arm_"), "Non-Color", box=True); n = img_node(nt, f("_nor_gl_"), "Non-Color", box=True)
    for t in (d, a, n): nt.links.new(mp.outputs["Vector"], t.inputs["Vector"])
    mix = nt.nodes.new("ShaderNodeMix"); mix.data_type = "RGBA"; mix.blend_type = "MULTIPLY"; mix.inputs[0].default_value = 1.0; mix.inputs[7].default_value = (*tint, 1)
    nt.links.new(d.outputs["Color"], mix.inputs[6]); nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])
    sep = nt.nodes.new("ShaderNodeSeparateColor"); nt.links.new(a.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"]); nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])
    nm = nt.nodes.new("ShaderNodeNormalMap"); nt.links.new(n.outputs["Color"], nm.inputs["Color"]); nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"]); return m
def plain(name, col, rough=0.6, metal=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True; b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*col, 1); b.inputs["Roughness"].default_value = rough; b.inputs["Metallic"].default_value = metal; return m
EMIT = {}   # group -> list of (node, base strength)
def emissive(name, col, strength, group, tex=None):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial"); em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = (*col, 1); em.inputs["Strength"].default_value = strength * K
    if tex:
        t = img_node(nt, tex); nt.links.new(t.outputs["Color"], em.inputs["Color"])
    nt.links.new(em.outputs["Emission"], out.inputs["Surface"]); EMIT.setdefault(group, []).append((em, strength * K)); return m

# ---------------------------------------------------------------- geometry helpers
def box(name, x0, x1, y0, y1, z0, z1, mat):
    (bx0, by0, bz0), (bx1, by1, bz1) = G2B(x0, y0, z0), G2B(x1, y1, z1)
    bpy.ops.mesh.primitive_cube_add(); o = bpy.context.object; o.name = name
    o.location = ((bx0 + bx1) / 2, (by0 + by1) / 2, (bz0 + bz1) / 2); o.scale = (abs(bx1 - bx0) / 2, abs(by1 - by0) / 2, abs(bz1 - bz0) / 2)
    bpy.ops.object.transform_apply(scale=True); o.data.materials.append(mat); return o
def plane(name, center, size, rot, mat):  # size (w,h) in local axes, rot euler in Blender coords
    bpy.ops.mesh.primitive_plane_add(); o = bpy.context.object; o.name = name; o.scale = (size[0] / 2, size[1] / 2, 1); o.location = center; o.rotation_euler = rot
    bpy.ops.object.transform_apply(scale=True); o.data.materials.append(mat); return o

RX, RY = L["room"]["size"]; WH = L["room"]["wallHeight"]
SHELL = []; PROPS = {}; LIGHTS = {}   # LIGHTS: group -> list of (light data, base energy)
mat_floor = pbr("floor", "concrete_floor_worn_001", 0.55, (0.55, 0.62, 0.66))
_r = [n for n in mat_floor.node_tree.nodes if n.type == "BSDF_PRINCIPLED"][0]; _m = mat_floor.node_tree.nodes.new("ShaderNodeMath"); _m.operation = "MULTIPLY"; _m.inputs[1].default_value = L.get("floorRough", 1.0)   # V2-R: matte concrete (0.55 mirrored the screens into blown-out patches)
_l = [l for l in mat_floor.node_tree.links if l.to_socket == _r.inputs["Roughness"]][0]; mat_floor.node_tree.links.new(_l.from_socket, _m.inputs[0]); mat_floor.node_tree.links.new(_m.outputs[0], _r.inputs["Roughness"])
mat_brick = pbr("brick", "dark_brick_wall", 0.5, (0.62, 0.72, 0.78))
mat_metal = pbr("metalwall", "factory_wall", 0.45, (0.55, 0.65, 0.7))
mat_wood = pbr("wood", "dark_wooden_planks", 0.7, (0.9, 0.78, 0.65))
mat_frame = plain("frame", (0.03, 0.035, 0.04), 0.5, 0.8)
SHELL.append(box("floor", 0, RX, 0, RY, -0.3, 0, mat_floor))
if L.get("woodPatch"): SHELL.append(box("woodpatch", *L["woodPatch"], 0, 0.035, mat_wood))
win = L["window"]; wx0, wx1 = win["x"]; wz0, wz1 = win["z"]; T = 0.25
# back wall (y=0 plane) built around the window hole, left wall (x=0 plane) solid
SHELL += [box("wb_left", 0, wx0, -T, 0, 0, WH, mat_brick), box("wb_right", wx1, RX, -T, 0, 0, WH, mat_brick),
          box("wb_below", wx0, wx1, -T, 0, 0, wz0, mat_brick), box("wb_above", wx0, wx1, -T, 0, wz1, WH, mat_brick),
          box("wl", -T, 0, -T, RY, 0, WH, mat_metal), box("ceilcap", -T, RX, -T, 0, WH, WH + 0.2, mat_frame)]
for n, (a, b, c, d) in {"f_bot": (wx0, wx1, wz0 - 0.05, wz0), "f_top": (wx0, wx1, wz1, wz1 + 0.05), "f_l": (wx0 - 0.05, wx0, wz0, wz1), "f_r": (wx1, wx1 + 0.05, wz0, wz1)}.items():
    SHELL.append(box(n, a, b, -0.12, 0.04, c, d, mat_frame))
SHELL.append(box("mullion", (wx0 + wx1) / 2 - 0.03, (wx0 + wx1) / 2 + 0.03, -0.1, 0.02, wz0, wz1, mat_frame))
SHELL.append(box("sill", wx0 - 0.1, wx1 + 0.1, -0.02, 0.18, wz0 - 0.07, wz0, mat_metal))
# city backdrop seen through the window: emissive plane with bokeh-like light spots
bm = bpy.data.materials.new("city"); bm.use_nodes = True; nt = bm.node_tree; nt.nodes.clear()
out = nt.nodes.new("ShaderNodeOutputMaterial"); em = nt.nodes.new("ShaderNodeEmission"); vor = nt.nodes.new("ShaderNodeTexVoronoi"); co = nt.nodes.new("ShaderNodeTexCoord")
ramp = nt.nodes.new("ShaderNodeValToRGB"); grad = nt.nodes.new("ShaderNodeTexGradient"); mixc = nt.nodes.new("ShaderNodeMix"); mixc.data_type = "RGBA"; mixc.blend_type = "ADD"; mixc.inputs[0].default_value = 1
vor.inputs["Scale"].default_value = 26; vor.feature = "F1"; vor.distance = "EUCLIDEAN"
ramp.color_ramp.elements[0].position = 0.0; ramp.color_ramp.elements[0].color = (1, 0.8, 0.5, 1); ramp.color_ramp.elements[1].position = 0.10; ramp.color_ramp.elements[1].color = (0, 0, 0, 1)
nt.links.new(co.outputs["Object"], vor.inputs["Vector"]); nt.links.new(vor.outputs["Distance"], ramp.T if False else ramp.inputs["Fac"])
nt.links.new(co.outputs["Object"], grad.inputs["Vector"])
mixc.inputs[7].default_value = (0.02, 0.07, 0.09, 1)
nt.links.new(ramp.outputs["Color"], mixc.inputs[6]); nt.links.new(mixc.outputs[2], em.inputs["Color"]); em.inputs["Strength"].default_value = 2.2 * K
nt.links.new(em.outputs["Emission"], out.inputs["Surface"]); EMIT.setdefault("window", []).append((em, 2.2 * K))
bd = plane("city", G2B((wx0 + wx1) / 2 - 1.6, -1.6, 0.55), (3.6, 2.4), (math.radians(90), 0, math.radians(90)), bm); SHELL.append(bd)

# ---------------------------------------------------------------- props
def import_model(mid):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(PH, "models", mid, mid + "_1k.gltf"))
    return [o for o in bpy.data.objects if o not in before]
for p in L["props"]:
    objs = import_model(p["model"])
    root = bpy.data.objects.new("prop_" + p["id"], None); scene.collection.objects.link(root)
    for o in objs:
        if o.parent is None or o.parent not in objs: o.parent = root
    s = p.get("scale", 1.0); root.scale = (s, s, s)
    root.rotation_euler = (0, 0, math.radians(FACE[p["facing"]] + p.get("rotate", 0)))
    root.location = G2B(*p["pos"])
    bpy.context.view_layer.update()
    pts = [(o.matrix_world @ mathutils.Vector(c)) for o in objs if o.type == "MESH" for c in o.bound_box]
    tgt_b = G2B(*p["pos"]); root.location.x += tgt_b[0] - (min(v.x for v in pts) + max(v.x for v in pts)) / 2; root.location.y += tgt_b[1] - (min(v.y for v in pts) + max(v.y for v in pts)) / 2
    if not p.get("overhead"): root.location.z += p["pos"][2] - min(v.z for v in pts)
    if p.get("tint"):
        for mt in {sl.material for o in objs if o.type == "MESH" for sl in o.material_slots if sl.material}:
            if not mt.use_nodes: continue
            for nd in [n for n in mt.node_tree.nodes if n.type == "BSDF_PRINCIPLED"]:
                inp = nd.inputs["Base Color"]; mx = mt.node_tree.nodes.new("ShaderNodeMix"); mx.data_type = "RGBA"; mx.blend_type = "MULTIPLY"; mx.inputs[0].default_value = 1.0
                mx.inputs[7].default_value = (p["tint"], p["tint"], p["tint"], 1)
                if inp.links: mt.node_tree.links.new(inp.links[0].from_socket, mx.inputs[6]); mt.node_tree.links.new(mx.outputs[2], inp)
                else: mx.inputs[6].default_value = inp.default_value; mt.node_tree.links.new(mx.outputs[2], inp)
    PROPS[p["id"]] = {"root": root, "meshes": [o for o in objs if o.type == "MESH"], "def": p}
    sc = p.get("screen")
    if sc:
        c, sz = sc["center"], sc["size"]
        mat = emissive("scr_" + p["id"], (1, 1, 1), sc.get("gain", 0.5), "screens", tex=os.path.join(SRC, "generated", sc["tex"] + ".png"))
        scr = plane("screen_" + p["id"], (c[0], c[1] - 0.004, c[2]), (sz[0], sz[1]), (math.radians(90), 0, 0), mat); scr.parent = root
        PROPS[p["id"]]["meshes"].append(scr)
        ll = bpy.data.lights.new("scrlight_" + p["id"], "AREA"); ll.shape = "RECTANGLE"; ll.size, ll.size_y = sz[0] * 1.1, sz[1] * 1.1
        ll.color = (0.55, 0.75, 1.0); ll.energy = 45 * K * p.get("scale", 1); lo = bpy.data.objects.new("scrlight_" + p["id"], ll); scene.collection.objects.link(lo)
        lo.parent = root; lo.location = (c[0], c[1] - 0.05, c[2]); lo.rotation_euler = (math.radians(90) + math.pi, 0, 0)  # faces -Y local (toward the viewer of the screen)
        LIGHTS.setdefault("screens", []).append((ll, ll.energy))

# ---------------------------------------------------------------- scripted clutter (primitives, cables, notes)
rnd = random.Random(7)
# scatter: deterministic random placement of small clutter inside rectangles (desk tops, floor patches)
for si, sd in enumerate(L.get("scatter", [])):
    r_ = random.Random(sd.get("seed", si))
    for i in range(sd["count"]):
        x0, x1, y0, y1 = sd["area"]; pos = [r_.uniform(x0, x1), r_.uniform(y0, y1), sd["z"] + (i * 0.0007 if sd["kind"] == "paper" else 0)]   # stacked sheets never share a plane
        L.setdefault("primitives", []).append({"id": f"sc{si}_{i}", "kind": sd["kind"], "pos": pos, "rot": r_.uniform(0, 360), "color": r_.choice(sd["colors"]), "n": r_.randint(2, 5), "group": sd.get("group", f"scatter{si}"), "layer": sd.get("layer"), **({"size": sd["size"]} if sd.get("size") else {})})
GROUP_PTS = {}
KIT_MATS = {}
def prim_mat(col, rough=0.5, metal=0.0): return plain("pm", col, rough, metal)
def new_prop(pid, meshes, p):
    root = bpy.data.objects.new("prop_" + pid, None); scene.collection.objects.link(root)
    for o in meshes: o.parent = root
    PROPS[pid] = {"root": root, "meshes": meshes, "def": p}; return root
for q in L.get("primitives", []):
    x, y, z = q["pos"]; k = q["kind"]; col = tuple(q.get("color", [0.6, 0.6, 0.6])); rot = math.radians(q.get("rot", 0))
    if k in ("can", "mug"):
        r, h = (0.033, 0.12) if k == "can" else (0.04, 0.09)
        bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=h, vertices=20); o = bpy.context.object; o.location = G2B(x, y, z + h / 2); o.data.materials.append(prim_mat(col, 0.35, 0.6 if k == "can" else 0))
        ms = [o]
        if k == "mug":
            bpy.ops.mesh.primitive_torus_add(major_radius=0.028, minor_radius=0.007); t = bpy.context.object; t.rotation_euler = (math.radians(90), 0, 0); t.location = G2B(x + 0.05, y, z + h / 2); t.data.materials.append(o.data.materials[0]); ms.append(t)
    elif k == "paper":
        w_, d_ = q.get("size", [0.21, 0.297]); bpy.ops.mesh.primitive_cube_add(); o = bpy.context.object; o.scale = (d_ / 2, w_ / 2, 0.0012); o.location = G2B(x, y, z + 0.0012); o.rotation_euler = (0, 0, rot)
        o.data.materials.append(prim_mat(col, 0.9)); bpy.ops.object.transform_apply(scale=True); ms = [o]
    elif k == "bookstack":
        ms = []; zz = z
        for bi in range(q.get("n", 3)):
            bw, bd, bh = rnd.uniform(0.17, 0.24), rnd.uniform(0.24, 0.31), rnd.uniform(0.025, 0.05)
            bpy.ops.mesh.primitive_cube_add(); o = bpy.context.object; o.scale = (bd / 2, bw / 2, bh / 2); o.location = G2B(x + rnd.uniform(-0.015, 0.015), y + rnd.uniform(-0.015, 0.015), zz + bh / 2)
            o.rotation_euler = (0, 0, rot + rnd.uniform(-0.2, 0.2)); bpy.ops.object.transform_apply(scale=True)
            cc = [rnd.choice([0.08, 0.12, 0.3, 0.5, 0.65]) for _ in range(3)]; o.data.materials.append(prim_mat(tuple(c * 0.8 for c in cc), 0.8)); ms.append(o); zz += bh
    elif k == "note":  # wall-mounted sticky note on the y=0 wall
        bpy.ops.mesh.primitive_cube_add(); o = bpy.context.object; o.scale = (0.038, 0.002, 0.038); o.location = G2B(x, y, z); o.rotation_euler = (0, 0, math.radians(q.get("rot", 0)))
        bpy.ops.object.transform_apply(scale=True); o.data.materials.append(prim_mat(col, 0.9)); ms = [o]
    elif k == "poster":
        bpy.ops.mesh.primitive_plane_add(); o = bpy.context.object; o.scale = (q["size"][0] / 2, q["size"][1] / 2, 1); o.location = G2B(x, y, z); o.rotation_euler = (math.radians(90), 0, math.radians(q.get("rot", 0)))
        bpy.ops.object.transform_apply(scale=True); m = bpy.data.materials.new("poster"); m.use_nodes = True; b = m.node_tree.nodes["Principled BSDF"]; t = img_node(m.node_tree, os.path.join(SRC, "generated", q["tex"] + ".png")); m.node_tree.links.new(t.outputs["Color"], b.inputs["Base Color"]); b.inputs["Roughness"].default_value = 0.8
        o.data.materials.append(m); ms = [o]
    elif k in ("rug", "board", "clock"):
        w_, h_ = q["size"]; bpy.ops.mesh.primitive_plane_add(); o = bpy.context.object
        if k == "rug": o.scale = (w_ / 2, h_ / 2, 1); o.location = G2B(x, y, z); o.rotation_euler = (0, 0, math.radians(q.get("rot", 0)))
        else: o.scale = (w_ / 2, h_ / 2, 1); o.location = G2B(x, y, z); o.rotation_euler = (math.radians(90), 0, math.radians(q.get("rot", 0)))
        bpy.ops.object.transform_apply(scale=True); m = bpy.data.materials.new(k); m.use_nodes = True; b = m.node_tree.nodes["Principled BSDF"]; t = img_node(m.node_tree, os.path.join(SRC, "generated", q["tex"] + ".png")); m.node_tree.links.new(t.outputs["Color"], b.inputs["Base Color"]); b.inputs["Roughness"].default_value = 0.9 if k == "rug" else 0.75   # matte pinboard: at 0.35 the picture light reflected straight back and blew the board out (V2-R2)
        o.data.materials.append(m); ms = [o]
        if k in ("board", "clock"):   # frame around the board or bezel behind the clock face
            fw = 0.04; fr = [box(k + "_frame", x - w_ / 2 - fw, x + w_ / 2 + fw, y - 0.04, y - 0.003, z - h_ / 2 - fw, z + h_ / 2 + fw, mat_frame)]   # backing stops 3 mm behind the face (it was coplanar and z-fought the board dark)
            if k == "clock": fr = [box("clock_bezel", x - w_ / 2 - fw, x + w_ / 2 + fw, y - 0.05, y - 0.003, z - h_ / 2 - fw, z + h_ / 2 + fw, mat_frame)]
            ms += fr
            if q.get("emit"): em_ = emissive("boardlight", (1, 1, 1), q["emit"], "screens", tex=os.path.join(SRC, "generated", q["tex"] + ".png")); o.data.materials.clear(); o.data.materials.append(em_)
    elif k == "bookrow":   # books standing on a shelf along y (shelf on the x=0 wall) or x: original procedural spines, muted cloth colours
        rr = random.Random(q.get("seed", 1)); ms = []; L_ = q["length"]; along_y = q.get("along", "y") == "y"; t = 0.0
        pal = q.get("palette", [[0.34, 0.12, 0.09], [0.12, 0.2, 0.26], [0.5, 0.42, 0.28], [0.16, 0.22, 0.14], [0.55, 0.52, 0.46], [0.08, 0.08, 0.09], [0.42, 0.22, 0.1]])
        while t < L_:
            bw = rr.uniform(0.022, 0.05); bh = rr.uniform(0.17, min(0.27, q.get("maxH", 0.27))); bd = rr.uniform(0.15, 0.21)
            if rr.random() < q.get("gap", 0.08): t += rr.uniform(0.04, 0.12); continue
            lean = 0.0 if q.get("band") else (math.radians(rr.uniform(-4, 4)) if rr.random() < 0.85 else math.radians(rr.choice([-14, 14])))
            c = (x + q.get("depthOff", 0.0), y + t + bw / 2, z) if along_y else (x + t + bw / 2, y + q.get("depthOff", 0.0), z)
            bpy.ops.mesh.primitive_cube_add(); o = bpy.context.object; o.scale = (bw / 2, bd / 2, bh / 2) if along_y else (bd / 2, bw / 2, bh / 2)   # Blender X = game y
            bpy.ops.object.transform_apply(scale=True)
            bv = o.modifiers.new("b", "BEVEL"); bv.width = 0.004; bv.segments = 2
            o.location = G2B(c[0], c[1], c[2] + bh / 2); o.rotation_euler = (0, lean, 0) if along_y else (lean, 0, 0)
            col = rr.choice(pal); o.data.materials.append(prim_mat(tuple(v * rr.uniform(0.8, 1.1) for v in col), 0.75)); ms.append(o); t += bw + 0.002
            if q.get("band"):   # earned volumes: a brass band near the top of the spine
                bpy.ops.mesh.primitive_cube_add(); b2 = bpy.context.object; b2.scale = ((bw / 2 + 0.001, bd / 2 + 0.001, 0.008) if along_y else (bd / 2 + 0.001, bw / 2 + 0.001, 0.008)); bpy.ops.object.transform_apply(scale=True)
                b2.location = G2B(c[0], c[1], c[2] + bh * 0.82); b2.data.materials.append(prim_mat((0.72, 0.52, 0.22), 0.3, 1.0)); ms.append(b2)
    elif k == "trophy":   # a small brass cup on a dark plinth (only shown once earned)
        ms = [box("plinth", x - 0.05, x + 0.05, y - 0.05, y + 0.05, z, z + 0.04, mat_frame)]
        bpy.ops.mesh.primitive_cone_add(vertices=32, radius1=0.022, radius2=0.05, depth=0.09); cu = bpy.context.object; cu.location = G2B(x, y, z + 0.115); cu.data.materials.append(prim_mat((0.72, 0.52, 0.22), 0.28, 1.0)); bpy.ops.object.shade_smooth(); ms.append(cu)
        bpy.ops.mesh.primitive_cylinder_add(radius=0.008, depth=0.03, vertices=12); st_ = bpy.context.object; st_.location = G2B(x, y, z + 0.055); st_.data.materials.append(cu.data.materials[0]); ms.append(st_)
    elif k == "sheet":   # V2.1: a printed sheet (texture: diagram, text, table...) lying on a surface; rot in degrees about the vertical, size (x, y) in metres
        w_, d_ = q["size"]; bpy.ops.mesh.primitive_plane_add(); o_ = bpy.context.object; o_.scale = (d_ / 2, w_ / 2, 1); bpy.ops.object.transform_apply(scale=True)
        o_.location = G2B(x, y, z + 0.0016 + q.get("zo", 0.0)); o_.rotation_euler = (0, 0, rot)
        sm_ = bpy.data.materials.new("sheet"); sm_.use_nodes = True; sb_ = sm_.node_tree.nodes["Principled BSDF"]; st_ = img_node(sm_.node_tree, os.path.join(SRC, "generated", q["tex"] + ".png"))
        sm_.node_tree.links.new(st_.outputs["Color"], sb_.inputs["Base Color"]); sb_.inputs["Roughness"].default_value = 0.88; o_.data.materials.append(sm_); ms = [o_]
    elif k == "crumple":   # a crumpled sheet: a jittered low-poly ball
        r_ = q.get("r", 0.04); bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=r_); o_ = bpy.context.object; rj_ = random.Random(q.get("seed", 3))
        for v_ in o_.data.vertices: v_.co *= rj_.uniform(0.72, 1.12)
        o_.scale = (1.0, 0.9, 0.78); o_.location = G2B(x, y, z + r_ * 0.7); o_.rotation_euler = (rj_.random(), rj_.random(), rj_.random()); o_.data.materials.append(prim_mat(col, 0.92)); ms = [o_]
    elif k == "coil":   # spare cable coiled on the floor or a shelf: stacked tori of dark rubber (colour per layout)
        R_, t_, n_ = q.get("R", 0.1), q.get("t", 0.011), q.get("n", 3); cm_ = plain("coil_" + q["id"], tuple(col), 0.5); ms = []; rc_ = random.Random(q.get("seed", 5))
        for i_ in range(n_):
            bpy.ops.mesh.primitive_torus_add(major_radius=R_ * (1 - 0.04 * i_), minor_radius=t_, major_segments=30, minor_segments=8); o_ = bpy.context.object
            o_.location = G2B(x + rc_.uniform(-0.004, 0.004), y + rc_.uniform(-0.004, 0.004), z + t_ + i_ * t_ * 1.7); o_.data.materials.append(cm_); bpy.ops.object.shade_smooth(); ms.append(o_)
        bpy.ops.mesh.primitive_torus_add(major_radius=R_ * 0.55, minor_radius=t_ * 0.9, major_segments=24, minor_segments=8); o_ = bpy.context.object; o_.location = G2B(x, y, z + t_); o_.data.materials.append(cm_); ms.append(o_)
    elif k in ("block", "cyl", "notebook", "card"):
        # V2.1 modular kit (original geometry). block: pos = centre of the bottom face, size (sx, sy, sz) in game metres (x, y, z), rot deg about z.
        # cyl: radius r, height h, axis z|x|y. notebook: open book (cover, two pages with a drawing). card: a pinned sheet on the y=0 or x=0 wall (tex).
        # "emit": {group, strength} makes a block a visible light source; "shell": true fixes it to the room (wall furniture); "mat" picks a shared material.
        rough_, metal_ = q.get("rough", 0.7), q.get("metal", 0.0)
        def kmat(c=None):
            if q.get("emit"): return emissive("kit_" + q["id"], tuple(c or col), q["emit"]["strength"], q["emit"]["group"])
            key_ = (tuple(round(v, 3) for v in (c or col)), rough_, metal_)
            if key_ not in KIT_MATS: KIT_MATS[key_] = plain("kit", tuple(c or col), rough_, metal_)
            return KIT_MATS[key_]
        def kblock(cx, cy, cz, sx, sy, sz, rz, c=None, bevel=0.003):
            bpy.ops.mesh.primitive_cube_add(); o_ = bpy.context.object; o_.scale = (sy / 2, sx / 2, sz / 2); bpy.ops.object.transform_apply(scale=True)
            if bevel: bv_ = o_.modifiers.new("b", "BEVEL"); bv_.width = bevel; bv_.segments = 2; bv_.limit_method = "ANGLE"
            o_.location = G2B(cx, cy, cz + sz / 2); o_.rotation_euler = (0, 0, rz); o_.data.materials.append(kmat(c)); return o_
        if k == "block":
            sx, sy, sz = q["size"]; ms = [kblock(x, y, z, sx, sy, sz, rot, bevel=q.get("bevel", 0.003))]
        elif k == "cyl":
            bpy.ops.mesh.primitive_cylinder_add(radius=q["r"], depth=q["h"], vertices=24); o_ = bpy.context.object; ax = q.get("axis", "z")
            o_.rotation_euler = {"z": (0, 0, 0), "x": (math.radians(90), 0, 0), "y": (0, math.radians(90), 0)}[ax]
            o_.location = G2B(x, y, z + (q["h"] / 2 if ax == "z" else q["r"])); o_.data.materials.append(kmat()); bpy.ops.object.shade_smooth(); ms = [o_]
        elif k == "notebook":
            ca, sa = math.cos(rot), math.sin(rot); cov = q.get("cover", [0.12, 0.16, 0.2]); pg = lambda ox, oy: (x + ox * ca - oy * sa, y + ox * sa + oy * ca)
            ms = [kblock(x, y, z, 0.35, 0.235, 0.008, rot, cov)]
            for sgn, tex_ in ((-1, "page_a"), (1, "page_b")):
                px_, py_ = pg(sgn * 0.0845, 0); ms.append(kblock(px_, py_, z + 0.008, 0.16, 0.22, 0.01, rot + sgn * 0.02, (0.78, 0.76, 0.68), bevel=0.001))
                bpy.ops.mesh.primitive_plane_add(); pl_ = bpy.context.object; pl_.scale = (0.078, 0.105, 1); bpy.ops.object.transform_apply(scale=True)
                pl_.location = G2B(px_, py_, z + 0.0185); pl_.rotation_euler = (0, 0, rot + sgn * 0.02 + math.pi / 2)
                pm_ = bpy.data.materials.new("pg"); pm_.use_nodes = True; pb_ = pm_.node_tree.nodes["Principled BSDF"]; pt_ = img_node(pm_.node_tree, os.path.join(SRC, "generated", tex_ + ".png")); pm_.node_tree.links.new(pt_.outputs["Color"], pb_.inputs["Base Color"]); pb_.inputs["Roughness"].default_value = 0.85
                pl_.data.materials.append(pm_); ms.append(pl_)
        else:   # card: pinned sheet flush on a wall; rot 90 faces +y (north wall), 180 faces +x (west wall)
            bpy.ops.mesh.primitive_plane_add(); o_ = bpy.context.object; o_.scale = (q["size"][0] / 2, q["size"][1] / 2, 1); o_.location = G2B(x, y, z); o_.rotation_euler = (math.radians(90), 0, math.radians(q.get("rot", 90)))
            bpy.ops.object.transform_apply(scale=True); cm_ = bpy.data.materials.new("card"); cm_.use_nodes = True; cb_ = cm_.node_tree.nodes["Principled BSDF"]; ct_ = img_node(cm_.node_tree, os.path.join(SRC, "generated", q["tex"] + ".png"))
            cm_.node_tree.links.new(ct_.outputs["Color"], cb_.inputs["Base Color"]); cb_.inputs["Roughness"].default_value = 0.8; o_.data.materials.append(cm_); ms = [o_]
    elif k == "slab":    # plain box (cut-away front walls, plinths): pos is the centre of the bottom face, size (sx, sy, sz)
        sx, sy, sz = q["size"]; ms = [box(q["id"], x - sx / 2, x + sx / 2, y - sy / 2, y + sy / 2, z, z + sz, {"brick": mat_brick, "frame": mat_frame, "metal": mat_metal, "brass": plain("brass", (0.72, 0.52, 0.22), 0.3, 1.0)}[q.get("mat", "brick")])]
        if q.get("cap"): ms.append(box(q["id"] + "_cap", x - sx / 2 - 0.01, x + sx / 2 + 0.01, y - sy / 2 - 0.01, y + sy / 2 + 0.01, z + sz, z + sz + 0.03, plain("cap", (0.2, 0.21, 0.22), 0.6, 0.2)))
    elif k == "door":
        w_, h_ = q["size"]; slab = box("door_slab", x - 0.03, x + 0.03, y - w_ / 2, y + w_ / 2, 0, h_, plain("door", (0.07, 0.09, 0.1), 0.5, 0.6))
        fr = [box("door_f1", x - 0.06, x + 0.04, y - w_ / 2 - 0.07, y - w_ / 2, 0, h_ + 0.07, mat_frame), box("door_f2", x - 0.06, x + 0.04, y + w_ / 2, y + w_ / 2 + 0.07, 0, h_ + 0.07, mat_frame), box("door_f3", x - 0.06, x + 0.04, y - w_ / 2 - 0.07, y + w_ / 2 + 0.07, h_, h_ + 0.07, mat_frame)]
        pan = box("door_panel", x + 0.0, x + 0.02, y - w_ / 2 + 0.12, y + w_ / 2 - 0.12, 0.25, h_ - 0.25, plain("doorp", (0.11, 0.14, 0.15), 0.45, 0.5))
        hdl = box("door_handle", x + 0.02, x + 0.07, y + w_ / 2 - 0.2, y + w_ / 2 - 0.14, 1.0, 1.04, SILVER_MAT if "SILVER_MAT" in globals() else plain("handle", (0.7, 0.7, 0.72), 0.3, 1.0))
        ms = [slab, pan, hdl] + fr
    else: continue
    if k in ("rug", "board", "clock", "door") or q.get("shell") or (k in ("note", "poster", "card") and q.get("stage", 1) == 1 and not q.get("group")) or (k in ("note", "poster") and q.get("stage", 1) == 1):   # fixed to the room or flush with a wall: part of the shell
        SHELL.extend(ms); continue
    gid = q.get("group", q["id"])
    GROUP_PTS.setdefault(gid, []).append((x, y))
    if gid in PROPS:
        for o in ms: o.parent = PROPS[gid]["root"]
        PROPS[gid]["meshes"] += ms
    else:
        new_prop(gid, ms, {"pos": q["pos"], "footprint": q.get("footprint"), "overhead": q.get("overhead", False), "interact": q.get("interact"), "stage": q.get("stage", 1), "layer": q.get("layer") or ("wall" if k in ("note", "poster") else None),
                           **{f: q[f] for f in ("toggle", "earned", "trophy", "attach", "until") if f in q}})
# a group made of scattered pieces gets the box around all of them (one depth for a whole desk top, never one point of it)
for gid, pts in GROUP_PTS.items():
    dd = PROPS[gid]["def"]
    if dd.get("footprint") is None:
        xs, ys = [a for a, _ in pts], [b for _, b in pts]
        dd["pos"] = [round((min(xs) + max(xs)) / 2, 3), round((min(ys) + max(ys)) / 2, 3), dd["pos"][2]]; dd["footprint"] = [round(max(xs) - min(xs) + 0.25, 3), round(max(ys) - min(ys) + 0.25, 3)]
cable_mats = {"black": plain("cb", (0.02, 0.02, 0.025), 0.45), "red": plain("cr", (0.5, 0.06, 0.04), 0.5), "yellow": plain("cy", (0.7, 0.5, 0.06), 0.5), "grey": plain("cg", (0.25, 0.27, 0.3), 0.5), "teal": plain("ct", (0.04, 0.32, 0.34), 0.5), "orange": plain("co", (0.62, 0.26, 0.05), 0.5), "white": plain("cw", (0.6, 0.6, 0.58), 0.5), "green": plain("cn", (0.08, 0.36, 0.14), 0.5), "blue": plain("cbl", (0.06, 0.18, 0.5), 0.5)}
for c in L.get("cables", []):
    cd = bpy.data.curves.new(c["id"], "CURVE"); cd.dimensions = "3D"; cd.bevel_depth = c.get("radius", 0.011); cd.bevel_resolution = 3; cd.resolution_u = 12
    sp = cd.splines.new("BEZIER"); pts = c["points"]; sp.bezier_points.add(len(pts) - 1)
    for bp, pt in zip(sp.bezier_points, pts): bp.co = G2B(*pt); bp.handle_left_type = bp.handle_right_type = "AUTO"
    co = bpy.data.objects.new(c["id"], cd); scene.collection.objects.link(co); cd.materials.append(cable_mats[c.get("color", "black")])
    if c.get("layer", "shell") == "shell": SHELL.append(co)
    else:
        gid = c.get("group", c["id"])
        if gid in PROPS: co.parent = PROPS[gid]["root"]; PROPS[gid]["meshes"].append(co)
        else: new_prop(gid, [co], {"pos": pts[0], "footprint": [0.1, 0.1], "overhead": False, "layer": c.get("spriteLayer")})   # cables behind desks: spriteLayer "wall"

# lamps and signal lights
def add_light(group, kind, name, loc, energy, color, size=0.1, rot=None, spot=None, parent=None):
    ld = bpy.data.lights.new(name, kind); ld.energy = energy * K; ld.color = color
    if kind == "AREA": ld.size = size
    if kind in ("POINT", "SPOT"): ld.shadow_soft_size = size
    if kind == "SPOT": ld.spot_size = math.radians(spot or 70); ld.spot_blend = 0.6
    o = bpy.data.objects.new(name, ld); scene.collection.objects.link(o); o.location = loc
    if rot: o.rotation_euler = rot
    if parent: o.parent = parent
    LIGHTS.setdefault(group, []).append((ld, ld.energy)); return o
# LED materials must exist before scripted racks
led_red_m = emissive('led_red', (1, 0.15, 0.1), 40, 'signal'); led_amb_m = emissive('led_amb', (1, 0.6, 0.15), 30, 'signal'); led_grn_m = emissive('led_grn', (0.3, 1, 0.4), 25, 'signal')

def local_box(name, cx, cy, cz, sx, sy, sz, mat, parent):
    bpy.ops.mesh.primitive_cube_add(); o = bpy.context.object; o.name = name; o.scale = (sx / 2, sy / 2, sz / 2); o.location = (cx, cy, cz)
    bpy.ops.object.transform_apply(scale=True); o.data.materials.append(mat); o.parent = parent; return o
WSM = WS.materials(plain); SCREEN_VARIANTS = {}
mat_plastic = plain("plastic", (0.05, 0.055, 0.06), 0.4, 0.1); mat_steel = plain("steel", (0.18, 0.2, 0.22), 0.35, 0.9); mat_dark = plain("darkmetal", (0.03, 0.035, 0.04), 0.5, 0.7)
def scripted_root(pid, d):
    root = bpy.data.objects.new("prop_" + pid, None); scene.collection.objects.link(root)
    root.rotation_euler = (0, 0, math.radians(FACE[d["facing"]] + d.get("rotate", 0))); root.location = G2B(*d["pos"]); return root
for d in L.get("scripted", []):
    root = scripted_root(d["id"], d); ms = []; k = d["kind"]
    if k == "monitor":
        # Screen face: modest emission so the content stays legible after exposure (it used to clip to a flat blue slab);
        # the light the screen throws on the desk and the user comes from the area light, in the same "screens" group.
        mm, (w, h, zc) = WS.monitor(root, d, WSM, emissive, os.path.join(SRC, "generated", d["tex"] + ".png"), K); ms += mm
        if d.get("variants"):   # alternative screen contents, rendered as separate screen-only sprites (see the pass loop)
            SCREEN_VARIANTS[d["id"]] = (mm[-1], [(v, emissive(f"scr_{d['id']}_{v}", (1, 1, 1), d.get("gain", 0.42), "screens", tex=os.path.join(SRC, "generated", v + ".png"))) for v in d["variants"]])
        ll = bpy.data.lights.new("scrlight_" + d["id"], "AREA"); ll.shape = "RECTANGLE"; ll.size, ll.size_y = w * 1.5, h * 1.6; ll.color = (0.55, 0.78, 1.0); ll.energy = 55 * K * w * d.get("spill", 1.0)
        lo = bpy.data.objects.new("scrlight_" + d["id"], ll); scene.collection.objects.link(lo); lo.parent = root; lo.location = (0, -0.06, zc); lo.rotation_euler = (math.radians(90) + math.pi, 0, 0); LIGHTS.setdefault("spill", []).append((ll, ll.energy))
    elif k == "keyboard":
        ms += WS.keyboard(root, d, WSM, random.Random(5))
        if d.get("mouse"): ms += WS.mouse_and_pad(root, d, WSM)
    elif k == "office_chair":
        ms += WS.office_chair(root, d, WSM)
    elif k == "tower":
        ms += WS.tower(root, d, WSM, emissive)
    elif k == "headphones":
        ms += WS.headphones(root, d, WSM)
    elif k == "photo_frame":
        pm = bpy.data.materials.new("photo"); pm.use_nodes = True; pb = pm.node_tree.nodes["Principled BSDF"]; pt = img_node(pm.node_tree, os.path.join(SRC, "generated", d.get("tex", "photo") + ".png"))
        pm.node_tree.links.new(pt.outputs["Color"], pb.inputs["Base Color"]); pb.inputs["Roughness"].default_value = 0.35; ms += WS.photo_frame(root, d, WSM, pm)
    elif k == "scope":
        ms += WS.scope(root, d, WSM, emissive)
    elif k == "display_case":
        ms += WS.display_case(root, d, WSM, emissive)
    elif k == "floor_lamp":
        # weighted base, steel pole, warm fabric drum shade; the bulb is the visible source of the "lamp" light group
        hh = d.get("h", 1.55); ms.append(WS._obj("cyl", "fl_base", (0, 0, 0.012), (0.16, 0.16, 0.012), WSM["shell"], root, bevel=0.006))
        ms.append(WS._obj("cyl", "fl_pole", (0, 0, hh / 2), (0.011, 0.011, hh / 2), WSM["alu"], root))
        shade = plain("fl_shade", (0.62, 0.5, 0.36), 0.9); bsdf = shade.node_tree.nodes["Principled BSDF"]; bsdf.inputs["Transmission Weight"].default_value = 0.35
        bpy.ops.mesh.primitive_cone_add(vertices=40, radius1=0.21, radius2=0.15, depth=0.26, end_fill_type="NOTHING"); sh_ = bpy.context.object; sh_.location = (0, 0, hh + 0.05)
        so = sh_.modifiers.new("t", "SOLIDIFY"); so.thickness = 0.006; sh_.data.materials.append(shade); sh_.parent = root; bpy.ops.object.shade_smooth(); ms.append(sh_)
        ms.append(WS._obj("sphere", "fl_bulb", (0, 0, hh + 0.02), (0.05, 0.05, 0.06), emissive("fl_bulb_" + d["id"], (1.0, 0.72, 0.42), 60, "lamp"), root))
        bpy.context.view_layer.update(); add_light("lamp", "POINT", "floorlamp_" + d["id"], root.matrix_world @ mathutils.Vector((0, 0, hh + 0.02)), d.get("energy", 160), (1.0, 0.68, 0.38), size=0.05)
    elif k == "board_light":
        # picture-light bar above the planning board: a visible fixture with a downward area light
        bw = d.get("w", 1.1); out_ = d.get("out", 0.22); ms.append(WS._obj("cube", "bl_arm", (0, out_ / 2, 0.0), (0.012, out_ / 2, 0.012), WSM["shell"], root))
        ms.append(WS._obj("cube", "bl_bar", (0, -0.0, -0.02), (bw / 2, 0.03, 0.022), WSM["shell"], root, bevel=0.008))
        ms.append(WS._obj("cube", "bl_led", (0, -0.0, -0.043), (bw / 2 - 0.02, 0.018, 0.002), emissive("bl_led_" + d["id"], (1.0, 0.8, 0.55), 40, "lamp"), root))
        bpy.context.view_layer.update(); lo = add_light("lamp", "AREA", "boardlight_" + d["id"], root.matrix_world @ mathutils.Vector((0, -0.02, -0.06)), d.get("energy", 70), (1.0, 0.78, 0.5), size=bw)
        lo.data.shape = "RECTANGLE"; lo.data.size, lo.data.size_y = bw, 0.05; lo.rotation_euler = root.rotation_euler.copy(); lo.rotation_euler.x = math.radians(35)   # aimed back at the board on the wall (local +Y)
    elif k == "rack":
        w, dd, hh, n = d.get("w", 0.6), d.get("d", 0.75), d.get("h", 1.9), d.get("units", 10)
        if not d.get("noframe"): ms.append(local_box("frame", 0, 0, hh / 2, w, dd, hh, mat_dark, root))
        u = (hh - 0.2) / n; rr = random.Random(d.get("seed", 1))
        for i in d.get("slots", range(n)):
            z = 0.1 + u * (i + 0.5); ms.append(local_box("unit%d" % i, 0, -dd / 2 - 0.002, z, w - 0.06, 0.012, u - 0.012, mat_plastic if i % 3 else mat_steel, root))
            for j in range(rr.randint(2, 6)):
                col = rr.choice([led_grn_m, led_red_m, led_amb_m]); ms.append(local_box("led", -w / 2 + 0.07 + j * 0.05, -dd / 2 - 0.01, z, 0.012, 0.006, 0.012, col, root))
    if d.get("shell"):    # fixtures fixed to a wall (board light): part of the shell
        SHELL.extend(ms); continue
    PROPS[d["id"]] = {"root": root, "meshes": ms, "def": d}

# window light: big soft teal-blue area outside the opening
add_light("window", "AREA", "win_light", G2B((wx0 + wx1) / 2, -0.4, (wz0 + wz1) / 2), 1700, (0.4, 0.72, 1.0), size=1.6, rot=(math.radians(90), 0, math.radians(-90)))
wl = LIGHTS["window"][0][0]; wl.shape = "RECTANGLE"; wl.size = wx1 - wx0; wl.size_y = wz1 - wz0
for xl in L.get("extraLights", []):   # V2.1: practical fixtures (the slim red tube): a light in a group, placed from the layout
    add_light(xl["group"], xl.get("kind", "AREA"), xl["id"], G2B(*xl["pos"]), xl["energy"], tuple(xl["color"]), size=xl.get("size", 0.2), rot=tuple(math.radians(a) for a in xl.get("rot", [0, 0, 0])))
# world ambient: very low teal
world = bpy.data.worlds.new("w"); world.use_nodes = True; scene.world = world; bg = world.node_tree.nodes["Background"]; bg.inputs["Color"].default_value = (0.05, 0.09, 0.11, 1); bg.inputs["Strength"].default_value = 0.6 * K
# desk lamp (warm); a hanging lamp only if the layout still has one
add_light("lamp", "SPOT", "desk_lamp_spot", G2B(*L.get("lampPos", [7.0, 0.55, 1.55])), 300, (1.0, 0.66, 0.34), size=0.06, rot=(0, 0, 0), spot=80)
LIGHTS["lamp"][-1][0]  # spot points down by default (-Z)
if L.get("hangLight"): add_light("lamp", "POINT", "hang_lamp_pt", G2B(*L["hangLight"]), 200, (1.0, 0.7, 0.4), size=0.12)   # v2 baseline only; removed in V2-R (no ceiling fixture)
# red-orange industrial light bar near the ceiling + signal LEDs
lb = L.get("lightbar")
if lb:
    sig = emissive("sigbar", (1.0, 0.24, 0.06), lb.get("strength", 0.6), "signal"); SHELL.append(box("lightbar", *lb["box"], sig))
    add_light("signal", "AREA", "sig_area", G2B(*lb["lightPos"]), lb.get("lightEnergy", 40), (1.0, 0.34, 0.12), size=0.4, rot=lb.get("lightRot", (0, 0, 0)))
led_red, led_amb, led_grn = led_red_m, led_amb_m, led_grn_m
def led(id_, mat, off):
    if id_ not in PROPS: return
    pr = PROPS[id_]["root"]; bpy.ops.mesh.primitive_uv_sphere_add(radius=0.012, segments=12, ring_count=8); o = bpy.context.object; o.parent = pr
    o.location = off; o.data.materials.append(mat); PROPS[id_]["meshes"].append(o)
led("tv_mon", led_red, (0.16, -0.121, 0.03)); led("tv_crt", led_amb, (0.23, -0.21, 0.05)); led("radio", led_grn, (0.12, -0.285, 0.34)); led("radio", led_red, (0.17, -0.285, 0.34))
led("tool_chest", led_red, (0.0, -0.215, 0.5)); led("laptop", led_grn, (0.28, -0.1, 0.02))

# ---------------------------------------------------------------- camera
cam_d = bpy.data.cameras.new("cam"); cam_d.type = "ORTHO"; cam_d.ortho_scale = W / PXM; cam_d.clip_start = 0.1; cam_d.clip_end = 200
cam = bpy.data.objects.new("cam", cam_d); scene.collection.objects.link(cam); scene.camera = cam
tx, ty, tz = L["frame"]["target"]; T3 = mathutils.Vector(G2B(tx, ty, tz)); el = math.radians(30)
cam.location = T3 + mathutils.Vector((math.cos(el) * 0.7071, math.cos(el) * 0.7071, math.sin(el))) * 60
tgt = bpy.data.objects.new("tgt", None); tgt.location = T3; scene.collection.objects.link(tgt)
tc = cam.constraints.new("TRACK_TO"); tc.target = tgt; tc.track_axis = "TRACK_NEGATIVE_Z"; tc.up_axis = "UP_Y"
bpy.context.view_layer.update()

# ---------------------------------------------------------------- passes
def set_group(active):
    bg.inputs["Strength"].default_value = 0.6 * K if active == "world" else 0.0
    for g, items in LIGHTS.items():
        for ld, base in items: ld.energy = base if g == active else 0.0
    for g, items in EMIT.items():
        for node, base in items: node.inputs["Strength"].default_value = base if g == active else 0.0
def vis(objs, flag):
    for o in objs: o.visible_camera = flag
def holdout(objs, flag):
    for o in objs: o.is_holdout = flag
allprop = [m for p in PROPS.values() for m in p["meshes"]]
# props that move (the chair) or come and go at runtime (earned books, stage-replaced pieces) are never holdouts: hiding them
# would otherwise leave holes in whatever stands behind them. They are drawn just above the prop they belong to ("attach").
movable = [m for p in PROPS.values() if p["def"].get("movable") or p["def"].get("toggle") or p["def"].get("until") or p["def"].get("earned") or p["def"].get("trophy") for m in p["meshes"]]
# in a stage render, base pieces replaced at a lower stage are gone entirely (no shadow, no holdout)
for p in PROPS.values():
    if STAGE and p["def"].get("until") and p["def"]["until"] < STAGE:
        for m in p["meshes"]: m.hide_render = True
def bbox_border(meshes, pad=8):
    xs, ys = [], []
    for o in meshes:
        for c in o.bound_box:
            v = world_to_camera_view(scene, cam, o.matrix_world @ mathutils.Vector(c)); xs.append(v.x); ys.append(v.y)
    x0, x1, y0, y1 = max(min(xs), 0), min(max(xs), 1), max(min(ys), 0), min(max(ys), 1)
    px = pad * SS
    return (max(x0 - px / scene.render.resolution_x, 0), min(x1 + px / scene.render.resolution_x, 1), max(y0 - px / scene.render.resolution_y, 0), min(y1 + px / scene.render.resolution_y, 1))
def layer_of(d): return "overhead" if d.get("overhead") else (d.get("layer") or "object")

# ---------------------------------------------------------------- seated sequence (chair + avatar, rendered in the lit room)
SEQ = L.get("game", {}).get("seatSeq")
AV = None
if SEQ and not STAGE and not SHELL_ONLY and "--no-seat" not in argv and (not ONLY or "seat" in ONLY):
    AV = Avatar(scene, K, name="seat")
    for o in AV.meshes: o.hide_render = True
    chair = PROPS[SEQ["chair"]]; ch_loc0, ch_rot0 = chair["root"].location.copy(), chair["root"].rotation_euler.copy()
    yaw = lambda a: math.atan2(math.sin(math.radians(a)), -math.cos(math.radians(a)))   # game heading (deg, 0 = +x) -> Blender yaw of a -Y-facing model
    def seat_frame(f):
        cx, cy = f["ch"]; chair["root"].location = G2B(cx, cy, ch_loc0.z); chair["root"].rotation_euler = (0, 0, yaw(f["ca"]))
        ax, ay = (cx, cy) if f["av"] == "chair" else f["av"]
        AV.root.location = G2B(ax, ay, 0); AV.root.rotation_euler = (0, 0, yaw(f["a"]))
        kx, ky = SEQ["kb"]; hx, hy = math.cos(math.radians(f["a"])), math.sin(math.radians(f["a"]))
        reach = (kx - ax) * hx + (ky - ay) * hy
        AV.seat_pose(f["t"], SEQ["seatH"], reach, SEQ["keyZ"], f.get("type"), arms=f.get("arms"))
        bpy.context.view_layer.update()
    seat_meshes = chair["meshes"] + AV.meshes
    bx = []
    for f in SEQ["frames"]: seat_frame(f); bx.append(bbox_border(seat_meshes, pad=14))
    SEAT_BORDER = (min(b[0] for b in bx), max(b[1] for b in bx), min(b[2] for b in bx), max(b[3] for b in bx))
    chair["root"].location, chair["root"].rotation_euler = ch_loc0, ch_rot0; bpy.context.view_layer.update()
meta = {"frame": [W, H], "cellPx": CELL, "ss": SS, "exposureK": K, "passes": PASSES, "target": L["frame"]["target"], "sprites": {}}
def render_to(path, border=None):
    scene.render.use_border = border is not None; scene.render.use_crop_to_border = border is not None
    if border: scene.render.border_min_x, scene.render.border_max_x, scene.render.border_min_y, scene.render.border_max_y = border
    scene.render.filepath = path; bpy.ops.render.render(write_still=True)
fr_of = lambda b: [round(b[0] * W), round((1 - b[3]) * H), round((b[1] - b[0]) * W), round((b[3] - b[2]) * H)]
for ps in PASSES:
    set_group(ps); os.makedirs(os.path.join(OUT, ps), exist_ok=True)
    # shell: props visible to light, hidden to the camera
    holdout(allprop, False); vis(SHELL, True); vis(allprop, False); render_to(os.path.join(OUT, ps, "shell.png"))
    if SHELL_ONLY: continue
    vis(SHELL, False)
    for pid, p in PROPS.items():
        if ONLY and pid not in ONLY: continue
        # every other prop is in the frame as a holdout: whatever stands in front of this one is cut out of its sprite now,
        # so the game never has to decide which of two props is nearer. Movable props are left out (they are drawn by depth).
        vis(allprop, True); holdout(allprop, True); vis(movable, False); vis(p["meshes"], True); holdout(p["meshes"], False)
        b = bbox_border(p["meshes"]); render_to(os.path.join(OUT, ps, pid + ".png"), b)
        if ps == "world":
            meta["sprites"][pid] = {"border": b, "frame": fr_of(b), "pos": p["def"]["pos"], "footprint": p["def"]["footprint"], "overhead": p["def"].get("overhead", False),
                                    "layer": layer_of(p["def"]), "interact": p["def"].get("interact"), "stage": p["def"].get("stage", 1),
                                    **{f: p["def"][f] for f in ("earned", "trophy", "attach", "until") if f in p["def"]}}
    for pid, (scr, variants) in SCREEN_VARIANTS.items():
        if ONLY and pid not in ONLY: continue
        vis(allprop, True); holdout(allprop, True); vis(movable, False); holdout([scr], False)
        orig = scr.data.materials[0]; b = bbox_border([scr], pad=3)
        for v, mat in variants:
            scr.data.materials[0] = mat; render_to(os.path.join(OUT, ps, f"{pid}@{v}.png"), b)
            if ps == "world":
                d0 = PROPS[pid]["def"]; meta["sprites"][f"{pid}@{v}"] = {"border": b, "frame": fr_of(b), "pos": d0["pos"], "footprint": d0["footprint"], "overhead": False, "layer": "object",
                                                                        "stage": d0.get("stage", 1), "attach": pid, "variantOf": pid, "variant": v}
        scr.data.materials[0] = orig
    if AV:
        # chair + avatar per frame; every other prop is a holdout, so the desk edge in front of the knees is already cut out
        vis(allprop, True); holdout(allprop, True); holdout(seat_meshes, False)
        for o in AV.meshes: o.hide_render = False
        for i, f in enumerate(SEQ["frames"]):
            seat_frame(f); render_to(os.path.join(OUT, ps, f"seat_{i}.png"), SEAT_BORDER)
        for o in AV.meshes: o.hide_render = True
        chair["root"].location, chair["root"].rotation_euler = ch_loc0, ch_rot0; bpy.context.view_layer.update()
        holdout(allprop, False)
        if ps == "world": meta["seat"] = {"border": SEAT_BORDER, "frame": fr_of(SEAT_BORDER), "frames": [f["n"] for f in SEQ["frames"]]}
json.dump(meta, open(os.path.join(OUT, "meta.json"), "w"), indent=1)
print("RENDER_DONE", OUT)
