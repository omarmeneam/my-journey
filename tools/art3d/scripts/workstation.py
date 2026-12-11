"""Scripted workstation props (original geometry, no third-party mesh): monitor, office chair, mechanical keyboard, mouse + pad, PC tower.
Built with bevelled, subdivided shapes and layered materials so they read as real objects at gameplay scale (not plain boxes).
Local frame: the object's front faces -Y, origin on the supporting surface. Called from render_scene.py with its helpers."""
import bpy, math, random

def _obj(kind, name, loc, scale, mat, parent, bevel=0.0, seg=3, sub=0, rot=(0, 0, 0), verts=32):
    if kind == "cube": bpy.ops.mesh.primitive_cube_add()
    elif kind == "cyl": bpy.ops.mesh.primitive_cylinder_add(vertices=verts)
    elif kind == "sphere": bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12)
    o = bpy.context.object; o.name = name; o.scale = scale; o.location = loc; o.rotation_euler = rot
    bpy.ops.object.transform_apply(scale=True)
    if bevel:
        b = o.modifiers.new("bv", "BEVEL"); b.width = bevel; b.segments = seg; b.limit_method = "ANGLE"
    if sub:
        s = o.modifiers.new("sd", "SUBSURF"); s.levels = sub; s.render_levels = sub
    if bevel or sub or kind != "cube": bpy.ops.object.shade_smooth()
    o.data.materials.append(mat); o.parent = parent; return o

def materials(plain):
    """Shared materials. `plain(name, col, rough, metal)` comes from render_scene.py."""
    M = {}
    M["shell"] = plain("ws_shell", (0.028, 0.03, 0.034), 0.42, 0.0)          # monitor/keyboard housing: dark graphite plastic
    M["shell_lt"] = plain("ws_shell_lt", (0.06, 0.065, 0.072), 0.5, 0.0)
    M["alu"] = plain("ws_alu", (0.42, 0.44, 0.47), 0.28, 1.0)               # brushed aluminium stand
    M["chrome"] = plain("ws_chrome", (0.7, 0.72, 0.75), 0.15, 1.0)
    M["glass"] = plain("ws_glass", (0.01, 0.012, 0.014), 0.05, 0.0)        # off screen / tempered glass
    M["key"] = plain("ws_key", (0.055, 0.058, 0.064), 0.55, 0.0)
    M["key_mod"] = plain("ws_key_mod", (0.11, 0.115, 0.125), 0.55, 0.0)
    M["key_acc"] = plain("ws_key_acc", (0.62, 0.22, 0.07), 0.5, 0.0)       # one restrained orange accent key (Esc)
    M["pad"] = plain("ws_pad", (0.018, 0.02, 0.024), 0.9, 0.0)
    M["fabric"] = plain("ws_fabric", (0.035, 0.038, 0.044), 0.92, 0.0)
    M["mesh"] = plain("ws_mesh", (0.02, 0.022, 0.025), 0.7, 0.2)
    M["rubber"] = plain("ws_rubber", (0.012, 0.012, 0.013), 0.8, 0.0)
    M["brass"] = plain("ws_brass", (0.72, 0.52, 0.22), 0.3, 1.0)
    return M

