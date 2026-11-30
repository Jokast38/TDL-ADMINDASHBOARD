"""Données structurées des articles (2026-11-30) : FAQ nettoyée, JSON-LD
libre validé (balise <script> retirée si collée avec)."""
import os
import sys

import pytest
from fastapi import HTTPException

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

from routers.blog import _nettoyer_donnees_structurees  # noqa: E402
from models.blog import BlogPostIn  # noqa: E402


def test_faq_et_json_ld_valides():
    doc = BlogPostIn(title="T", content="c", faq=[{"question": " Q ? ", "reponse": " R. "}, {"question": "", "reponse": "x"}],
                     json_ld='<script type="application/ld+json">{"@context": "https://schema.org"}</script>').model_dump()
    _nettoyer_donnees_structurees(doc)
    assert doc["faq"] == [{"question": "Q ?", "reponse": "R."}]
    assert doc["json_ld"] == '{"@context": "https://schema.org"}'


def test_json_ld_vide_et_invalide():
    doc = {"json_ld": "   "}
    _nettoyer_donnees_structurees(doc)
    assert doc["json_ld"] is None
    with pytest.raises(HTTPException) as e:
        _nettoyer_donnees_structurees({"json_ld": '{"headline": "x",}'})
    assert e.value.status_code == 400


def test_mise_a_jour_partielle_ne_touche_pas_la_faq():
    doc = {"title": "x"}
    _nettoyer_donnees_structurees(doc)
    assert doc == {"title": "x"}
