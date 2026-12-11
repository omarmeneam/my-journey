"""V2.1 art pass (final): places the zone-by-stage dressing into layout/study_v2.json. Idempotent: every entry it owns has the id prefix v21_.
Early = base layout (stage 1), Established = stages["2"], Advanced = stages["3"]; coordinates are the game's (x down-right, y down-left, z up, metres).
Progression is cumulative and changes the whole room: equipment moves in over the stages (the CRT, laptop, wide monitor and bench keyboard leave the Early room),
the rack fills up, walls and floor gain conduits, trays, cables, coils and papers. Early floor cables/papers are baked into the shell (no extra textures);
later stages use small, tightly bounded sprite groups. Also writes docs/V2_1_PLACEMENT.md (the placement inventory)."""
import json, math, os, random
HERE = os.path.dirname(os.path.abspath(__file__)); LAY = os.path.join(HERE, "..", "layout", "study_v2.json")
L = json.load(open(LAY, encoding="utf-8"))
OWN = "v21_"
def clean(lst): return [e for e in lst if not str(e.get("id", "")).startswith(OWN)]
for key in ("props", "scripted", "primitives", "cables", "scatter"): L[key] = clean(L.get(key, []))
L["extraLights"] = clean(L.get("extraLights", []))
for s in ("2", "3"):
    for key in ("props", "scripted", "primitives", "cables", "extraLights"): L["stages"][s][key] = clean(L["stages"][s].get(key, []))
INV = []
def put(st, key, e, zone=None, what=None):
    (L if st == 1 else L["stages"][str(st)]).setdefault(key, []).append(e)
    if zone and what: INV.append((zone, st, what))
BLK, DG, ST, PAP, KRA, TEAL, MUS, RED, NAVY, GRN, CRM, WOOD, ORN, LGR = ((0.05, 0.055, 0.06), (0.1, 0.11, 0.12), (0.33, 0.35, 0.38), (0.64, 0.62, 0.54), (0.36, 0.25, 0.14), (0.05, 0.2, 0.22), (0.55, 0.38, 0.08), (0.42, 0.07, 0.05),
    (0.05, 0.09, 0.24), (0.08, 0.26, 0.13), (0.6, 0.55, 0.4), (0.28, 0.17, 0.08), (0.6, 0.24, 0.05), (0.5, 0.52, 0.54))
DESK = 0.788
SHEETS = ["sheet_diag1", "sheet_diag2", "sheet_text1", "sheet_text2", "sheet_table", "sheet_sketch", "sheet_circuit", "sheet_note", "sheet_diag3", "sheet_text3"]
_rng = random.Random(21)
def blk(st, zone, i, pos, size, col, grp=None, rot=0, what=None, **kw):
    e = {"id": OWN + i, "kind": "block", "pos": list(pos), "size": list(size), "rot": rot, "color": list(col)}
    if grp: e["group"] = OWN + grp
    e.update(kw); put(st, "primitives", e, zone, what); return e
def cyl(st, zone, i, pos, r, h, col, grp=None, axis="z", what=None, **kw):
    e = {"id": OWN + i, "kind": "cyl", "pos": list(pos), "r": r, "h": h, "axis": axis, "color": list(col)}
    if grp: e["group"] = OWN + grp
    e.update(kw); put(st, "primitives", e, zone, what); return e
def nbk(st, zone, i, pos, rot, cover, grp, what=None, **kw):
    e = {"id": OWN + i, "kind": "notebook", "pos": list(pos), "rot": rot, "cover": list(cover), "group": OWN + grp}; e.update(kw); put(st, "primitives", e, zone, what); return e
def card(st, zone, i, pos, size, tex, rot=180, grp=None, what=None, **kw):
    e = {"id": OWN + i, "kind": "card", "pos": list(pos), "size": list(size), "tex": tex, "rot": rot}
    if grp: e["group"] = OWN + grp; e["layer"] = "wall"
    e.update(kw); put(st, "primitives", e, zone, what); return e
def led(st, zone, i, pos, col, grp, strength=22, size=(0.014, 0.014, 0.014), what=None, light="signal", **kw):
    return blk(st, zone, i, pos, size, col, grp, rot=0, emit={"group": light, "strength": strength}, bevel=0, what=what, **kw)
def cab(st, zone, i, pts, color, grp, r=0.009, layer="prop", sl="wall", what=None, **kw):
    e = {"id": OWN + i, "layer": layer, "color": color, "radius": r, "points": [list(p) for p in pts]}
    if layer != "shell": e["group"] = OWN + grp; e["spriteLayer"] = sl
    e.update(kw); put(st, "cables", e, zone, what)
def fcab(st, zone, i, pts2, color, grp=None, r=0.01, what=None, z=0.012, wob=0.05):
    """A floor cable: waypoints (x, y) become a gently meandering run lying on the floor. Stage 1 floor cables are baked into the shell; later ones are small floor-layer sprites."""
    pts = []
    for k in range(len(pts2) - 1):
        (x0, y0), (x1, y1) = pts2[k], pts2[k + 1]; dx, dy = x1 - x0, y1 - y0; ln = math.hypot(dx, dy) or 1; nx, ny = -dy / ln, dx / ln; off = wob * ln * (1 if k % 2 == 0 else -1) * _rng.uniform(0.5, 1.2)
        pts.append((x0, y0, z)); pts.append((x0 + dx / 2 + nx * off, y0 + dy / 2 + ny * off, z))
    pts.append((*pts2[-1], z))
    cab(st, zone, i, pts, color, grp, r, "shell" if st == 1 else "prop", "floor", what)
def sheet(st, zone, i, pos, size, tex, rot, grp=None, z=0.0, what=None, **kw):
    e = {"id": OWN + i, "kind": "sheet", "pos": [pos[0], pos[1], z], "size": list(size), "tex": tex, "rot": rot}
    if grp:
        e["group"] = OWN + grp
        if z == 0.0: e["layer"] = kw.pop("layer", "floor")
    elif st == 1: e["shell"] = True
    e.update(kw); put(st, "primitives", e, zone, what); return e
def crumple(st, zone, i, pos, grp=None, z=0.0, what=None, **kw):
    e = {"id": OWN + i, "kind": "crumple", "pos": [pos[0], pos[1], z], "color": [0.62, 0.6, 0.54], "r": 0.04, "seed": _rng.randint(1, 99)}
    if grp:
        e["group"] = OWN + grp
        if z == 0.0: e["layer"] = "floor"
    elif st == 1: e["shell"] = True
    e.update(kw); put(st, "primitives", e, zone, what); return e
def coil(st, zone, i, pos, R, col, grp, z=0.0, n=3, what=None, **kw):
    e = {"id": OWN + i, "kind": "coil", "pos": [pos[0], pos[1], z], "R": R, "n": n, "color": list(col), "group": OWN + grp}
    if z == 0.0: e["layer"] = "floor"
    e.update(kw); put(st, "primitives", e, zone, what); return e
def conduit(st, zone, i, p0, p1, r, col, grp, what=None, **kw):
    """A conduit between two points that share two coordinates (axis aligned): z, game-x or game-y runs."""
    (x0, y0, z0), (x1, y1, z1) = p0, p1
    if abs(z1 - z0) > 1e-6: cyl(st, zone, i, ((x0 + x1) / 2, (y0 + y1) / 2, min(z0, z1)), r, abs(z1 - z0), col, grp, "z", what, metal=0.5, layer="wall", **kw)
    elif abs(x1 - x0) > 1e-6: cyl(st, zone, i, ((x0 + x1) / 2, y0, z0 - r), r, abs(x1 - x0), col, grp, "x", what, metal=0.5, layer="wall", **kw)
    else: cyl(st, zone, i, (x0, (y0 + y1) / 2, z0 - r), r, abs(y1 - y0), col, grp, "y", what, metal=0.5, layer="wall", **kw)
def relocate(eid, stage, **ch):
    """Move a base prop out of the Early room into stage N (or update it there when it was moved by an earlier run)."""
    for key in ("props", "scripted"):
        for e in L[key]:
            if e["id"] == eid:
                L[key].remove(e); e.update(ch); L["stages"][str(stage)].setdefault(key, []).append(e); return
    for s in ("2", "3"):
        for key in ("props", "scripted"):
            for e in L["stages"][s].get(key, []):
                if e["id"] == eid: e.update(ch); return
    raise KeyError(eid)
