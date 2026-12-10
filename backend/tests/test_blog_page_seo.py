"""Blog (2026-12-04) : HTML de départ complet des articles, une seule adresse
par article (slug propre, doublons et anciennes adresses en 301), liens
Markdown cliquables, bouton « S'inscrire » de la formation liée."""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

import pytest  # noqa: E402

from services import blog_urls, page_seo  # noqa: E402


class _Cursor:
    def __init__(self, docs):
        self.docs = docs

    def sort(self, *_a):
        return self

    async def to_list(self, _n):
        return [dict(d) for d in self.docs]


class _Coll:
    def __init__(self, docs):
        self.docs = docs

    def _ok(self, d, q):
        return all(d.get(k) == v for k, v in q.items())

    def find(self, q=None, _p=None):
        return _Cursor([d for d in self.docs if self._ok(d, q or {})])

    async def find_one(self, q, _p=None):
        return next((dict(d) for d in self.docs if self._ok(d, q)), None)


class _Db:
    def __init__(self):
        p = {"status": "published", "content": "Voir la [FAQ de l'INRS](https://www.inrs.fr/faq.pdf) et notre "
                                               "[formation](https://www.tdl-formation.fr/formations/caces).\n\n"
                                               "![](ADRESSE-IMAGE-YOUTUBE)\n\n<script>alert(1)</script>"}
        self.blog_posts = _Coll([
            {**p, "id": "a", "slug": "guide-points-2026", "title": "Guide points 2026", "published_at": "2026-09-03T10",
             "formation_id": "f1", "seo_description": "Tout sur les points", "cover_image": "/img/c.jpg"},
            {**p, "id": "b", "slug": "guide-points-2026-2", "title": "Guide Points 2026", "published_at": "2026-09-04T10"},
            {**p, "id": "c", "slug": "formation vtc paris", "title": "Formation VTC Paris", "published_at": "2026-10-01T10",
             "anciens_slugs": ["vtc-paris-ancien"]},
            {**p, "id": "d", "slug": "brouillon", "title": "Brouillon", "status": "draft"},
        ])
        self.formations = _Coll([{"id": "f1", "slug": "recuperation-points", "title": "Stage récupération de points",
                                  "active": True, "category": "PERMIS", "price": 230, "description": "Stage **agréé**."}])


@pytest.fixture(autouse=True)
def db(monkeypatch):
    fake = _Db()
    monkeypatch.setattr(blog_urls, "db", fake)
    monkeypatch.setattr(page_seo, "db", fake)
    blog_urls.vider_cache()
    return fake


def _page(path):
    return asyncio.run(page_seo.page_seo(path))


def test_article_html_de_depart_complet():
    r = _page("/blog/guide-points-2026")
    assert r["status"] == 200
    head, body = r["head_html"], r["body_html"]
    assert "<title>Guide points 2026 — TDL Formation</title>" in head
    assert 'content="Tout sur les points"' in head and 'og:image" content="https://www.tdl-formation.fr/img/c.jpg"' in head
    assert 'rel="canonical" href="https://www.tdl-formation.fr/blog/guide-points-2026"' in head
    assert "<h1>Guide points 2026</h1>" in body
    # Liens Markdown cliquables ; lien vers notre site rendu relatif.
    assert '<a href="https://www.inrs.fr/faq.pdf" target="_blank" rel="noopener">' in body
    assert '<a href="/formations/caces">' in body
    assert "ADRESSE-IMAGE" not in body and "<script>" not in body
    # Formation liée -> bouton « S'inscrire » vers sa page.
    assert 'href="/formations/recuperation-points"' in body and "S&#x27;inscrire" in body


def test_une_seule_adresse_par_article_et_301(monkeypatch):
    # Données de test indépendantes de la vraie liste des redirections.
    monkeypatch.setattr(blog_urls, "REDIRECTIONS", {})
    blog_urls.vider_cache()
    assert _page("/blog/guide-points-2026-2") == {"status": 301, "location": "/blog/guide-points-2026"}
    assert _page("/blog/formation%20vtc%20paris") == {"status": 301, "location": "/blog/formation-vtc-paris"}
    assert _page("/blog/vtc-paris-ancien") == {"status": 301, "location": "/blog/formation-vtc-paris"}
    assert _page("/blog/formation-vtc-paris")["status"] == 200
    assert _page("/blog/brouillon")["status"] == 404
    _, canon = asyncio.run(blog_urls.table_adresses())
    assert sorted(canon) == ["formation-vtc-paris", "guide-points-2026"]


def test_fiche_formation():
    r = _page("/formations/recuperation-points")
    assert r["status"] == 200 and "<h1>Stage récupération de points</h1>" in r["body_html"]
    assert "<strong>agréé</strong>" in r["body_html"] and "/inscription?formation=f1" in r["body_html"]
    assert _page("/formations/f1") == {"status": 301, "location": "/formations/recuperation-points"}
    assert _page("/formations/inconnue")["status"] == 404
