"""Download CC0 assets from Poly Haven (api.polyhaven.com) into the private art-source folder and record provenance.
Usage: python fetch_polyhaven.py models|textures <id> [<id> ...]   (resolution 1k; models as glTF)
Writes files to <data root>/art-src/polyhaven/<kind>/<id>/ and appends to tools/art3d/sources.lock.json
(id, authors, license, url list, SHA-256 of every file). Poly Haven publishes everything under CC0."""
import hashlib, json, os, sys, urllib.request
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
DATA = r"C:\Journey\My Journey Data\art-src\polyhaven"
LOCK = os.path.join(ROOT, "tools", "art3d", "sources.lock.json")
UA = {"User-Agent": "MyJourneyDevTool/0.2"}
def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r: return r.read()
def api(path): return json.loads(get("https://api.polyhaven.com" + path))
def main(kind, ids):
    lock = json.load(open(LOCK, encoding="utf-8")) if os.path.exists(LOCK) else {"policy": "CC0 only; every file hashed", "assets": {}}
    for aid in ids:
        info, files = api(f"/info/{aid}"), api(f"/files/{aid}")
        if kind == "models" and "gltf" not in files:
            print("SKIP (no glTF)", aid); continue
        out = os.path.join(DATA, kind, aid); os.makedirs(out, exist_ok=True)
        entries = []
        def save(url, rel):
            data = get(url); p = os.path.join(out, rel); os.makedirs(os.path.dirname(p), exist_ok=True)
            open(p, "wb").write(data); entries.append({"file": rel.replace("\\", "/"), "url": url, "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)})
        if kind == "models":
            g = files["gltf"]["1k"]["gltf"]; save(g["url"], os.path.basename(g["url"]))
            for rel, inc in g["include"].items(): save(inc["url"], rel)
        else:  # PBR texture set: diffuse, normal (GL), arm (ao/rough/metal) as jpg 1k
            for key in ("Diffuse", "nor_gl", "arm"):
                f = files[key]["1k"]["jpg"]; save(f["url"], os.path.basename(f["url"]))
        lock["assets"][f"polyhaven:{kind}:{aid}"] = {"name": info.get("name"), "authors": list(info.get("authors", {}).keys()), "license": "CC0 1.0", "page": f"https://polyhaven.com/a/{aid}", "files": entries}
        print("ok", aid, len(entries), "files")
        json.dump(lock, open(LOCK, "w", encoding="utf-8"), indent=1)
main(sys.argv[1], sys.argv[2:])
