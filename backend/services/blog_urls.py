"""Adresses des articles du blog (2026-12-04) : une seule adresse par article.

- Slug propre : minuscules, tirets, sans espace ni accent (4 articles
  avaient été publiés avec des espaces : « formation vtc paris »).
- Doublons : même titre publié plusieurs fois (« …-2026 », « …-2026-2 »,
  « …-2026-3 ») -> on garde l'adresse d'origine (la plus ancienne, sans
  suffixe), les autres y redirigent.
- Anciennes adresses d'un article renommé (`anciens_slugs`) -> redirigent.

Aucune donnée n'est réécrite en base : la correspondance est calculée à la
lecture, donc les anciennes adresses déjà indexées ou partagées redirigent
en 301 vers la bonne (voir frontend/api/page.js) et le sitemap ne liste que
les adresses canoniques.
"""
import re
import time
from typing import Dict, Optional, Tuple

from core.database import db
from core.utils import slugify

_CACHE: Dict[str, object] = {"at": 0.0, "data": None}
_TTL = 60.0


def slug_propre(s: str) -> str:
    return slugify(s or "")


def _titre_norm(t: str) -> str:
    return re.sub(r"\W+", " ", (t or "").lower()).strip()


def _cle_anciennete(p: dict):
    suffixe = 1 if re.search(r"-\d+$", p.get("slug") or "") else 0
    return (suffixe, p.get("published_at") or p.get("created_at") or "", p.get("slug") or "")


def vider_cache() -> None:
    _CACHE["at"], _CACHE["data"] = 0.0, None


async def table_adresses() -> Tuple[Dict[str, str], Dict[str, dict]]:
    """(alias -> slug canonique, slug canonique -> article court).

    Les alias couvrent : slug brut, slug propre, anciens slugs, slugs des
    doublons. Un slug canonique est toujours propre."""
    if _CACHE["data"] and time.monotonic() - _CACHE["at"] < _TTL:
        return _CACHE["data"]  # type: ignore[return-value]
    posts = await db.blog_posts.find(
        {"status": "published"},
        {"_id": 0, "id": 1, "slug": 1, "title": 1, "published_at": 1, "created_at": 1, "updated_at": 1,
         "anciens_slugs": 1},
    ).to_list(5000)
    groupes: Dict[str, list] = {}
    for p in posts:
        groupes.setdefault(_titre_norm(p.get("title")) or p.get("id"), []).append(p)
    alias: Dict[str, str] = {}
    canon: Dict[str, dict] = {}
    for groupe in groupes.values():
        groupe.sort(key=_cle_anciennete)
        garde = groupe[0]
        cible = slug_propre(garde.get("slug"))
        if cible in canon:  # deux titres différents qui donnent le même slug propre
            cible = slug_propre(f"{garde.get('slug')}-{garde.get('id', '')[:6]}")
        canon[cible] = {**garde, "slug_canonique": cible}
        for p in groupe:
            for s in [p.get("slug"), *(p.get("anciens_slugs") or [])]:
                if s:
                    alias.setdefault(s, cible)
                    alias.setdefault(slug_propre(s), cible)
    for c in canon:  # un slug canonique se désigne toujours lui-même
        alias[c] = c
    _CACHE["at"], _CACHE["data"] = time.monotonic(), (alias, canon)
    return alias, canon


async def resoudre(slug: str) -> Tuple[Optional[dict], Optional[str]]:
    """(article publié complet, slug canonique) ou (None, None).

    Si le slug canonique diffère du slug demandé, l'appelant redirige."""
    alias, canon = await table_adresses()
    cible = alias.get(slug) or alias.get(slug_propre(slug))
    if not cible:
        return None, None
    court = canon[cible]
    post = await db.blog_posts.find_one({"id": court["id"], "status": "published"}, {"_id": 0})
    if not post:
        return None, None
    return post, cible