def monitor(root, d, M, emissive, tex, K):
    """A modern flat panel on an aluminium stand. d['size'] = visible screen (w, h) in metres; screen bottom ~0.11 m above the desk.
    The screen surface is emissive but kept at a modest gain so its content stays readable after exposure (it does not clip to white);
    the light it throws on the room comes from a separate area light in the 'screens' group."""
    w, h = d["size"]; b = 0.009; depth = 0.018; zc = d.get("lift", 0.11) + h / 2 + b
    ms = [_obj("cube", "panel", (0, 0, zc), (w / 2 + b, depth / 2, h / 2 + b), M["shell"], root, bevel=0.006, seg=3)]
    ms.append(_obj("cube", "back", (0, depth / 2 + 0.018, zc - h * 0.05), (w * 0.33, 0.02, h * 0.3), M["shell_lt"], root, bevel=0.015, seg=4, sub=1))
    ms.append(_obj("cube", "neck", (0, depth / 2 + 0.05, (zc - h * 0.12) / 2 + 0.01), (0.032, 0.012, (zc - h * 0.12) / 2), M["alu"], root, bevel=0.006, seg=2, rot=(math.radians(-8), 0, 0)))
    ms.append(_obj("cube", "foot", (0, 0.04, 0.006), (0.12, 0.09, 0.006), M["alu"], root, bevel=0.02, seg=4))
    em = emissive("scr_" + d["id"], (1, 1, 1), d.get("gain", 0.42), "screens", tex=tex)
    bpy.ops.mesh.primitive_plane_add(); s = bpy.context.object; s.name = "screen"; s.scale = (w / 2, h / 2, 1); s.rotation_euler = (math.radians(90), 0, 0)
    s.location = (0, -depth / 2 - 0.0008, zc); bpy.ops.object.transform_apply(scale=True); s.data.materials.append(em); s.parent = root; ms.append(s)
    return ms, (w, h, zc)

def office_chair(root, d, M):
    """Task chair: five-star base on casters, gas lift, padded seat (top at d['seatH'], default 0.48 m), curved backrest, armrests."""
    sh = d.get("seatH", 0.48); ms = []
    ms.append(_obj("cyl", "hub", (0, 0, 0.075), (0.045, 0.045, 0.025), M["shell"], root, bevel=0.01))
    for i in range(5):
        a = math.radians(90 + i * 72); cx, cy = math.cos(a) * 0.15, math.sin(a) * 0.15
        ms.append(_obj("cube", "leg%d" % i, (cx, cy, 0.068), (0.15, 0.022, 0.014), M["shell"], root, bevel=0.01, seg=3, rot=(0, math.radians(-6), a)))
        ex, ey = math.cos(a) * 0.29, math.sin(a) * 0.29
        ms.append(_obj("sphere", "caster%d" % i, (ex, ey, 0.03), (0.026, 0.018, 0.026), M["rubber"], root))
    ms.append(_obj("cyl", "sleeve", (0, 0, 0.17), (0.03, 0.03, 0.08), M["shell"], root))
    ms.append(_obj("cyl", "lift", (0, 0, sh - 0.13), (0.019, 0.019, 0.08), M["chrome"], root))
    ms.append(_obj("cube", "mech", (0, 0.02, sh - 0.075), (0.12, 0.12, 0.02), M["shell"], root, bevel=0.01))
    ms.append(_obj("cube", "seat", (0, 0, sh - 0.035), (0.245, 0.235, 0.035), M["fabric"], root, bevel=0.03, seg=5, sub=1))
    ms.append(_obj("cube", "spine", (0, 0.245, sh + 0.12), (0.035, 0.014, 0.16), M["shell"], root, bevel=0.01, rot=(math.radians(-10), 0, 0)))
    bk = _obj("cube", "backrest", (0, 0.275, sh + 0.37), (0.225, 0.03, 0.24), M["fabric"], root, bevel=0.035, seg=5, sub=2, rot=(math.radians(-9), 0, 0))
    cv = bk.modifiers.new("curve", "SIMPLE_DEFORM"); cv.deform_method = "BEND"; cv.angle = math.radians(-28); cv.deform_axis = "Z"; ms.append(bk)
    for sx in (-1, 1):
        ms.append(_obj("cube", "armpost", (sx * 0.272, 0.04, sh + 0.06), (0.014, 0.03, 0.09), M["shell"], root, bevel=0.008))
        ms.append(_obj("cube", "armpad", (sx * 0.272, 0.0, sh + 0.16), (0.032, 0.12, 0.014), M["shell_lt"], root, bevel=0.012, seg=3))
    return ms

