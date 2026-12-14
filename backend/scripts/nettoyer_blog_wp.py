"""Nettoie les articles du blog importés de l'ancien WordPress (services/
blog_nettoyage_wp.py) : images réhébergées, liens vers l'ancien site
réécrits ou retirés, hôte « blog.blog.… » corrigé.

    python scripts/nettoyer_blog_wp.py            # à blanc : rapport seulement
    python scripts/nettoyer_blog_wp.py --apply    # télécharge, réhéberge, écrit en base

Relançable sans risque : un article déjà nettoyé n'est plus modifié.
"""
import asyncio
import mimetypes
import os
import sys
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from dotenv import load_dotenv  # noqa: E402

load_dotenv(".env")
from core.config import APP_NAME  # noqa: E402
from core.database import db  # noqa: E402
from core.storage import put_object  # noqa: E402
from core.utils import now_iso  # noqa: E402
from services import blog_nettoyage_wp as nw  # noqa: E402

API = "https://api.tdl-formation.fr"  # jamais l'URL locale (liens publics)
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"


def _telecharger(path: str):
    url = f"https://{nw.OLD_HOST}" + urllib.parse.quote(path, safe="/%-._~")
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read(), (r.headers.get("Content-Type") or "").split(";")[0]


async def main(apply: bool):
    posts = await db.blog_posts.find({}, {"_id": 0}).to_list(5000)
    champs = lambda p: [p.get("content") or "", p.get("cover_image") or ""] + list(p.get("images") or [])  # noqa: E731
    chemins = sorted({m.group("path") for p in posts for t in champs(p) for m in nw.UPLOADS_RE.finditer(t)})
    print(f"{len(posts)} articles, {len(chemins)} images WordPress distinctes")

    images, echecs = {}, []
    for path in chemins:
        try:
            data, ct = await asyncio.to_thread(_telecharger, path)
            if not ct.startswith("image/"):
                raise ValueError(f"type {ct}")
            nom = nw.nom_image(path)
            if apply:
                await put_object(f"{APP_NAME}/blog/{nom}", data, ct or mimetypes.guess_type(nom)[0] or "image/jpeg")
            images[path] = f"{API}/api/blog/images/{nom}"
        except Exception as e:  # noqa: BLE001
            echecs.append((path, str(e)[:80]))
    print(f"images récupérées : {len(images)} / {len(chemins)}")
    for p, e in echecs:
        print("  ÉCHEC", p, e)

    total, inconnus, manquantes = {}, set(), set()
    modifies = 0
    for p in posts:
        stats = {}
        maj = {}
        contenu = nw.nettoyer(p.get("content") or "", images, stats)
        if contenu != (p.get("content") or ""):
            maj["content"] = contenu
        if p.get("cover_image"):
            cover = nw.nettoyer(p["cover_image"], images, stats)
            if cover != p["cover_image"]:
                maj["cover_image"] = cover
        if p.get("images"):
            imgs = [nw.nettoyer(u, images, stats) for u in p["images"]]
            if imgs != p["images"]:
                maj["images"] = imgs
        inconnus |= stats.pop("inconnus", set())
        manquantes |= stats.pop("images_manquantes", set())
        for k, v in stats.items():
            total[k] = total.get(k, 0) + v
        if maj:
            modifies += 1
            print(f"  {p['slug'][:70]} : {stats}")
            if apply:
                maj["updated_at"] = now_iso()
                await db.blog_posts.update_one({"id": p["id"]}, {"$set": maj})
    print(f"\n{modifies} article(s) {'modifié(s)' if apply else 'à modifier'} — {total}")
    for u in sorted(inconnus):
        print("  lien laissé tel quel :", u)
    for u in sorted(manquantes):
        print("  image non remplacée :", u)
    if not apply:
        print("\nÀ blanc : rien n'a été écrit. Relancer avec --apply.")


if __name__ == "__main__":
    asyncio.run(main("--apply" in sys.argv))
