"""Anciens articles en double (liste 1, 2026-12-10) : 301 vers l'article gardé."""
from services import blog_urls


def test_slug_brut_et_slug_propre():
    cible = "/blog/formation-vtc-paris-2-centres-facilement-accessibles"
    assert blog_urls.redirection("formation vtc paris") == cible
    assert blog_urls.redirection("formation-vtc-paris") == cible


def test_scooter_vers_le_blog():
    assert blog_urls.redirection("scooter-electrique-vs-velo-electrique-pour-la-ville-que-choisir") == "/blog"


def test_article_garde_non_redirige():
    for cible in set(blog_urls.REDIRECTIONS.values()):
        if cible != "/blog":
            assert blog_urls.redirection(cible.split("/blog/")[1]) is None


def test_inconnu():
    assert blog_urls.redirection("nexiste-pas-999") is None
    assert blog_urls.redirection("") is None
