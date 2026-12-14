"""Toutes les images du blog et des formations hébergées chez nous (2026-12-14).

1. Adresses /api/blog/images/… sur l'hôte Render (tdl-admindashboard.onrender.com)
   → même fichier, domaine durable https://api.tdl-formation.fr.
2. Images encore servies par un autre site (ancien WordPress, Pinterest, fichier
   du build React dont le nom change à chaque déploiement) → téléchargées,
   stockées sur Supabase, adresse remplacée.
Les liens de page (non-images) ne sont pas touchés ; `wp_source_link` non plus.

    python scripts/heberger_images.py            # à blanc
    python scripts/heberger_images.py --apply
"""
import asyncio
import hashlib
import os
import re
import sys
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from dotenv import load_dotenv  # noqa: E402

load_dotenv(".env")
from core.config import APP_NAME, PUBLIC_IMAGES_API_URL  # noqa: E402
from core.database import db  # noqa: E402
from core.storage import put_object  # noqa: E402
from core.utils import now_iso  # noqa: E402

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124 Safari/537.36"
RENDER_RE = re.compile(r"https?://tdl-admindashboard\.onrender\.com(/api/blog/images/[^\s\"')\]<>]+)")
IMG_RE = re.compile(r"https?://[^\s\"')\]<>]+?\.(?:jpe?g|png|webp|gif)(?=[\s\"')\]<>?#]|$)", re.I)
CHAMPS = {"blog_posts": ("content", "cover_image", "images"), "formations": ("image_url", "description", "content")}


def externe(url: str) -> bool:
    return "/api/blog/images/" not in url


def _nom(url: str) -> str:
    base = re.sub(r"[^A-Za-z0-9._-]+", "-", url.rsplit("/", 1)[-1]).strip("-")[-80:]
    return f"ext-{hashlib.sha1(url.encode()).hexdigest()[:10]}-{base}"


def _telecharger(url: str):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=60) as r:
        return r.read(), (r.headers.get("Content-Type") or "").split(";")[0]


def _remplacer(v, table):
    if isinstance(v, list):
        return [_remplacer(x, table) for x in v]
    if not isinstance(v, str):
        return v
    v = RENDER_RE.sub(lambda m: PUBLIC_IMAGES_API_URL + m.group(1), v)
    return IMG_RE.sub(lambda m: table.get(m.group(0), m.group(0)), v)


async def main(apply: bool):
    docs = {c: await db[c].find({}, {"_id": 0}).to_list(5000) for c in CHAMPS}
    externes = sorted({u for c, ds in docs.items() for d in ds for f in CHAMPS[c]
                       for u in IMG_RE.findall(str(d.get(f) or "")) if externe(u)})
    table, echecs = {}, []
    for url in externes:
        try:
            data, ct = await asyncio.to_thread(_telecharger, url)
            if not ct.startswith("image/"):
                raise ValueError(ct)
            nom = _nom(url)
            if apply:
                await put_object(f"{APP_NAME}/blog/{nom}", data, ct)
            table[url] = f"{PUBLIC_IMAGES_API_URL}/api/blog/images/{nom}"
        except Exception as e:  # noqa: BLE001
            echecs.append((url, str(e)[:60]))
    print(f"{len(externes)} image(s) externe(s), {len(table)} récupérée(s)")
    for u, e in echecs:
        print("  ÉCHEC", u, e)
    for c, ds in docs.items():
        n = 0
        for d in ds:
            maj = {f: _remplacer(d.get(f), table) for f in CHAMPS[c] if d.get(f)}
            maj = {f: v for f, v in maj.items() if v != d.get(f)}
            if maj:
                n += 1
                print(f"  {c} {d.get('slug') or d.get('id')} : {', '.join(maj)}")
                if apply:
                    await db[c].update_one({"id": d["id"]}, {"$set": {**maj, "updated_at": now_iso()}})
        print(f"{c} : {n} document(s) {'modifié(s)' if apply else 'à modifier'}")
    if not apply:
        print("\nÀ blanc : rien n'a été écrit. Relancer avec --apply.")


if __name__ == "__main__":
    asyncio.run(main("--apply" in sys.argv))
