"""Contenu rédigé des fiches /formations/<slug> (2026-12-21).

Les maquettes d'Ayoub (zip du 18/12) décrivent chaque fiche en JSON : titre
SEO, accroche, chiffres clés, présentation, parcours, conditions, programme,
examen, tableau des prix, financement, FAQ, liens « Voir aussi ». Un fichier
par formation dans data/fiches_formations/<slug>.json.

Le même contenu sert à la page React (GET /api/formations/fiche/<slug>) et au
HTML de départ envoyé aux robots (services/page_seo.py), pour que Google voie
exactement le texte affiché. Les dates de session ne sont pas dans ces
fichiers : elles viennent de l'agenda (/stages/public/available).

Une formation sans fichier garde l'ancienne fiche.
"""
import json
import re
from pathlib import Path
from typing import Optional

DOSSIER = Path(__file__).resolve().parent.parent / "data" / "fiches_formations"
_SLUG = re.compile(r"^[a-z0-9-]{1,120}$")
_CACHE: dict = {}


def fiche(slug: str) -> Optional[dict]:
    """Contenu de la fiche, ou None si la formation n'en a pas (encore)."""
    if not slug or not _SLUG.match(slug):
        return None
    chemin = DOSSIER / f"{slug}.json"
    try:
        mtime = chemin.stat().st_mtime
    except OSError:
        return None
    en_cache = _CACHE.get(slug)
    if en_cache and en_cache[0] == mtime:
        return en_cache[1]
    with chemin.open(encoding="utf-8") as f:
        contenu = json.load(f)
    _CACHE[slug] = (mtime, contenu)
    return contenu


def slugs() -> list:
    return sorted(p.stem for p in DOSSIER.glob("*.json"))
