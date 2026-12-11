# Probe: which Cycles devices Blender can use, and how fast a small test render is.
import bpy, time, sys
prefs = bpy.context.preferences.addons["cycles"].preferences
for kind in ("OPTIX", "CUDA", "NONE"):
    try:
        prefs.compute_device_type = kind
        prefs.get_devices()
        devs = [(d.name, d.type, d.use) for d in prefs.devices]
        print("TYPE", kind, devs)
        if kind != "NONE" and any(d[1] != "CPU" for d in devs):
            for d in prefs.devices: d.use = d.type != "CPU"
            break
    except Exception as e:
        print("ERR", kind, e)
s = bpy.context.scene
s.render.engine = "CYCLES"; s.cycles.device = "GPU" if kind != "NONE" else "CPU"
s.cycles.samples = 64; s.render.resolution_x = 640; s.render.resolution_y = 400
bpy.ops.mesh.primitive_cube_add(size=2); bpy.ops.mesh.primitive_plane_add(size=10, location=(0,0,-1))
bpy.ops.object.light_add(type="AREA", location=(3,-3,5)); bpy.context.object.data.energy = 800
bpy.ops.object.camera_add(location=(7,-7,6), rotation=(1.0,0,0.8)); s.camera = bpy.context.object
t = time.time(); bpy.ops.render.render(); print("RENDER_SECONDS", round(time.time()-t, 2), "DEVICE", s.cycles.device, kind)
