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

# Anciens articles en double (liste 1 de Mahi, 2026-12-10) : ils restent en
# base (ne pas les supprimer tant qu'elle ne l'a pas dit) mais leur adresse
# redirige en 301 vers l'article gardé, et ils sortent du sitemap et de la
# liste du blog. Clé : slug tel qu'en base (le slug propre est aussi couvert).
REDIRECTIONS: Dict[str, str] = {
    "formation-vtc-guide-complet-en-7-etapes-pour-chauffeur": "/blog/comment-devenir-chauffeur-vtc-en-france-le-guide-complet",
    "formation-vtc-guide-complet-en-7-etapes-pour-devenir-chauffeur": "/blog/comment-devenir-chauffeur-vtc-en-france-le-guide-complet",
    "devenir-vtc-le-guide-complet-en-6-etapes-pour-devenir-chauffeur": "/blog/comment-devenir-chauffeur-vtc-en-france-le-guide-complet",
    # 2026-12-17 (Ayoub) : examen-vtc-paris-… redirige à son tour vers
    # reviser-examen-vtc ; on y envoie directement (pas de chaîne de 301).
    "formation-vtc-2026-guide-complet-pour-reussir-lrsquoexamen": "/blog/reviser-examen-vtc",
    "examen-vtc-paris-2026-guide-complet-inscription-038-reussite": "/blog/reviser-examen-vtc",
    "5-conseils-pour-reussir-lrsquoexamen-vtc-du-premier-coup": "/blog/reviser-examen-vtc",
    "formation vtc paris": "/blog/formation-vtc-paris-2-centres-facilement-accessibles",
    "formation vtc saint denis": "/blog/formation-vtc-saint-denis-acces-rapide-en-12-min",
    "taxi-vtc-paris-5-differences-essentielles": "/blog/formation-taxi-vs-vtc-quelle-carriere-choisir",
    "formation-taxi-initiale-2026-programme-et-duree-complete": "/blog/formation-taxi-2026-guide-complet-pour-devenir-chauffeur",
    "examen-passerelle-vtc-taxi": "/blog/formation-passerelle-vtc-vers-taxi-2026-guide-pratique",
    "la-formation-continue-vtc-une-obligation-a-ne-pas-negliger": "/blog/renouvellement-carte-vtc",
    "prix-licence-taxi-paris-le-vrai-budget-en-3-options": "/blog/licence-ads-taxi-2026-obtention-location-et-couts",
    "stage-recuperation-de-point-guide-definitif-2026-2": "/blog/stage-recuperation-de-point-guide-definitif-2026",
    "stage-recuperation-de-point-guide-definitif-2026-3": "/blog/stage-recuperation-de-point-guide-definitif-2026",
    "stage-de-recuperation-de-points-tout-ce-qursquoil-faut-savoir": "/blog/stage-recuperation-de-point-guide-definitif-2026",
    "points-permis-de-conduire-le-guide-officiel-2026-2": "/blog/points-permis-de-conduire-le-guide-officiel-2026",
    "formation-caces": "/blog/formation-caces-2026-guide-complet-des-certifications",
    "caces-le-guide-ultime-2026": "/blog/formation-caces-2026-guide-complet-des-certifications",
    "securite-incendie-ssiap-paris-3-niveaux-essentiels": "/blog/ssiap-le-guide-officiel-2026",
    "scooter-electrique-vs-velo-electrique-pour-la-ville-que-choisir": "/blog",
}


# Autres adresses (doublons, anciens slugs) des articles de REDIRECTIONS,
# remplies par table_adresses().
_ALIAS_REDIRIGES: Dict[str, str] = {}


def _dans_liste(slug: str) -> Optional[str]:
    """Destination si le slug (brut ou propre) est dans REDIRECTIONS."""
    if not slug:
        return None
    if slug in REDIRECTIONS:
        return REDIRECTIONS[slug]
    propre = slug_propre(slug)
    for ancien, cible in REDIRECTIONS.items():
        if slug_propre(ancien) == propre:
            return cible
    return None


def redirection(slug: str) -> Optional[str]:
    """Adresse de destination (301) d'un ancien article de la liste (ou d'un
    de ses doublons / anciens slugs), sinon None."""
    if not slug:
        return None
    propre = slug_propre(slug)
    return _dans_liste(slug) or _ALIAS_REDIRIGES.get(slug) or _ALIAS_REDIRIGES.get(propre)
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
    # Les anciens articles de la liste redirigent ailleurs : ni canoniques
    # (hors sitemap et liste du blog) ni cibles d'alias.
    retires: Dict[str, str] = {}
    for c in list(canon):
        cible_301 = _dans_liste(c) or _dans_liste(canon[c].get("slug") or "")
        if cible_301:
            retires[c] = cible_301
            del canon[c]
    _ALIAS_REDIRIGES.clear()
    _ALIAS_REDIRIGES.update({a: retires[c] for a, c in alias.items() if c in retires})
    alias = {a: c for a, c in alias.items() if c in canon}
    for c in canon:  # un slug canonique se désigne toujours lui-même
        alias[c] = c
    _CACHE["at"], _CACHE["data"] = time.monotonic(), (alias, canon)
    return alias, canon


async def destination(slug: str) -> Optional[str]:
    """Comme redirection(), après avoir chargé la table (doublons compris)."""
    await table_adresses()
    return redirection(slug)


async def resoudre(slug: str) -> Tuple[Optional[dict], Optional[str]]:
    """(article publié complet, slug canonique) ou (None, None).

    Si le slug canonique diffère du slug demandé, l'appelant redirige."""
    if redirection(slug):
        return None, None
    alias, canon = await table_adresses()
    cible = alias.get(slug) or alias.get(slug_propre(slug))
    if not cible:
        return None, None
    court = canon[cible]
    post = await db.blog_posts.find_one({"id": court["id"], "status": "published"}, {"_id": 0})
    if not post:
        return None, None
    return post, cible