def base(eid, **ch):
    for key in ("props", "scripted", "primitives", "cables"):
        for e in L[key]:
            if e["id"] == eid: e.update(ch); return
    raise KeyError(eid)

# ================================================================= edits to the base room (Early is deliberately modest)
L["scatter"] = [s for s in L["scatter"] if s.get("group") != "desk_a_stuff"]
base("mug_main", pos=[5.44, 0.6, DESK]) if any(e["id"] == "mug_main" for k in ("props", "scripted", "primitives") for e in L[k]) else None
try: base("photo", pos=[0.9, 2.02, DESK], facing="E")
except KeyError: relocate("photo", 1, pos=[0.9, 2.02, DESK], facing="E")
base("cab_d3", group="desk_cables_c")
L["lightbar"] = {"box": [5.2, 6.95, 0.018, 0.05, 1.62, 1.645], "strength": 0.3, "lightPos": [6.0, 0.35, 1.52], "lightEnergy": 7, "lightRot": [0, 0, 0]}    # the one slim red-orange tube above and behind the hero desk
base("rack1", slots=[0, 1, 2, 3])                                                                                                 # Early: a modest rack, four modules, five empty slots
# the bench equipment arrives later: CRT -> planning desk (Established), laptop -> bench (Established), wide monitor + keyboard -> bench (Advanced)
relocate("tv_crt", 2, pos=[0.3, 2.2, DESK], facing="E", rotate=0, until=2, attach="desk_c")
relocate("laptop", 2, pos=[4.1, 0.72, DESK], attach="desk_b")
relocate("mon_wide", 3, pos=[3.9, 0.42, DESK], attach="desk_b"); relocate("keyboard", 3, pos=[3.95, 0.84, DESK], attach="desk_b")
for key in ("props", "scripted"):
    for e in L[key]:
        if e["id"] == "notepads": e["until"] = 1       # replaced by the older computer on the planning desk

# ================================================================= ZONE A: hero workstation (desk_a, x 4.9..6.9, y 0.05..1.0, top z 0.788)
A = "A hero desk"
nbk(1, A, "a_nb", (5.17, 0.86, DESK), 6, (0.1, 0.14, 0.18), "a1", "open technical notebook left of the keyboard")
cyl(1, A, "a_pen", (5.3, 0.92, DESK + 0.018), 0.0045, 0.14, (0.04, 0.04, 0.05), "a1", axis="x", what="pen on the notebook")
cyl(1, A, "a_coaster", (5.44, 0.6, DESK), 0.05, 0.004, (0.07, 0.08, 0.09), "a1", what="coaster under the mug")
blk(1, A, "a_man1", (5.4, 0.2, DESK), (0.21, 0.15, 0.024), (0.06, 0.22, 0.27), "a1", rot=4, what="two manuals at the rear of the desk")
blk(1, A, "a_man2", (5.4, 0.2, DESK + 0.024), (0.19, 0.14, 0.02), KRA, "a1", rot=-9)
blk(1, A, "a_hub", (6.28, 0.14, DESK), (0.09, 0.05, 0.016), BLK, "a1", what="USB hub with a green link LED, loose adapter")
led(1, A, "a_hub_led", (6.31, 0.165, DESK + 0.016), (0.3, 1, 0.4), "a1", 14, (0.008, 0.008, 0.004))
blk(1, A, "a_adapt", (6.14, 0.14, DESK), (0.035, 0.02, 0.012), DG, "a1", rot=10)
cab(1, A, "a_cabm", [[6.0, 0.36, DESK + 0.01], [6.2, 0.3, DESK + 0.006], [6.45, 0.3, DESK + 0.006]], "black", "a1", 0.007, sl=None, what="cable run: monitor to computer tower (on the desk)")
cab(1, A, "a_cabk", [[5.9, 0.7, DESK + 0.005], [6.1, 0.55, DESK + 0.005], [6.3, 0.4, DESK + 0.005]], "grey", "a1", 0.006, sl=None, what="keyboard cable")
blk(1, A, "a_strip", (6.96, 0.2, 0.0), (0.07, 0.3, 0.04), (0.82, 0.8, 0.74), "a1pow", layer="wall", what="under-desk power strip")
led(1, A, "a_strip_led", (6.96, 0.28, 0.04), (1, 0.3, 0.12), "a1pow", 12, (0.01, 0.01, 0.004))
cab(1, A, "a_cab1", [[5.8, 0.3, 0.79], [5.78, 0.12, 0.5], [6.2, 0.12, 0.13], [6.95, 0.17, 0.045]], "grey", "desk_cables", 0.008, what="cables behind the tower and monitor, down the wall into the power strip")
cab(1, A, "a_cab2", [[6.62, 0.3, 0.79], [6.8, 0.11, 0.55], [6.95, 0.11, 0.2], [6.97, 0.24, 0.05]], "black", "desk_cables", 0.009)
fcab(1, A, "a_f_under", [(6.9, 0.35), (6.3, 0.28), (5.6, 0.32), (5.1, 0.25)], "black", r=0.011, what="cables under the workstation (baked into the floor)")
for i, (xx, zz, c, r_) in enumerate(((5.6, 1.28, (0.9, 0.78, 0.2), 6), (5.64, 1.12, (0.85, 0.3, 0.4), -9), (6.4, 1.3, (0.35, 0.75, 0.8), 4))):
    put(1, "primitives", {"id": OWN + f"a_note{i}", "kind": "note", "pos": [xx, 0.012, zz], "rot": r_, "color": list(c), "group": "wall_clutter"}, A if i == 0 else None, "sticky notes around the monitor frame" if i == 0 else None)
