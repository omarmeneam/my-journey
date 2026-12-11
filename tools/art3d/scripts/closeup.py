import bpy, os, sys, math, mathutils
mid, outp = sys.argv[sys.argv.index("--")+1], sys.argv[sys.argv.index("--")+2]
yaw = float(sys.argv[sys.argv.index("--")+3]) if len(sys.argv) > sys.argv.index("--")+3 else 0
root = r"C:\Journey\My Journey Data\art-src\polyhaven\models"
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=os.path.join(root, mid, mid + "_1k.gltf"))
s = bpy.context.scene; s.render.engine = "CYCLES"; s.cycles.samples = 48; s.cycles.device = "GPU"
s.render.resolution_x = 900; s.render.resolution_y = 700
w = bpy.data.worlds.new("w"); w.use_nodes = True; w.node_tree.nodes["Background"].inputs[1].default_value = 1.2; s.world = w
pts = [o.matrix_world @ mathutils.Vector(c) for o in s.objects if o.type == "MESH" for c in o.bound_box]
c = sum(pts, mathutils.Vector()) / len(pts); size = max((max(p[i] for p in pts) - min(p[i] for p in pts)) for i in range(3))
cam = bpy.data.objects.new("c", bpy.data.cameras.new("c")); s.collection.objects.link(cam); s.camera = cam
cam.data.type = "ORTHO"; cam.data.ortho_scale = size * 1.3
a = math.radians(yaw); cam.location = c + mathutils.Vector((math.sin(a) * 5, -math.cos(a) * 5, 0.4))
cam.rotation_euler = (math.radians(86), 0, a)
s.render.filepath = outp; bpy.ops.render.render(write_still=True)
