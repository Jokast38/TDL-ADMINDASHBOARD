"""Nettoyage des articles importés de l'ancien WordPress (demande d'Ayoub du
2026-12-14) — appliqué par scripts/nettoyer_blog_wp.py.

1. Hôte de l'ancien site : un rechercher-remplacer fait côté WordPress avant
   l'import a laissé « blog.blog.blog.sandybrown-badger-… » dans les articles.
   On reconnaît d'un coup n'importe quelle suite de « blog. » / « www. »
   devant l'hôte : rien n'est jamais préfixé, donc le nettoyage peut être
   relancé sans effet de bord (idempotent).
2. Images /wp-content/uploads/… (ancien hôte ou tdl-formation.fr) : remplacées
   par la copie réhébergée sur /api/blog/images/… (table `images`).
3. Liens vers les anciennes pages : réécrits vers les pages du site (LIENS),
   ou retirés en gardant le texte (A_RETIRER).
"""
import re
from typing import Dict, Optional, Tuple

OLD_HOST = "sandybrown-badger-274857.hostingersite.com"
_HOSTS = rf"(?:(?:blog|www)\.)*(?:{re.escape(OLD_HOST)}|tdl-formation\.fr)"
_URL = rf"https?://{_HOSTS}(?P<path>/[^\s)\"'\]<>]*)?"

UPLOADS_RE = re.compile(rf"https?://{_HOSTS}(?P<path>/wp-content/uploads/[^\s)\"'\]<>]+)", re.I)
# [texte](url "titre éventuel") — pas les images ![…](…), traitées à part.
MD_LINK_RE = re.compile(rf"(?<!!)\[(?P<texte>[^\]]*)\]\((?P<url>{_URL})(?:\s+\"[^\"]*\")?\)", re.I)
HREF_RE = re.compile(rf"(?P<attr>href\s*=\s*[\"'])(?P<url>{_URL})", re.I)

LIENS = {
    "/contact": "/contact",
    "/formations": "/formations",
    "/formation-vtc": "/formations/formation-vtc",
    "/formation-vtc-en-ligne": "/formations/formation-vtc-en-ligne",
    "/formation-continue-vtc": "/formations/formation-continue-vtc",
    "/formation-taxi-initiale-programme": "/formations/formation-taxi-initiale",
    "/renouvellement-carte-taxi": "/formations/formation-continue-taxi",
    "/passerelle-vtc-taxi": "/formations/formation-passerelle-vtc-vers-taxi",
    "/stage-recuperation-de-point": "/formations/recuperation-points-de-permis",
    "/recuperation-points-de-permis": "/formations/recuperation-points-de-permis",
    "/devenir-vtc-guide-complet-6-etapes": "/blog/comment-devenir-chauffeur-vtc-en-france-le-guide-complet",
    # Absents de la liste d'Ayoub, choisis au plus proche (à lui signaler).
    "/passerelle-vtc": "/formations/formation-passerelle-vtc-vers-taxi",
    "/passerelle-taxi": "/formations/formation-passerelle-vtc-vers-taxi",
    "/formation-taxi": "/formations/formation-taxi-initiale",
    "/formation-caces": "/formations",
    "/formation-ssiap-1": "/formations/ssiap-1-agent-de-securite-incendie",
}
A_RETIRER = {"/financement-formation-taxi-cpf", "/licence-ads-taxi", "/formation-caces-guide-2026",
             "/vehicule-double-commande"}


def _cle(path: Optional[str]) -> str:
    p = (path or "/").split("?")[0].split("#")[0]
    return p.rstrip("/").lower() or "/"


def cible(url: str) -> Tuple[str, Optional[str]]:
    """(« garder » | « lien » | « retirer » | « inconnu », nouvelle adresse)."""
    m = re.match(_URL, url, re.I)
    path = m.group("path") if m else None
    cle = _cle(path)
    ancien = OLD_HOST in url.lower()
    if cle in A_RETIRER:
        return "retirer", None
    if cle in LIENS:
        return "lien", LIENS[cle]
    if cle == "/" or cle.startswith("/formations/") or cle.startswith("/blog/"):
        # Page qui existe : on ne touche qu'aux liens vers l'ancien hôte.
        return ("lien", path.split("#")[0] if path else "/") if ancien else ("garder", None)
    return "inconnu", None


def nettoyer(texte: str, images: Dict[str, str], stats: Optional[dict] = None) -> str:
    """`images` : chemin /wp-content/uploads/… → nouvelle URL."""
    if not texte:
        return texte
    stats = stats if stats is not None else {}

    def _img(m):
        neuf = images.get(m.group("path"))
        if not neuf:
            stats.setdefault("images_manquantes", set()).add(m.group("path"))
            return m.group(0)
        stats["images"] = stats.get("images", 0) + 1
        return neuf
    texte = UPLOADS_RE.sub(_img, texte)

    def _md(m):
        action, neuf = cible(m.group("url"))
        if action == "retirer":
            stats["liens_retires"] = stats.get("liens_retires", 0) + 1
            return m.group("texte")
        if action == "lien":
            stats["liens"] = stats.get("liens", 0) + 1
            return f"[{m.group('texte')}]({neuf})"
        if action == "inconnu":
            stats.setdefault("inconnus", set()).add(m.group("url"))
        return m.group(0)
    texte = MD_LINK_RE.sub(_md, texte)

    def _href(m):
        action, neuf = cible(m.group("url"))
        if action == "lien":
            stats["liens"] = stats.get("liens", 0) + 1
            return m.group("attr") + neuf
        if action in ("retirer", "inconnu"):
            stats.setdefault("inconnus", set()).add(m.group("url"))
        return m.group(0)
    return HREF_RE.sub(_href, texte)


def nom_image(path: str) -> str:
    """/wp-content/uploads/2026/06/a – b.jpg → wp-2026-06-a-b.jpg (sans « / »)."""
    reste = path.split("/wp-content/uploads/", 1)[-1]
    nom = re.sub(r"[^A-Za-z0-9._-]+", "-", reste.replace("/", "-")).strip("-")
    return f"wp-{nom}"[:180]