# Established
nbk(2, A, "a2_nb2", (5.75, 0.18, DESK + 0.001), 90, (0.2, 0.12, 0.1), "a2", "more open notes beside the second monitor", attach="desk_a")
blk(2, A, "a2_drive", (6.8, 0.74, DESK), (0.09, 0.14, 0.022), (0.08, 0.09, 0.1), "a2", rot=12, what="external drive, docking hub, speaker", attach="desk_a")
blk(2, A, "a2_dock", (6.4, 0.14, DESK), (0.16, 0.06, 0.03), DG, "a2", attach="desk_a")
led(2, A, "a2_dock_led", (6.44, 0.172, DESK + 0.03), (0.3, 0.8, 1.0), "a2", 12, (0.012, 0.004, 0.004), attach="desk_a")
blk(2, A, "a2_spk1", (6.9, 0.3, DESK), (0.07, 0.07, 0.15), (0.08, 0.085, 0.09), "a2", attach="desk_a")
cyl(2, A, "a2_bundle", (5.9, 0.075, 1.02), 0.014, 0.8, BLK, "a2", axis="x", what="cable bundle behind the monitors", attach="desk_a")
cab(2, A, "a2_cab_mon", [[5.28, 0.3, DESK + 0.01], [5.4, 0.12, DESK + 0.005], [5.9, 0.1, DESK + 0.005], [6.38, 0.14, DESK + 0.02]], "teal", "a2", 0.006, sl=None, what="second monitor connected to the dock")
blk(2, A, "a2_tray", (5.9, 0.35, 0.6), (1.4, 0.18, 0.04), ST, "a2tray", metal=0.6, layer="wall", what="shallow under-desk cable tray", attach="desk_a")
blk(2, A, "a2_strip2", (4.95, 0.3, 0.0), (0.06, 0.3, 0.04), (0.7, 0.68, 0.62), "a2pow", layer="wall", what="second power strip under the bench with cables", attach="desk_a")
led(2, A, "a2_strip2_led", (4.95, 0.38, 0.04), (0.3, 1, 0.4), "a2pow", 12, (0.01, 0.01, 0.004), attach="desk_a")
cab(2, A, "a2_cab_under", [[4.95, 0.35, 0.04], [4.5, 0.2, 0.03], [3.9, 0.22, 0.02], [3.3, 0.3, 0.02]], "grey", "a2pow", 0.009, "wall")
blk(2, A, "a2_bin", (7.2, 0.92, 0.0), (0.3, 0.26, 0.22), (0.09, 0.1, 0.11), "a2bin", what="side storage bin with accessories (inside the blocked tool-chest cell)", attach="tool_chest")
blk(2, A, "a2_bin_lid", (7.2, 0.92, 0.22), (0.31, 0.27, 0.02), (0.07, 0.09, 0.1), "a2bin")
blk(2, A, "a2_bin_lbl", (7.2, 1.056, 0.1), (0.14, 0.003, 0.07), (0.7, 0.68, 0.6), "a2bin")
sheet(2, A, "a2_sh1", (5.0, 0.62), (0.18, 0.25), "sheet_diag1", -8, "a2s", DESK, what="printed diagram and notes beside the second monitor", attach="desk_a")
sheet(2, A, "a2_sh2", (5.25, 0.98), (0.16, 0.22), "sheet_note", 14, "a2s", DESK, attach="desk_a")
# Advanced
blk(3, A, "a3_riser", (5.95, 0.4, DESK), (0.7, 0.28, 0.04), BLK, "a3", what="monitor riser under the primary screen (still the largest)", attach="desk_a")
blk(3, A, "a3_diag", (6.82, 0.7, DESK), (0.13, 0.17, 0.05), (0.1, 0.11, 0.12), "a3", rot=-10, what="diagnostic/status device", attach="desk_a")
led(3, A, "a3_diag_scr", (6.8, 0.78, DESK + 0.05), (0.55, 0.85, 0.9), "a3", 10, (0.08, 0.05, 0.004), light="screens", attach="desk_a")
blk(3, A, "a3_tray", (5.2, 0.22, DESK), (0.2, 0.12, 0.03), ST, "a3", metal=0.5, what="patch/adapter tray with labelled adapters", attach="desk_a")
for j in range(4): blk(3, A, f"a3_ad{j}", (5.14 + 0.04 * j, 0.22, DESK + 0.03), (0.026, 0.05, 0.014), [CRM, ORN, TEAL, NAVY][j], "a3", rot=j * 7, attach="desk_a")
blk(3, A, "a3_ref1", (5.05, 0.52, DESK), (0.2, 0.15, 0.03), (0.4, 0.38, 0.3), "a3", rot=-6, what="stacked technical manuals", attach="desk_a")
blk(3, A, "a3_ref2", (5.05, 0.52, DESK + 0.03), (0.18, 0.14, 0.025), (0.06, 0.2, 0.24), "a3", rot=8, attach="desk_a")
sheet(3, A, "a3_sk", (5.46, 0.99), (0.18, 0.25), "sheet_sketch", 15, "a3", DESK, what="project sketches on the desk", attach="desk_a")
for j in range(3): blk(3, A, f"a3_clip{j}", (5.22 + 0.5 * j, 0.1, 0.86 + 0.18 * j), (0.02, 0.02, 0.02), ST, "a3", metal=0.7, what="cable clips on the back of the desk" if j == 0 else None, attach="desk_a")
cab(3, A, "a3_cab_x1", [[6.0, 0.9, 0.012], [5.9, 0.6, 0.012], [5.5, 0.4, 0.012], [5.2, 0.3, 0.012]], "red", "a3u", 0.009, "floor", what="several overlapping cable routes beneath the main workstation")
cab(3, A, "a3_cab_x2", [[6.8, 0.8, 0.012], [6.3, 0.55, 0.012], [5.6, 0.7, 0.012], [5.1, 0.5, 0.012]], "black", "a3u", 0.011, "floor")
cab(3, A, "a3_cab_x3", [[6.9, 0.45, 0.012], [6.5, 0.9, 0.012], [6.1, 0.75, 0.012], [5.7, 0.9, 0.012]], "grey", "a3u", 0.008, "floor")
cab(3, A, "a3_cab_dev", [[6.82, 0.62, DESK + 0.01], [6.7, 0.35, DESK + 0.005], [6.56, 0.2, DESK + 0.005]], "orange", "a3", 0.006, sl=None, what="cables joining the engineering devices on the desk", attach="desk_a")
cab(3, A, "a3_cab_dev2", [[5.2, 0.24, DESK + 0.03], [5.0, 0.3, DESK + 0.01], [4.8, 0.55, DESK + 0.005], [4.6, 0.6, DESK + 0.005]], "green", "a3", 0.006, sl=None, what="cable run between the two work areas", attach="desk_a")