def keyboard(root, d, M, rng):
    """Tenkeyless mechanical keyboard: low case, individual sculpted keycaps, one muted-orange Esc."""
    cw, cd = 0.36, 0.13; ms = [_obj("cube", "case", (0, 0, 0.011), (cw / 2, cd / 2, 0.011), M["shell"], root, bevel=0.006, seg=3)]
    u = 0.019; rows = [(15, 0), (15, 0.25), (14, 0.5), (13, 0.75), (8, 0.0)]
    y0 = -cd / 2 + 0.017
    for r, (n, off) in enumerate(reversed(rows)):
        y = y0 + r * u
        if r == 0:   # space row: modifiers + spacebar
            xs = [(-0.155, 1.25), (-0.128, 1.25), (-0.1, 1.25), (0.0, 6.25), (0.1, 1.25), (0.128, 1.25), (0.155, 1.25)]
            for k, (x, wu) in enumerate(xs):
                ms.append(_obj("cube", "k", (x, y, 0.027), (wu * u / 2 - 0.0016, u / 2 - 0.0016, 0.0055), M["key"] if wu > 2 else M["key_mod"], root, bevel=0.0025, seg=2))
            continue
        x = -cw / 2 + 0.012 + off * u
        for k in range(n):
            mat = M["key_acc"] if (r == 4 and k == 0) else (M["key_mod"] if k == 0 or k == n - 1 else M["key"])
            ms.append(_obj("cube", "k", (x + u / 2, y, 0.027 + r * 0.0008), (u / 2 - 0.0016, u / 2 - 0.0016, 0.0055), mat, root, bevel=0.0025, seg=2))
            x += u
    return ms

def mouse_and_pad(root, d, M):
    """Desk mat under the keyboard and mouse, and a mouse at the right of it (pad is 0.003 m thick)."""
    pw, pd = d.get("pad", (0.8, 0.32))
    ms = [_obj("cube", "deskmat", (0.1, 0, 0.0015), (pw / 2, pd / 2, 0.0015), M["pad"], root, bevel=0.002, seg=2)]
    ms.append(_obj("sphere", "mouse", (0.38, 0.02, 0.016), (0.031, 0.056, 0.02), M["shell"], root, sub=1))
    return ms

def tower(root, d, M, emissive):
    """Mid-tower PC: dark steel case, mesh front, tempered-glass side with a dim neutral interior glow (no rainbow lighting), power LED."""
    w, dp, h = d.get("dims", (0.21, 0.45, 0.46)); ms = []
    ms.append(_obj("cube", "case", (0, 0, h / 2 + 0.012), (w / 2, dp / 2, h / 2), M["shell"], root, bevel=0.008, seg=3))
    ms.append(_obj("cube", "front", (0, -dp / 2 - 0.004, h / 2 + 0.012), (w / 2 - 0.008, 0.004, h / 2 - 0.01), M["mesh"], root, bevel=0.003))
    for sx in (-1, 1):
        for sy in (-1, 1): ms.append(_obj("cube", "foot", (sx * (w / 2 - 0.03), sy * (dp / 2 - 0.05), 0.006), (0.02, 0.03, 0.006), M["rubber"], root))
    glow = emissive("tower_glow_" + d["id"], (0.75, 0.85, 1.0), d.get("glow", 0.35), "screens")
    side = d.get("glassSide", 1)
    ms.append(_obj("cube", "glass", (side * (w / 2 + 0.002), 0, h / 2 + 0.012), (0.002, dp / 2 - 0.02, h / 2 - 0.02), M["glass"], root))
    ms.append(_obj("cube", "interior", (side * (w / 2 - 0.02), 0.03, h / 2 + 0.03), (0.003, dp / 2 - 0.08, h / 2 - 0.08), glow, root))
    led = emissive("tower_led_" + d["id"], (1.0, 0.55, 0.15), 30, "signal")
    ms.append(_obj("cyl", "led", (w / 2 - 0.035, -dp / 2 - 0.009, h - 0.02), (0.004, 0.004, 0.002), led, root, rot=(math.radians(90), 0, 0)))
    return ms

