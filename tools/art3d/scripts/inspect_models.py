import bpy, os, sys, mathutils
root = r"C:\Journey\My Journey Data\art-src\polyhaven\models"
for mid in sorted(os.listdir(root)):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=os.path.join(root, mid, mid + "_1k.gltf"))
    pts = [o.matrix_world @ mathutils.Vector(c) for o in bpy.context.scene.objects if o.type == "MESH" for c in o.bound_box]
    mn = [min(p[i] for p in pts) for i in range(3)]; mx = [max(p[i] for p in pts) for i in range(3)]
    print("DIM", mid, [round(mx[i]-mn[i], 3) for i in range(3)], "min", [round(v, 2) for v in mn])