# ================================================================= ZONE B: planning desk (desk_c, x 0.05..1.0, y 1.2..3.2) and the left wall above it
B = "B planning desk"
nbk(1, B, "b_nb", (0.82, 2.76, DESK), 90, (0.18, 0.12, 0.08), "b1", "open notebook with diagram pages")
sheet(1, B, "b_s1", (0.22, 2.5), (0.21, 0.297), "sheet_text1", 4, "b1", DESK, what="loose printed sheets at the rear of the desk")
sheet(1, B, "b_s2", (0.24, 2.68), (0.21, 0.297), "sheet_diag2", -7, "b1", DESK)
cyl(1, B, "b_pen1", (0.74, 1.85, DESK), 0.0045, 0.15, (0.55, 0.1, 0.07), "b1", axis="y", what="pens, small closed binder")
cyl(1, B, "b_pen2", (0.72, 1.9, DESK), 0.0045, 0.15, (0.05, 0.05, 0.06), "b1", axis="y")
blk(1, B, "b_bind", (0.9, 3.1, DESK), (0.2, 0.28, 0.035), (0.08, 0.1, 0.16), "b1", rot=3)
blk(1, B, "b_org", (0.2, 1.95, DESK), (0.11, 0.2, 0.06), (0.12, 0.13, 0.14), "b1org", until=1, what="desk organizer")
for j in range(3): cyl(1, B, f"b_org_p{j}", (0.18 + 0.02 * (j % 2), 1.9 + 0.04 * j, DESK + 0.06), 0.004, 0.08, [(0.7, 0.2, 0.1), BLK, (0.2, 0.5, 0.6)][j], "b1org")
card(1, B, "b_sk1", (0.012, 1.25, 1.75), (0.3, 0.22), "card_sketch", 180, what="two pinned planning sketches")
card(1, B, "b_sk2", (0.012, 1.6, 1.6), (0.28, 0.2), "card_circuit", 180)
blk(1, B, "b_rail", (0.03, 2.4, 1.2), (0.03, 0.75, 0.035), ST, "b1rail", metal=0.6, layer="wall", what="wall rail with tools")
for j, (yy, h_) in enumerate(((2.15, 0.16), (2.3, 0.13), (2.45, 0.18), (2.62, 0.12))): blk(1, B, f"b_tool{j}", (0.06, yy, 1.2 - h_), (0.025, 0.03, h_), [ORN, DG, LGR, MUS][j], "b1rail", metal=0.2, layer="wall")
conduit(1, B, "b_cond", (0.04, 3.42, 0.35), (0.04, 3.42, 2.78), 0.02, LGR, "b1cond", what="left wall: electrical conduit from the pipes down to an outlet, clips, junction box")
blk(1, B, "b_outlet", (0.03, 3.42, 0.3), (0.03, 0.1, 0.1), (0.8, 0.78, 0.72), "b1cond", layer="wall")
blk(1, B, "b_jbox", (0.045, 3.42, 1.9), (0.06, 0.13, 0.13), (0.16, 0.17, 0.19), "b1cond", metal=0.5, layer="wall")
for j in range(4): blk(1, B, f"b_clip{j}", (0.05, 3.42, 0.7 + 0.5 * j), (0.03, 0.05, 0.03), ST, "b1cond", metal=0.6, layer="wall")
cab(1, B, "b_cab_out", [[0.25, 3.0, DESK + 0.005], [0.12, 3.15, 0.5], [0.07, 3.38, 0.34]], "black", "b1cond", 0.008, "wall", what="planning desk cable to its nearest power outlet")
cab(1, B, "b_cab_hang", [[0.05, 3.42, 2.0], [0.12, 3.5, 1.75], [0.1, 3.62, 1.6]], "grey", "b1cond", 0.007, "wall", what="hanging spare cable")
fcab(1, B, "b_f_desk", [(0.6, 3.3), (1.1, 3.1), (1.35, 2.7)], "black", r=0.009, what="floor run from the planning desk")
# Established
blk(2, B, "b2_bind0", (0.2, 1.4, DESK), (0.07, 0.06, 0.3), (0.35, 0.1, 0.08), "b2", what="2-3 binders at the rear", attach="desk_c")
blk(2, B, "b2_bind1", (0.2, 1.47, DESK), (0.07, 0.06, 0.3), (0.06, 0.2, 0.24), "b2", attach="desk_c")
blk(2, B, "b2_bind2", (0.2, 1.54, DESK), (0.07, 0.06, 0.3), (0.12, 0.12, 0.16), "b2", attach="desk_c")
cyl(2, B, "b2_roll", (0.62, 1.4, DESK), 0.03, 0.46, (0.62, 0.6, 0.52), "b2", axis="y", what="rolled plan, markers, parts tray", attach="desk_c")
blk(2, B, "b2_marker", (0.9, 1.55, DESK), (0.09, 0.09, 0.07), (0.12, 0.13, 0.14), "b2", attach="desk_c")
for j, c_ in enumerate(((0.7, 0.2, 0.1), (0.2, 0.5, 0.6), (0.1, 0.1, 0.12))): cyl(2, B, f"b2_mk{j}", (0.88 + 0.02 * j, 1.53 + 0.02 * j, DESK + 0.07), 0.006, 0.09, c_, "b2", attach="desk_c")
blk(2, B, "b2_tray", (0.92, 1.9, DESK), (0.12, 0.2, 0.02), DG, "b2", attach="desk_c")
for j in range(6): blk(2, B, f"b2_part{j}", (0.9 + 0.03 * (j % 2), 1.84 + 0.035 * (j // 2), DESK + 0.02), (0.014, 0.022, 0.012), [ORN, BLK, TEAL, MUS, BLK, LGR][j], "b2", rot=j * 17, attach="desk_c")
put(2, "scripted", {"id": OWN + "b2_kb", "kind": "keyboard", "pos": [0.72, 2.2, DESK], "facing": "E", "footprint": [0.15, 0.44], "attach": "desk_c"}, B, "older computer (CRT) with its keyboard: the planning desk becomes a second technical workstation")
cab(2, B, "b2_cab_crt", [[0.18, 2.35, DESK + 0.01], [0.1, 2.55, 0.6], [0.09, 2.9, 0.3], [0.08, 3.38, 0.32]], "black", "b2c", 0.008, "wall", what="the older computer's cables run to the outlet")
card(2, B, "b2_pin", (0.012, 2.4, 1.85), (1.1, 0.72), "screen_pinboard", 180, "b2wall", what="wall pinboard: schematic-like cards and a project timeline (original)")
blk(2, B, "b2_pin_fr", (0.01, 2.4, 1.46), (0.03, 1.14, 0.03), ST, "b2wall", metal=0.6, layer="wall")
for j, yy in enumerate((1.95, 2.35, 2.75)): blk(2, B, f"b2_clipnote{j}", (0.025, yy, 1.45), (0.004, 0.05, 0.05), [(0.9, 0.78, 0.2), (0.35, 0.75, 0.8), (0.85, 0.3, 0.4)][j], "b2wall", layer="wall")
sheet(2, B, "b2_sh1", (0.7, 2.95), (0.2, 0.28), "sheet_table", 12, "b2s", DESK, what="open documents and printed tables on the planning desk", attach="desk_c")
sheet(2, B, "b2_sh2", (0.5, 3.1), (0.2, 0.28), "sheet_circuit", -15, "b2s", DESK, attach="desk_c")
# Advanced
blk(3, B, "b3_encl", (0.22, 1.7, DESK), (0.14, 0.2, 0.07), (0.1, 0.12, 0.14), "b3", what="small project enclosure, component organizer, stacked folders", attach="desk_c")
blk(3, B, "b3_comp", (0.62, 1.55, DESK), (0.12, 0.2, 0.05), DG, "b3", attach="desk_c")
for j in range(4): blk(3, B, f"b3_cmp{j}", (0.58 + 0.04 * (j % 2), 1.5 + 0.09 * (j // 2), DESK + 0.05), (0.03, 0.03, 0.008), [TEAL, ORN, MUS, NAVY][j], "b3", attach="desk_c")
blk(3, B, "b3_fold1", (0.6, 2.95, DESK), (0.24, 0.31, 0.03), (0.5, 0.45, 0.3), "b3", rot=-3, attach="desk_c")
blk(3, B, "b3_fold2", (0.6, 2.95, DESK + 0.03), (0.23, 0.3, 0.025), (0.12, 0.3, 0.32), "b3", rot=5, attach="desk_c")
sheet(3, B, "b3_sh1", (0.84, 2.25), (0.2, 0.28), "sheet_diag3", 8, "b3", DESK, what="technical drawings beside the equipment", attach="desk_c")
sheet(3, B, "b3_sh2", (0.9, 2.62), (0.2, 0.28), "sheet_text3", -20, "b3", DESK, attach="desk_c")
blk(3, B, "b3_shelf", (0.14, 2.35, 2.32), (0.28, 1.3, 0.03), WOOD, "b3shelf", what="shallow upper shelf with manuals and labelled boxes", layer="wall")
for yy in (1.8, 2.9): blk(3, B, f"b3_br{int(yy * 10)}", (0.05, yy, 2.2), (0.04, 0.03, 0.13), ST, "b3shelf", metal=0.6, layer="wall")
for j, (yy, c_, h_) in enumerate(((1.8, KRA, 0.2), (2.15, TEAL, 0.17), (2.5, (0.5, 0.45, 0.3), 0.22))): blk(3, B, f"b3_box{j}", (0.14, yy, 2.35), (0.2, 0.28, h_), c_, "b3shelf", rot=2 * j, layer="wall")
for j in range(6): blk(3, B, f"b3_man{j}", (0.14, 2.7 + 0.04 * j, 2.35), (0.17, 0.03, 0.2 - 0.01 * j), [NAVY, MUS, TEAL, RED, CRM, DG][j], "b3shelf", layer="wall")
card(3, B, "b3_draw1", (0.016, 1.25, 1.25), (0.3, 0.22), "card_circuit2", 180, "b3wall", what="more pinned technical drawings")
card(3, B, "b3_draw2", (0.016, 1.6, 1.15), (0.28, 0.2), "card_flow", 180, "b3wall")
card(3, B, "b3_draw3", (0.016, 1.0, 1.5), (0.26, 0.2), "card_timeline", 180, "b3wall")
put(3, "scripted", {"id": OWN + "b3_mon", "kind": "monitor", "pos": [0.3, 2.2, DESK], "facing": "E", "size": [0.5, 0.3], "tex": "screen_code3", "footprint": [0.2, 0.55], "lift": 0.14, "gain": 0.7, "attach": "desk_c"}, B, "the old CRT is replaced by a modern display on the planning desk (the CRT is repurposed on the bench)")
put(3, "scripted", {"id": OWN + "b3_kb", "kind": "keyboard", "pos": [0.72, 2.2, DESK], "facing": "E", "footprint": [0.15, 0.44], "attach": "desk_c"})
for j, yy in enumerate((2.55, 2.85)):
    cab(3, B, f"b3_wall{j}", [[0.05, yy, 2.2], [0.1 + 0.03 * j, yy + 0.05, 1.9], [0.07, yy, 1.5]], ["red", "orange"][j], "b3wall", 0.007, "wall", what="wall cable drops to the secondary workstation" if j == 0 else None)

# ================================================================= ZONE C: reading corner (bookshelf x 0..0.6 y 4..5.4, trophy shelf y 3.2..3.8, armchair, drum)
C = "C reading corner"
blk(1, C, "c_box", (0.3, 5.18, 0.04), (0.3, 0.3, 0.22), KRA, "c1", what="one storage box and a loose notebook near the bookshelf")
blk(1, C, "c_box_lbl", (0.455, 5.18, 0.14), (0.003, 0.12, 0.06), (0.7, 0.68, 0.6), "c1")
nbk(1, C, "c_nb", (1.4, 5.25, 0.45), 20, (0.18, 0.1, 0.08), "c1", "open notebook on the armchair seat")
blk(1, C, "c_blanket", (1.62, 5.52, 0.43), (0.3, 0.42, 0.05), (0.14, 0.34, 0.36), "c1", rot=-12, what="blanket on the armchair")
blk(1, C, "c_blanket2", (1.62, 5.52, 0.48), (0.28, 0.4, 0.03), (0.5, 0.3, 0.12), "c1", rot=-12)
cyl(1, C, "c_mug", (1.52, 6.48, 0.56), 0.036, 0.085, (0.55, 0.52, 0.46), "c1b", what="mug within reach on the side drum")
for j, (zz, yy, ln) in enumerate(((0.96, 5.02, 0.27), (1.66, 4.07, 0.33))):
    put(1, "primitives", {"id": OWN + f"c_row{j}", "kind": "bookrow", "pos": [0.24, yy, zz], "length": ln, "maxH": 0.26, "along": "y", "group": "shelf_books"}, C if j == 0 else None, "ordinary shelves filled with varied-height books (significant room left for later)" if j == 0 else None)
sheet(1, C, "c_sh1", (1.9, 4.6), (0.21, 0.297), "sheet_diag2", 25, what="papers around the reading corner")
sheet(1, C, "c_sh2", (2.3, 5.8), (0.21, 0.297), "sheet_text3", -15)
# Established
for j, c_ in enumerate((NAVY, GRN, MUS, DG, RED)): blk(2, C, f"c2_fold{j}", (0.3, 3.3 + 0.07 * j, 0.62), (0.2, 0.05, 0.27), c_, "c2", what="reference folders, bookends, labelled bins on the trophy shelf" if j == 0 else None, attach="trophy_shelf")
blk(2, C, "c2_bk1", (0.3, 3.64, 0.62), (0.1, 0.02, 0.2), ST, "c2", metal=0.6, attach="trophy_shelf")
blk(2, C, "c2_bin1", (0.3, 3.62, 0.13), (0.26, 0.24, 0.16), TEAL, "c2", attach="trophy_shelf")
blk(2, C, "c2_bin2", (0.3, 3.32, 0.13), (0.26, 0.2, 0.16), (0.55, 0.38, 0.08), "c2", attach="trophy_shelf")
for j in range(2): blk(2, C, f"c2_binlbl{j}", (0.435, 3.62 - 0.3 * j, 0.19), (0.003, 0.1, 0.05), (0.72, 0.7, 0.62), "c2", attach="trophy_shelf")
put(2, "primitives", {"id": OWN + "c2_floorstack", "kind": "bookstack", "pos": [0.28, 5.62, 0.0], "n": 5, "group": OWN + "c2f", "attach": "bookshelf"}, C, "a stack of books beside the chair against the wall")
blk(2, C, "c2_devs", (0.3, 4.12, 0.1), (0.22, 0.3, 0.1), (0.1, 0.11, 0.12), "c2b", what="electronic devices and storage on the lowest shelf", attach="bookshelf")
# Advanced
for j, c_ in enumerate((KRA, (0.4, 0.4, 0.4), TEAL)): blk(3, C, f"c3_arch{j}", (0.3, 4.2 + 0.4 * j, 2.0), (0.32, 0.34, 0.2), c_, "c3top", rot=2 * j, what="project archive boxes on top of the bookshelf" if j == 0 else None, attach="bookshelf")
for j, c_ in enumerate((NAVY, DG, TEAL, GRN, MUS, RED)): blk(3, C, f"c3_bind{j}", (0.3, 3.33 + 0.06 * j, 1.18), (0.2, 0.05, 0.3), c_, "c3", what="binders, manuals, component boxes and spare peripherals on the shelves" if j == 0 else None, attach="trophy_shelf")
blk(3, C, "c3_h1", (0.3, 3.5, 1.35), (0.24, 0.32, 0.05), (0.3, 0.28, 0.2), "c3", rot=3, attach="trophy_shelf")
blk(3, C, "c3_parts", (0.3, 4.5, 0.1), (0.24, 0.4, 0.1), (0.3, 0.22, 0.12), "c3b", what="boxed spare peripherals and components on the lowest shelf", attach="bookshelf")
blk(3, C, "c3_kb", (0.3, 4.95, 0.1), (0.18, 0.4, 0.03), DG, "c3b", attach="bookshelf")
sheet(3, C, "c3_sh1", (1.7, 4.0), (0.21, 0.297), "sheet_table", 32, "c3s", what="document stacks and papers by the shelves", attach="bookshelf")
sheet(3, C, "c3_sh2", (1.95, 4.3), (0.21, 0.297), "sheet_text2", -12, "c3s", zo=0.002, attach="bookshelf")
crumple(3, C, "c3_cr", (1.75, 4.45), "c3s", attach="bookshelf", what="a crumpled sheet")

# ================================================================= ZONE D: rear rack (rack1 at the corner x 0.1..0.7, y 0.08..0.83), window x 0.9..2.7 on the back wall
D = "D rear rack"
blk(1, D, "d_case", (0.45, 1.02, 0.0), (0.45, 0.3, 0.26), (0.12, 0.13, 0.15), "d1", what="one labelled storage case beside the rack; the rack itself starts with four modules", metal=0.3)
blk(1, D, "d_case_lbl", (0.45, 1.172, 0.12), (0.2, 0.003, 0.07), (0.72, 0.7, 0.62), "d1")
blk(1, D, "d_case_lat", (0.45, 1.173, 0.2), (0.07, 0.006, 0.025), ST, "d1", metal=0.8)
conduit(1, D, "d_cond", (0.78, 0.06, 0.0), (0.78, 0.06, 2.1), 0.022, LGR, "d1c", what="cable conduit descending beside the rack")
cyl(1, D, "d_cond_t", (0.78, 0.06, 2.1), 0.022, 0.6, LGR, "d1c", axis="x", metal=0.5, layer="wall")
blk(1, D, "d_pdu", (0.9, 0.05, 1.4), (0.12, 0.07, 0.12), (0.16, 0.17, 0.19), "d1c", metal=0.5, layer="wall", what="power distribution box")
fcab(1, D, "d_f_out", [(0.8, 0.3), (1.2, 0.5), (1.6, 0.3)], "black", r=0.01, what="rack power lead along the window wall to an outlet")
blk(1, D, "d_out2", (2.0, 0.03, 0.3), (0.1, 0.03, 0.1), (0.8, 0.78, 0.72), "d1c", layer="wall")
for j in range(5): blk(1, D, f"d_vent{j}", (0.4, 0.832, 1.7 + 0.028 * j), (0.28, 0.004, 0.008), (0.02, 0.022, 0.025), "d1v", what="rack vent slots, restrained LEDs" if j == 0 else None, attach="rack1")
led(1, D, "d_rled1", (0.62, 0.836, 1.62), (1, 0.15, 0.1), "d1v", 14, (0.01, 0.006, 0.01), attach="rack1")
led(1, D, "d_rled2", (0.58, 0.836, 1.62), (0.3, 1, 0.4), "d1v", 12, (0.01, 0.006, 0.01), attach="rack1")
# Established: more modules (slots 4-6), patch panel, switch, coloured leads, a tray over the window, a cable run to the bench
put(2, "scripted", {"id": OWN + "d2_mods", "kind": "rack", "pos": [0.4, 0.45, 0], "facing": "S", "w": 0.6, "d": 0.75, "h": 1.9, "units": 9, "seed": 17, "slots": [4, 5, 6], "noframe": True, "footprint": [0.6, 0.75], "attach": "rack1"}, D, "rack gains three active modules (slots 5-7), more lights")
blk(2, D, "d2_pp", (0.4, 0.83, 1.46), (0.5, 0.04, 0.09), (0.04, 0.045, 0.05), "d2", what="visible patch panel on the rack front", metal=0.4, attach="rack1")
for j in range(12): led(2, D, f"d2_pp{j}", (0.2 + 0.034 * j, 0.855, 1.485), [(0.9, 0.55, 0.15), (0.3, 1, 0.5)][j % 2], "d2", 10, (0.014, 0.004, 0.014), attach="rack1")
blk(2, D, "d2_sw", (0.45, 1.02, 0.26), (0.34, 0.2, 0.045), (0.07, 0.08, 0.09), "d2", what="network switch on the storage case", attach="rack1")
for j in range(8): led(2, D, f"d2_sw{j}", (0.31 + 0.035 * j, 1.122, 0.285), (0.3, 1, 0.5), "d2", 10, (0.012, 0.004, 0.01), attach="rack1")
for j, c_ in enumerate(("teal", "orange", "green", "blue")):
    cab(2, D, f"d2_lead{j}", [[0.32 + 0.05 * j, 1.1, 0.3], [0.3 + 0.05 * j, 1.14 + 0.05 * j, 0.6], [0.34 + 0.04 * j, 0.95, 1.1], [0.28 + 0.05 * j, 0.86, 1.46]], c_, "d2leads", 0.006, "wall", what="coloured patch leads with bends" if j == 0 else None)
blk(2, D, "d2_tray", (0.75, 0.03, 2.62), (2.1, 0.12, 0.05), ST, "d2tray", metal=0.7, layer="wall", what="slim cable tray above the window (the window stays clear)")
cab(2, D, "d2_tray_c", [[0.8, 0.07, 2.7], [1.4, 0.07, 2.72], [2.1, 0.07, 2.7], [2.7, 0.07, 2.72]], "black", "d2tray", 0.012, "wall")
fcab(2, D, "d2_f_bench", [(0.95, 0.4), (1.6, 0.45), (2.3, 0.3), (2.85, 0.5)], "grey", "d2f", r=0.011, what="cable run between the rack and the workbench")
# Advanced: modules in the last slots, a second low equipment stack, drawers, grouped leads, wall status display, a red beacon
put(3, "scripted", {"id": OWN + "d3_mods", "kind": "rack", "pos": [0.4, 0.45, 0], "facing": "S", "w": 0.6, "d": 0.75, "h": 1.9, "units": 9, "seed": 23, "slots": [7, 8], "noframe": True, "footprint": [0.6, 0.75], "attach": "rack1"}, D, "rack fully populated (slots 8-9 filled), more indicator lights")
blk(3, D, "d3_encl", (0.82, 0.5, 0.0), (0.22, 0.42, 0.46), (0.1, 0.11, 0.12), "d3", what="second compact equipment stack beside the rack", metal=0.4, attach="rack1")
led(3, D, "d3_encl_scr", (0.935, 0.5, 0.32), (0.5, 0.85, 0.9), "d3", 10, (0.004, 0.2, 0.05), light="screens", attach="rack1")
for j in range(3): led(3, D, f"d3_encl_l{j}", (0.935, 0.34 + 0.04 * j, 0.4), [(1, 0.15, 0.1), (0.9, 0.55, 0.15), (0.3, 1, 0.5)][j], "d3", 14, (0.004, 0.012, 0.012), attach="rack1")
blk(3, D, "d3_case2", (0.45, 1.02, 0.305), (0.4, 0.26, 0.2), (0.13, 0.14, 0.16), "d3", what="labelled storage drawers stacked on the case", metal=0.3, attach="rack1")
for j in range(3): blk(3, D, f"d3_drw{j}", (0.45, 1.153, 0.32 + 0.06 * j), (0.3, 0.006, 0.04), (0.2, 0.21, 0.23), "d3", attach="rack1")
cab(3, D, "d3_leads2", [[0.9, 0.7, 0.45], [0.95, 0.9, 0.8], [0.8, 0.95, 1.3], [0.68, 0.86, 1.52]], "white", "d3", 0.006, "wall", what="bundled network leads out of the rack")
cab(3, D, "d3_leads3", [[0.9, 0.7, 0.45], [0.98, 0.95, 0.7], [0.85, 1.0, 1.25], [0.64, 0.86, 1.58]], "teal", "d3", 0.006, "wall")
cab(3, D, "d3_leads4", [[0.3, 0.86, 1.9], [0.5, 1.0, 1.6], [0.2, 1.02, 1.0], [0.28, 0.99, 0.35]], "red", "d3", 0.006, "wall", what="more cables emerging from the rack")
cab(3, D, "d3_rack_up", [[0.2, 0.1, 1.9], [0.3, 0.07, 2.35], [0.6, 0.07, 2.6], [0.9, 0.07, 2.65]], "black", "d3", 0.012, "wall", what="power and network bundles rising to the cable tray")
blk(3, D, "d3_status", (0.014, 0.0, 2.02), (0.03, 0.3, 0.16), (0.07, 0.08, 0.09), "d3st", what="wall status display", layer="wall")
led(3, D, "d3_status_scr", (0.034, 0.05, 2.04), (0.45, 0.85, 0.9), "d3st", 8, (0.004, 0.26, 0.12), layer="wall")
led(3, D, "d3_beacon", (0.3, 0.1, 2.15), (1, 0.28, 0.1), "d3st", 26, (0.05, 0.05, 0.05), what="a restrained red beacon on the rack", layer="wall")
fcab(3, D, "d3_f_bundle", [(0.95, 0.55), (1.5, 0.7), (2.1, 0.55), (2.8, 0.75)], "black", "d3f", r=0.013, what="bundled power and network cables along the wall base")
fcab(3, D, "d3_f_bundle2", [(0.95, 0.62), (1.5, 0.76), (2.1, 0.62), (2.8, 0.82)], "blue", "d3f", r=0.008)

# ================================================================= ZONE E: floor, perimeter, foreground cart (cart x 6.5..7.2, y 4.6..5.8; blocked strip x 7.3..7.9, y 4..6)
E = "E floor and cart"
nbk(1, E, "e_nb", (3.0, 3.15, 0.012), 35, (0.2, 0.15, 0.1), "e1nb", "a notebook at the rug edge", layer="floor")
FLOOR1 = [("e_p0", (5.9, 2.35), "sheet_diag1", 12), ("e_p1", (3.3, 5.3), "sheet_text1", -20), ("e_p2", (5.6, 5.7), "sheet_sketch", 31), ("e_p3", (2.95, 2.7), "sheet_table", 70), ("e_p4", (3.15, 4.1), "sheet_note", -35),
          ("e_p5", (5.95, 3.2), "sheet_text2", 8), ("e_p6", (1.2, 1.7), "sheet_sketch", -25), ("e_p7", (1.35, 2.5), "sheet_circuit", 40), ("e_p8", (5.3, 1.6), "sheet_diag3", 15)]
for i, (nm, pos, tx, rt) in enumerate(FLOOR1): sheet(1, E, nm, pos, (0.21, 0.297), tx, rt, what="8-12 loose sheets and clusters around the rug, the desks and the reading area (printed diagrams and text, varied paper)" if i == 0 else None)
crumple(1, E, "e_cr1", (5.0, 1.9)); crumple(1, E, "e_cr2", (2.4, 2.2))
fcab(1, E, "e_loop", [(3.4, 1.28), (3.2, 1.45), (3.05, 1.2), (3.35, 1.1), (3.6, 1.32)], "black", r=0.011, what="loose cable loops near the equipment and the cart")
fcab(1, E, "e_loop2", [(6.2, 4.4), (6.0, 4.1), (5.75, 4.35), (6.0, 4.6), (6.25, 4.5)], "grey", r=0.01)
fcab(1, E, "e_f_wall", [(4.8, 0.1), (4.0, 0.14), (3.2, 0.1), (2.95, 0.2)], "black", r=0.012, what="cable run along the base of the brick wall")
blk(1, E, "e_tool1", (6.85, 4.9, 0.9), (0.2, 0.05, 0.03), ST, "e1cart", metal=0.7, what="a few small tools on the cart", attach="mentor_cart")
cyl(1, E, "e_tool2", (6.75, 5.45, 0.9), 0.012, 0.16, (0.7, 0.2, 0.1), "e1cart", axis="y", attach="mentor_cart")
cyl(1, E, "e_tape", (7.0, 5.0, 0.9), 0.035, 0.03, (0.65, 0.5, 0.1), "e1cart", attach="mentor_cart")
# Established
blk(2, E, "e2_box", (7.62, 4.5, 0.0), (0.34, 0.28, 0.16), KRA, "e2", what="partly open box of parts, spare equipment and cable coils at the right wall and tool cart", attach="mentor_cart")
blk(2, E, "e2_flap", (7.62, 4.35, 0.16), (0.34, 0.01, 0.12), (0.42, 0.3, 0.17), "e2", attach="mentor_cart")
for j in range(6): blk(2, E, f"e2_p{j}", (7.54 + 0.04 * (j % 3), 4.46 + 0.05 * (j // 3), 0.16), (0.03, 0.03, 0.025), [ORN, BLK, TEAL, MUS, LGR, BLK][j], "e2", attach="mentor_cart")
coil(2, E, "e2_coil", (7.55, 5.25), 0.11, BLK, "e2c", n=4, attach="mentor_cart")
coil(2, E, "e2_coil2", (7.45, 5.55), 0.08, (0.4, 0.4, 0.42), "e2c", n=3, attach="mentor_cart")
coil(2, E, "e2_coil3", (0.7, 1.45), 0.09, (0.6, 0.35, 0.05), "e2c2", n=3, attach="desk_c")
blk(2, E, "e2_folders", (0.62, 1.8, 0.0), (0.3, 0.24, 0.1), (0.5, 0.45, 0.3), "e2fold", what="folders under the planning desk", attach="desk_c")
blk(2, E, "e2_trayc", (6.85, 5.5, 0.9), (0.26, 0.2, 0.03), DG, "e2cart", what="a second, populated equipment tray on the cart", attach="mentor_cart")
for j in range(3): blk(2, E, f"e2_trc{j}", (6.78 + 0.07 * j, 5.5, 0.93), (0.04, 0.05, 0.03), [TEAL, ORN, LGR][j], "e2cart", attach="mentor_cart")
fcab(2, E, "e2_f_loose", [(6.6, 3.4), (6.3, 3.7), (6.45, 4.0)], "yellow", "e2fl", r=0.01, what="loose bundled cables near the equipment")
for cl, pts in enumerate(([(4.0, 2.15), (4.3, 2.3), (4.6, 2.1)], [(3.4, 1.5), (3.7, 1.7)], [(1.6, 3.9), (1.9, 4.2)])):
    for q, (xx, yy) in enumerate(pts): sheet(2, E, f"e2_s{cl}{q}", (xx, yy), (0.21, 0.297), SHEETS[(cl * 3 + q) % len(SHEETS)], _rng.randint(-60, 60), f"e2sh{cl}", what="more papers in three clusters (rug edge, bench front, reading corner)" if cl == q == 0 else None)
# Advanced
blk(3, E, "e3_case1", (7.62, 5.55, 0.0), (0.5, 0.3, 0.22), (0.12, 0.13, 0.15), "e3", what="equipment cases along the perimeter, parts trays with contents", metal=0.3, attach="mentor_cart")
blk(3, E, "e3_case2", (7.62, 5.55, 0.22), (0.4, 0.26, 0.2), (0.16, 0.17, 0.19), "e3", rot=4, metal=0.3, attach="mentor_cart")
blk(3, E, "e3_tray", (7.62, 4.95, 0.0), (0.34, 0.24, 0.035), DG, "e3b", attach="mentor_cart")
for j in range(8): blk(3, E, f"e3_pt{j}", (7.52 + 0.045 * (j % 4), 4.88 + 0.07 * (j // 4), 0.035), (0.03, 0.04, 0.02), [ORN, TEAL, MUS, LGR, BLK, NAVY, RED, CRM][j], "e3b", rot=j * 11, attach="mentor_cart")
coil(3, E, "e3_coil", (7.55, 4.1), 0.1, (0.04, 0.05, 0.06), "e3c", n=4, what="more cable coils (cart, corners, storage)", attach="mentor_cart")
coil(3, E, "e3_coil2", (6.3, 5.9), 0.08, (0.5, 0.1, 0.07), "e3c2", n=3, attach="mentor_cart")
coil(3, E, "e3_coil3", (0.75, 1.15), 0.08, BLK, "e3c3", n=3, attach="desk_c")
blk(3, E, "e3_box2", (7.62, 3.85, 0.0), (0.32, 0.26, 0.2), KRA, "e3d", rot=6, what="stacked and partly open boxes, spare computer components", attach="mentor_cart")
blk(3, E, "e3_box3", (7.62, 3.85, 0.2), (0.28, 0.22, 0.16), (0.4, 0.3, 0.2), "e3d", rot=-8, attach="mentor_cart")
for j in range(3): blk(3, E, f"e3_cart{j}", (6.78 + 0.05 * j, 5.0 + 0.1 * j, 0.9), (0.07, 0.07, 0.04), (0.14, 0.15, 0.17), "e3cart", what="cart filled with test equipment and cable organizers" if j == 0 else None, attach="mentor_cart")
led(3, E, "e3_cartled", (6.96, 5.0, 0.94), (0.5, 0.85, 0.9), "e3cart", 8, (0.03, 0.01, 0.01), attach="mentor_cart")
blk(3, E, "e3_org", (6.9, 5.4, 0.3), (0.3, 0.22, 0.06), TEAL, "e3cart", attach="mentor_cart")
cab(3, E, "e3_cord", [[7.7, 3.6, 0.02], [7.2, 3.3, 0.02], [6.2, 3.1, 0.02], [5.4, 3.7, 0.02], [4.8, 3.5, 0.02]], "yellow", "e3x", 0.015, "floor", what="extension cord and power distribution across the floor")
cab(3, E, "e3_cross", [[3.1, 2.0, 0.012], [3.35, 2.45, 0.012], [3.1, 2.9, 0.012], [3.2, 3.3, 0.012]], "black", "e3x2", 0.011, "floor", what="a cable crossing the floor naturally")
cab(3, E, "e3_cart_cab", [[6.55, 5.8, 0.3], [6.2, 6.0, 0.012], [5.7, 5.95, 0.012], [5.3, 6.2, 0.012]], "grey", "e3x3", 0.01, "floor", what="wiring around the cart and storage corners")
cab(3, E, "e3_chest_cab", [[7.4, 0.6, 0.35], [7.7, 0.9, 0.012], [7.6, 1.6, 0.012], [7.2, 2.2, 0.012]], "orange", "e3x4", 0.01, "floor")
for cl, pts in enumerate(([(4.4, 5.9), (4.8, 6.1)], [(5.0, 2.1), (5.3, 2.35), (5.6, 2.2)], [(2.3, 3.4), (2.6, 3.7)], [(6.1, 2.8), (6.4, 3.0)], [(1.5, 1.4), (1.3, 1.9)])):
    for q, (xx, yy) in enumerate(pts): sheet(3, E, f"e3_s{cl}{q}", (xx, yy), (0.21, 0.297), SHEETS[(cl * 3 + q + 4) % len(SHEETS)], _rng.randint(-70, 70), f"e3sh{cl}", what="papers, drawings and folded sheets spread across the rug edge, desks and corners" if cl == q == 0 else None)
crumple(3, E, "e3_cr1", (5.2, 2.9), "e3sh1"); crumple(3, E, "e3_cr2", (2.2, 3.1), "e3sh2")

# ================================================================= ZONE F: overhead and walls
F = "F overhead and walls"
conduit(1, F, "f_cond", (7.0, 0.06, 1.8), (7.0, 0.06, 3.0), 0.02, LGR, "f1", what="right wall: conduit down from the pipes, junction box, clips, wall outlet")
blk(1, F, "f_jbox", (7.0, 0.06, 1.62), (0.14, 0.07, 0.12), (0.16, 0.17, 0.19), "f1", metal=0.5, layer="wall")
blk(1, F, "f_outlet", (6.7, 0.03, 0.35), (0.1, 0.03, 0.1), (0.8, 0.78, 0.72), "f1", layer="wall")
for j in range(3): blk(1, F, f"f_clip{j}", (7.0, 0.05, 2.2 + 0.28 * j), (0.04, 0.02, 0.025), ST, "f1", layer="wall", metal=0.6)
card(1, F, "f_decal1", (7.7, 0.012, 1.45), (0.2, 0.1), "decal_hazard", 90, what="wall decals")
card(1, F, "f_decal2", (0.012, 6.0, 1.95), (0.16, 0.08), "decal_tag", 180)
led(1, F, "f_door_led", (0.06, 6.05, 2.28), (0.3, 1, 0.4), "f1led", 10, (0.014, 0.02, 0.014), layer="wall", what="door status LED")
blk(1, F, "f_red_line", (7.012, 0.06, 1.85), (0.012, 0.012, 1.12), (1, 0.25, 0.08), "f1", emit={"group": "signal", "strength": 2.5}, layer="wall", bevel=0, what="a thin dim red-orange accent along the right-wall conduit")
L["extraLights"].append({"id": OWN + "tube_light", "group": "signal", "kind": "AREA", "pos": [6.05, 0.3, 1.6], "energy": 5, "color": [1.0, 0.36, 0.14], "size": 0.5, "rot": [0, 0, 0]})
INV.append((F, 1, "ONE slim red-orange tube above and behind the hero desk (right wall, z 1.6) plus a thin red-orange accent on the right-wall conduit; other red is equipment LEDs"))
# Established
blk(2, F, "f2_shelf", (5.9, 0.15, 2.45), (1.5, 0.28, 0.03), WOOD, "f2", what="short wall shelf with bundles and boxes, bracketed", layer="wall")
for xx in (5.25, 6.55): blk(2, F, f"f2_br{int(xx * 100)}", (xx, 0.05, 2.3), (0.03, 0.04, 0.15), ST, "f2", layer="wall", metal=0.6)
for j, (xx, c_, h_) in enumerate(((5.35, KRA, 0.17), (5.7, TEAL, 0.14), (6.4, (0.4, 0.38, 0.3), 0.18))): blk(2, F, f"f2_box{j}", (xx, 0.17, 2.48), (0.26, 0.2, h_), c_, "f2", rot=2 * j, layer="wall")
cyl(2, F, "f2_bundle", (6.05, 0.15, 2.48), 0.04, 0.3, BLK, "f2", axis="x", layer="wall", what="visible cable bundles")
blk(2, F, "f2_trayh", (6.6, 0.1, 2.12), (1.2, 0.14, 0.03), ST, "f2t", metal=0.7, layer="wall", what="horizontal cable tray with wall outlets and vertical drops on the right wall")
cab(2, F, "f2_drop1", [[6.3, 0.1, 2.12], [6.35, 0.07, 1.8], [6.45, 0.07, 1.3], [6.4, 0.07, 1.0]], "black", "f2t", 0.009, "wall")
cab(2, F, "f2_drop2", [[7.1, 0.1, 2.12], [7.2, 0.07, 1.6], [7.3, 0.07, 0.8], [7.35, 0.2, 0.05]], "grey", "f2t", 0.009, "wall")
blk(2, F, "f2_outl", (6.0, 0.03, 0.9), (0.1, 0.03, 0.1), (0.8, 0.78, 0.72), "f2t", layer="wall")
conduit(2, F, "f2_lwall", (0.04, 1.05, 0.1), (0.04, 1.05, 2.78), 0.02, LGR, "f2l", what="left wall: second conduit run toward the rack and the planning desk", attach="desk_c")
for j in range(3): blk(2, F, f"f2_lclip{j}", (0.05, 1.05, 0.6 + 0.8 * j), (0.03, 0.05, 0.03), ST, "f2l", metal=0.6, layer="wall")
# Advanced
blk(3, F, "f3_tray", (4.5, 0.16, 2.28), (1.0, 0.2, 0.03), ST, "f3", metal=0.7, layer="wall", what="populated overhead cable tray and wall shelf, hanging loops")
cyl(3, F, "f3_bund1", (4.5, 0.16, 2.31), 0.03, 0.8, BLK, "f3", axis="x", layer="wall")
cyl(3, F, "f3_bund2", (4.45, 0.2, 2.31), 0.02, 0.6, (0.5, 0.2, 0.05), "f3", axis="x", layer="wall")
blk(3, F, "f3_sbox", (5.95, 0.17, 2.68), (0.22, 0.14, 0.1), (0.13, 0.14, 0.15), "f3", layer="wall")
for j, xx in enumerate((5.5, 6.2)): cab(3, F, f"f3_hang{j}", [[xx, 0.06, 2.45], [xx + 0.06, 0.1, 2.25], [xx + 0.16, 0.08, 2.2], [xx + 0.22, 0.05, 2.45]], "black", "f3", 0.008, "wall")
led(3, F, "f3_stat", (6.6, 0.17, 2.52), (1, 0.55, 0.15), "f3", 8, (0.03, 0.02, 0.015), layer="wall", what="one more dim equipment lamp")
blk(3, F, "f3_pdu", (7.35, 0.05, 1.3), (0.4, 0.08, 0.1), (0.16, 0.17, 0.19), "f3w", metal=0.5, layer="wall", what="wall power distribution strip, wall-mounted devices and hanging tools")
for j in range(5): led(3, F, f"f3_pdu_l{j}", (7.2 + 0.07 * j, 0.1, 1.34), (1, 0.28, 0.1) if j == 4 else (0.3, 1, 0.4), "f3w", 8, (0.02, 0.01, 0.02), layer="wall")
for j in range(4): blk(3, F, f"f3_tool{j}", (7.7, 0.04, 1.75 - 0.1 * j), (0.22 - 0.03 * j, 0.025, 0.03), [ST, ORN, LGR, MUS][j], "f3w", metal=0.4, layer="wall")
conduit(3, F, "f3_cond2", (0.04, 5.8, 0.3), (0.04, 5.8, 2.78), 0.02, LGR, "f3l", what="left wall: vertical conduit and a junction box by the bookshelf")
blk(3, F, "f3_jbox2", (0.045, 5.8, 1.3), (0.06, 0.13, 0.13), (0.16, 0.17, 0.19), "f3l", metal=0.5, layer="wall")
cab(3, F, "f3_lhang", [[0.06, 5.8, 1.9], [0.14, 5.95, 1.6], [0.1, 6.1, 1.5]], "red", "f3l", 0.007, "wall")
blk(3, F, "f3_red_line", (0.052, 5.8, 0.5), (0.012, 0.012, 2.0), (1, 0.25, 0.08), "f3l", emit={"group": "signal", "strength": 2.0}, layer="wall", bevel=0, what="restrained red-orange accent along the left-wall conduit")

# ---- finishing: stage replacements of the previous revision's blue certificates; the vertical display; the upgraded tower
for s in ("2", "3"):
    L["stages"][s]["primitives"] = [p for p in L["stages"][s]["primitives"] if not p["id"].startswith("cert")]
for s in L["stages"]["3"]["scripted"]:
    if s["id"] == "mon_up2": s["size"] = [0.3, 0.5]; s["rotate"] = 26; s["pos"] = [4.66, 0.42, DESK]
INV.append((A, 3, "mon_up2 is the vertical third display beside the second monitor and the primary (the primary stays the largest); the wide monitor and keyboard return on the bench"))
for s in L["stages"]["2"]["scripted"]:
    if s["id"] == "pc_tower2": s["until"] = 2
put(3, "scripted", {"id": OWN + "pc_tower3", "kind": "tower", "pos": [6.62, 0.42, DESK], "facing": "S", "dims": [0.26, 0.5, 0.56], "glassSide": 1, "glow": 0.5, "footprint": [0.27, 0.5], "attach": "desk_a"}, A, "taller upgraded tower")
INV.append((A, 2, "second monitor angled inward beside the primary; docking hub, external drive, speaker, tray, power strip, cable bundle"))
INV.append((B, 2, "the old CRT (moved from the bench) becomes an older computer on the planning desk"))
INV.append((B, 3, "the planning desk gets a modern display; the bench regains the wide monitor and keyboard, the oscilloscope and multimeter"))
json.dump(L, open(LAY, "w", encoding="utf-8", newline="\n"), indent=1, ensure_ascii=False)
out = ["# V2.1 placement inventory (generated by tools/art3d/scripts/gen_layout_v21.py)", "", "Early = the base room, Established = stage 2, Advanced = stage 3; cumulative. World coordinates: x down-right, y down-left, z up (metres), resolved from the shared layout.", ""]
names = {1: "Early", 2: "Established", 3: "Advanced"}
for z in sorted({i[0] for i in INV}):
    out.append(f"## {z}")
    for st in (1, 2, 3):
        items = [w for zz, s, w in INV if zz == z and s == st]
        if items: out.append(f"- **{names[st]}**: " + "; ".join(items))
    out.append("")
open(os.path.join(HERE, "..", "..", "..", "docs", "V2_1_PLACEMENT.md"), "w", encoding="utf-8", newline="\n").write("\n".join(out))
cnt = {1: len(L["cables"]), 2: len(L["stages"]["2"]["cables"]), 3: len(L["stages"]["3"]["cables"])}
print("ok", len(INV), "inventory lines; cables base/s2/s3:", cnt)