def headphones(root, d, M):
    """Over-ear headphones lying on the desk: padded cups and a steel band (personal object)."""
    ms = []
    for sx in (-1, 1):
        ms.append(_obj("cyl", "cup", (sx * 0.085, 0, 0.022), (0.045, 0.045, 0.022), M["shell"], root, bevel=0.01, seg=3))
        ms.append(_obj("cyl", "pad", (sx * 0.085, 0, 0.047), (0.04, 0.04, 0.006), M["fabric"], root, bevel=0.004))
    bpy.ops.mesh.primitive_torus_add(major_radius=0.085, minor_radius=0.008, major_segments=40); b = bpy.context.object
    b.rotation_euler = (math.radians(90), 0, 0); b.location = (0, 0.0, 0.03); b.scale = (1, 1, 0.35); b.data.materials.append(M["alu"]); b.parent = root; ms.append(b)
    return ms

def photo_frame(root, d, M, tex_mat):
    """A small standing picture frame (the picture is an abstract generated landscape, no person)."""
    ms = [_obj("cube", "frame", (0, 0, 0.09), (0.075, 0.008, 0.095), M["shell_lt"], root, bevel=0.004, rot=(math.radians(-12), 0, 0))]
    bpy.ops.mesh.primitive_plane_add(); p = bpy.context.object; p.scale = (0.06, 0.08, 1); p.rotation_euler = (math.radians(90 - 12), 0, 0); p.location = (0, -0.0095, 0.09)
    bpy.ops.object.transform_apply(scale=True); p.data.materials.append(tex_mat); p.parent = root; ms.append(p)
    ms.append(_obj("cube", "leg", (0, 0.04, 0.05), (0.01, 0.003, 0.05), M["shell_lt"], root, rot=(math.radians(25), 0, 0)))
    return ms

def scope(root, d, M, emissive):
    """Bench oscilloscope (test equipment): grey case, green trace screen in the 'screens' group, knobs."""
    ms = [_obj("cube", "case", (0, 0, 0.11), (0.17, 0.15, 0.11), M["shell_lt"], root, bevel=0.01, seg=3)]
    ms.append(_obj("cube", "bezel", (-0.05, -0.151, 0.12), (0.085, 0.003, 0.065), M["shell"], root))
    ms.append(_obj("cube", "trace", (-0.05, -0.155, 0.12), (0.075, 0.002, 0.055), emissive("scope_" + d["id"], (0.35, 1.0, 0.55), 1.2, "screens"), root))
    for i in range(6): ms.append(_obj("cyl", "knob", (0.07 + (i % 2) * 0.05, -0.155, 0.06 + (i // 2) * 0.05), (0.013, 0.013, 0.008), M["shell"], root, rot=(math.radians(90), 0, 0)))
    return ms

def display_case(root, d, M, emissive):
    """Wall shadow box for an earned achievement: dark frame, felt back, a brass medal on a ribbon (generic emblem, no fake title)."""
    felt = M["fabric"]; brass = M.get("brass")
    ms = [_obj("cube", "box", (0, 0.03, 0), (0.2, 0.03, 0.25), M["shell"], root, bevel=0.006), _obj("cube", "felt", (0, -0.001, 0), (0.18, 0.003, 0.23), felt, root)]
    ms.append(_obj("cube", "ribbon", (0, -0.006, 0.07), (0.025, 0.002, 0.09), M["key_acc"], root))
    ms.append(_obj("cyl", "medal", (0, -0.01, -0.04), (0.055, 0.055, 0.006), brass, root, rot=(math.radians(90), 0, 0), bevel=0.003))
    return ms
