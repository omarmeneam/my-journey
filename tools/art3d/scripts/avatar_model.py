"""Shared procedural avatar (original model, no third-party mesh): built once, posed per frame.
Used by render_avatar.py (8-direction sheet, neutral light) and render_scene.py (the seated sequence, rendered in the lit room
so chair, desk and keyboard alignment come from the same world coordinates).
loose washed-black trousers, silver watch on the LEFT wrist.
Local frame: the avatar faces -Y; +X is its LEFT side. Root at the floor between the feet."""
import bpy, math, random

THIGH, SHIN, ANKLE_Z = 0.40, 0.38, 0.10   # leg segments (m); standing ankle height so the soles meet the floor

class Avatar:
    def __init__(self, sc, K=0.25, name="av"):
        self.sc, self.K, self.J, self.meshes = sc, K, {}, []
        self.tex = bpy.data.textures.new(name + "_fold", "CLOUDS"); self.tex.noise_scale = 0.18; self.tex.noise_depth = 2
        m = self.mat
        self.SKIN = m("skin", (0.40, 0.235, 0.15), 0.5, 0, 0.35); self.TEE = m("tee", (0.03, 0.031, 0.036), 0.88); self.PANTS = m("pants", (0.04, 0.044, 0.05), 0.82)
        self.HAIR = m("hair", (0.016, 0.013, 0.013), 0.5); self.HAIR2 = m("hair2", (0.045, 0.03, 0.022), 0.42); self.SHOE = m("shoe", (0.025, 0.025, 0.028), 0.55); self.SOLE = m("sole", (0.62, 0.63, 0.65), 0.65)
        self.SILVER = m("silver", (0.78, 0.8, 0.84), 0.2, 1.0); self.EYE = m("eye", (0.008, 0.006, 0.006), 0.3); self.LIP = m("lip", (0.3, 0.15, 0.11), 0.5)
        self.build()

    def mat(self, name, col, rough=0.6, metal=0.0, sss=0.0):
        mt = bpy.data.materials.new("av_" + name); mt.use_nodes = True; b = mt.node_tree.nodes["Principled BSDF"]
        b.inputs["Base Color"].default_value = (*col, 1); b.inputs["Roughness"].default_value = rough; b.inputs["Metallic"].default_value = metal
        if sss: b.inputs["Subsurface Weight"].default_value = sss; b.inputs["Subsurface Radius"].default_value = (0.8, 0.4, 0.3)
        return mt

    def joint(self, name, parent, loc):
        e = bpy.data.objects.new("av_" + name, None); self.sc.collection.objects.link(e); e.parent = parent; e.location = loc; self.J[name] = e; return e

    def solid(self, kind, parent, loc, scale, m, rot=(0, 0, 0), fold=0.0, taper=None):
        if kind == "sphere": bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=18)
        elif kind == "cyl": bpy.ops.mesh.primitive_cylinder_add(vertices=32)
        else: bpy.ops.mesh.primitive_cube_add()
        o = bpy.context.object; o.scale = scale; o.location = loc; o.rotation_euler = rot; o.parent = parent; o.data.materials.append(m)
        if kind in ("cube", "cyl"):
            bv = o.modifiers.new("b", "BEVEL"); bv.width = 0.3 if kind == "cube" else 0.12; bv.segments = 5; bv.limit_method = "NONE"
            sb = o.modifiers.new("s", "SUBSURF"); sb.levels = 2; sb.render_levels = 2
        if fold:
            sd = o.modifiers.new("sub", "SUBSURF"); sd.levels = 2; sd.render_levels = 3
            dp = o.modifiers.new("d", "DISPLACE"); dp.texture = self.tex; dp.strength = fold; dp.mid_level = 0.5
        bpy.ops.object.shade_smooth()
        if taper is not None:
            for v in o.data.vertices:
                if v.co.z < 0: v.co.x *= taper; v.co.y *= taper
        self.meshes.append(o); return o

    def build(self):
        J, s_ = self.J, self.solid
        self.root = root = self.joint("root", None, (0, 0, 0)); pelvis = self.joint("pelvis", root, (0, 0, 0.93)); torso = self.joint("torso", pelvis, (0, 0, 0.08))
        neck = self.joint("neck", torso, (0, 0, 0.58)); head = self.joint("head", neck, (0, 0, 0.08))
        s_("sphere", pelvis, (0, 0, 0.0), (0.165, 0.105, 0.11), self.PANTS, fold=0.012)
        s_("cube", torso, (0, 0, 0.255), (0.225, 0.135, 0.36), self.TEE, fold=0.012)
        s_("sphere", torso, (0, 0, 0.5), (0.2, 0.125, 0.085), self.TEE, fold=0.006)
        s_("cyl", torso, (0, 0, -0.08), (0.235, 0.15, 0.05), self.TEE, fold=0.01)          # loose hem of the oversized tee
        s_("cyl", neck, (0, 0, 0.0), (0.042, 0.042, 0.065), self.SKIN)
        s_("sphere", neck, (0, 0, 0.012), (0.075, 0.07, 0.03), self.TEE)
        s_("sphere", head, (0, 0, 0.12), (0.095, 0.108, 0.122), self.SKIN)
        s_("sphere", head, (0, -0.045, 0.075), (0.07, 0.065, 0.075), self.SKIN)
        s_("sphere", head, (0, -0.1, 0.108), (0.017, 0.022, 0.026), self.SKIN)
        s_("sphere", head, (0, -0.088, 0.062), (0.026, 0.01, 0.007), self.LIP)
        for sx in (-1, 1):
            s_("sphere", head, (sx * 0.037, -0.088, 0.14), (0.011, 0.007, 0.012), self.EYE)
            s_("sphere", head, (sx * 0.037, -0.09, 0.158), (0.019, 0.006, 0.0045), self.HAIR)
            s_("sphere", head, (sx * 0.093, 0.0, 0.115), (0.011, 0.018, 0.026), self.SKIN)
        # voluminous curly top (a taller crown built from many small curls in two tones), short tight sides
        rr = random.Random(11)
        for i in range(300):
            top = i < 230
            th = rr.uniform(0, math.pi * 2); ph = rr.uniform(0.0, 1.05) if top else rr.uniform(1.0, 1.65)
            r = (0.118 + 0.05 * math.cos(ph) ** 2 + rr.uniform(-0.008, 0.012)) if top else 0.104
            x = r * math.sin(ph) * math.cos(th); y = r * math.sin(ph) * math.sin(th); z = 0.12 + (r + 0.01) * math.cos(ph) + (0.02 if top else 0)
            if y < -0.05 and z < 0.2: continue                       # keep the forehead clear
            if (not top) and z > 0.11 and y < -0.02: continue
            sz = rr.uniform(0.024, 0.04) if top else rr.uniform(0.018, 0.026)
            s_("sphere", head, (x, y, z), (sz, sz, sz * 0.85), self.HAIR2 if top and rr.random() < 0.3 else self.HAIR)
        for side in "LR":
            s = -1 if side == "L" else 1
            sh = self.joint("sh" + side, torso, (s * 0.235, 0, 0.5)); s_("sphere", sh, (0, 0, 0), (0.078, 0.075, 0.08), self.TEE, fold=0.008)
            s_("cyl", sh, (0, 0, -0.085), (0.066, 0.066, 0.1), self.TEE, fold=0.008, taper=1.25)
            el = self.joint("el" + side, sh, (0, 0, -0.2)); s_("cyl", el, (0, 0, -0.1), (0.04, 0.04, 0.125), self.SKIN)
            wr = self.joint("wr" + side, el, (0, 0, -0.24)); s_("sphere", wr, (0, 0, -0.05), (0.034, 0.02, 0.055), self.SKIN)
            if side == "L": s_("cyl", wr, (0, 0, 0.0), (0.044, 0.044, 0.013), self.SILVER); s_("cube", wr, (0, -0.04, 0.0), (0.026, 0.006, 0.024), self.SILVER)
            hp = self.joint("hp" + side, pelvis, (s * 0.09, 0, -0.05)); s_("cyl", hp, (0, 0, -THIGH / 2), (0.112, 0.112, THIGH / 2 + 0.02), self.PANTS, fold=0.012, taper=0.9)
            kn = self.joint("kn" + side, hp, (0, 0, -THIGH)); s_("cyl", kn, (0, 0, -SHIN / 2 + 0.005), (0.1, 0.1, SHIN / 2 + 0.01), self.PANTS, fold=0.014, taper=0.86)
            an = self.joint("an" + side, kn, (0, 0, -SHIN)); s_("sphere", an, (0, -0.04, -0.045), (0.056, 0.112, 0.05), self.SHOE); s_("cube", an, (0, -0.045, -0.088), (0.06, 0.12, 0.013), self.SOLE)

    def reset(self):
        for n, e in self.J.items():
            if n != "root": e.rotation_euler = (0, 0, 0)
        self.J["pelvis"].location = (0, 0, 0.93); self.J["torso"].location = (0, 0, 0.08); self.J["torso"].scale = (1, 1, 1)

    def pose(self, anim, f):
        """Free-standing animations for the 8-direction sheet (idle 4, walk 8)."""
        J, R = self.J, math.radians
        self.reset()
        if anim == "idle":
            b = math.sin(f / 4 * math.tau); J["torso"].scale = (1, 1, 1 + 0.008 * b)
            J["shL"].rotation_euler = (0, R(3), R(-3)); J["shR"].rotation_euler = (0, R(-3), R(3)); J["elL"].rotation_euler = (R(-8), 0, 0); J["elR"].rotation_euler = (R(-8), 0, 0)
            J["head"].rotation_euler = (R(2 * b), 0, 0)
        elif anim == "interact":   # reach toward the object with the right hand and back (frames 0..3)
            k = [0.0, 0.65, 1.0, 0.6][f % 4]
            J["shR"].rotation_euler = (math.radians(-70 * k), 0, math.radians(-6 * k)); J["elR"].rotation_euler = (math.radians(-25 * k), 0, 0)
            J["wrR"].rotation_euler = (math.radians(-10 * k), 0, 0); J["torso"].rotation_euler = (math.radians(4 * k), 0, 0)
            J["shL"].rotation_euler = (0, math.radians(3), math.radians(-3)); J["elL"].rotation_euler = (math.radians(-8), 0, 0)
        elif anim == "walk":
            ph = f / 8 * math.tau; sw = math.sin(ph); J["pelvis"].location = (0, 0, 0.93 - 0.012 + 0.018 * abs(math.cos(ph))); J["torso"].rotation_euler = (R(2), 0, R(4 * sw))
            for side, sgn in (("L", 1), ("R", -1)):
                a = sw * sgn; J["hp" + side].rotation_euler = (R(-30 * a), 0, 0); J["kn" + side].rotation_euler = (R(max(0, 38 * (-math.cos(ph) * sgn)) if a < 0.3 else 6), 0, 0)
                J["an" + side].rotation_euler = (R(8 * a), 0, 0); J["sh" + side].rotation_euler = (R(26 * a), 0, 0); J["el" + side].rotation_euler = (R(-14 - 12 * max(0, a)), 0, 0)

    def seat_pose(self, t, seat_h, reach, key_z, type_f=None, lean=6.0, back=0.06, arms=None):
        """Sitting at a desk, solved from world measurements so the body fits the chair and keyboard.
        t: 0 = standing, 1 = seated with hands on the keyboard (in between = the sit-down transition).
        seat_h: cushion top (m above the floor). reach: forward distance from the avatar root (seat centre) to the keyboard home row.
        key_z: height of the knuckles on the keyboard. type_f: typing frame 0..3 or None. arms: 0..1 overrides how far the hands have reached the keys. back: how far the hips sit behind the seat centre.
        Sign convention: a rotation about X by a positive angle swings a downward limb BACKWARD (+Y), so forward is negative."""
        J, R, D = self.J, math.radians, math.degrees
        self.reset()
        ease = lambda a, b, u: a + (b - a) * u
        u = max(0.0, min(1.0, t)); u_legs = min(1.0, u * 1.3); u_arms = max(0.0, (u - 0.6) / 0.4) if arms is None else max(0.0, min(1.0, arms))
        # --- legs: thigh rotates forward, shin solved so the ankle stays at its standing height (feet flat on the floor)
        pel_z = ease(0.93, seat_h + 0.075, u_legs); J["pelvis"].location = (0, ease(0, back, u_legs), pel_z)
        hip_a = ease(0.0, -86.0, u_legs)
        hip_z = pel_z - 0.05; knee_z = hip_z - THIGH * math.cos(R(hip_a))
        c = max(-1.0, min(1.0, (knee_z - ANKLE_Z) / SHIN)); shin_world = D(math.acos(c))      # positive: the knee is ahead of the planted foot (a squat, not a plank); vertical once seated
        for sd in "LR":
            J["hp" + sd].rotation_euler = (R(hip_a), 0, R(2.5 if sd == "L" else -2.5) * u_legs)    # knees slightly apart
            J["kn" + sd].rotation_euler = (R(shin_world - hip_a), 0, 0)
            J["an" + sd].rotation_euler = (R(-shin_world), 0, 0)                                 # sole stays parallel to the floor
        # --- torso leans toward the screen; head looks slightly down at the monitor
        T = ease(0.0, lean, u); J["torso"].rotation_euler = (R(T), 0, 0); J["head"].rotation_euler = (R(-T * 0.5 + 3 * u), 0, 0)
        # --- arms: two-bone IK in the sagittal plane onto the keyboard home row
        up, fo = 0.2, 0.30
        sh_y = ease(0, back, u_legs) - 0.5 * math.sin(R(T)); sh_z = pel_z + 0.08 + 0.5 * math.cos(R(T))
        F = sh_y + reach; Dz = key_z - sh_z; d = min(up + fo - 0.01, math.hypot(F, Dz))
        phi_t = math.atan2(F, -Dz)
        alpha = math.acos(max(-1, min(1, (up * up + d * d - fo * fo) / (2 * up * d))))
        beta = math.acos(max(-1, min(1, (fo * fo + d * d - up * up) / (2 * fo * d))))
        phi1, phi2 = phi_t - alpha, phi_t + beta         # absolute angles from straight down toward forward
        for sd in "LR":
            wob = 0.0 if type_f is None else math.sin((type_f / 4) * math.tau + (0 if sd == "L" else math.pi))
            s_rot = ease(-T, -D(phi1) - T, u_arms); e_rot = ease(-6 * u, D(phi1) - D(phi2) + 2.5 * wob, u_arms)
            J["sh" + sd].rotation_euler = (R(s_rot), 0, R(3 if sd == "L" else -3) * u_arms)
            J["el" + sd].rotation_euler = (R(e_rot), 0, 0)
            J["wr" + sd].rotation_euler = (R(ease(0, D(phi2) - 78 + 8 * wob, u_arms)), 0, 0)   # hand turns palm-down over the keys
