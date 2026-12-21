"""Demandes des nouvelles pages formations (2026-12-14) — routers/demandes_pages.py."""
import asyncio
import os
import sys

import pytest
from fastapi import HTTPException

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

from test_caces_session_flow import _Db  # noqa: E402
from routers import demandes_pages as dp  # noqa: E402

BASE = {"name": "Jean  Dupont", "email": "jean@x.fr", "phone": "06 12 34 56 78", "centre": "epinay",
        "session": "Du 11 janvier 2027 au 15 janvier 2027", "financement": "CPF", "participants": 1,
        "price_estimate": 1190, "source_url": "https://www.tdl-formation.fr/formations/caces"}


@pytest.fixture
def env(monkeypatch):
    db = _Db()
    monkeypatch.setattr(dp, "db", db)
    db.formations.docs.extend([
        {"id": "f-caces", "slug": "caces-r489-cat-3-chariot-elevateur", "category": "CACES"},
        {"id": "f-points", "slug": "recuperation-points-de-permis", "category": "PERMIS"},
        {"id": "f-vtc", "slug": "formation-vtc", "category": "VTC_TAXI"},
    ])
    recus = []

    async def creer(payload, request, naissance_facultative=False):
        recus.append((payload, naissance_facultative))
        return {"inscription": {"id": "i1"}, "dossier": {}}
    monkeypatch.setattr(dp, "creer_inscription", creer)
    return recus


def test_caces_recyclage_categorie_3_sans_date_de_naissance(env):
    res = asyncio.run(dp.demande_page(dp.DemandePageIn(**BASE, formation="caces", type="R489 Cat. 3 – Recyclage"), None))
    assert res == {"ok": True, "id": "i1"}
    payload, facultative = env[0]
    assert facultative and payload.formation_id == "f-caces" and payload.formule == "recyclage"
    assert payload.caces_categories == ["3"] and payload.financing_mode == "cpf"
    assert payload.student_name == "Jean Dupont" and payload.student_phone == "0612345678"
    assert payload.center == "Épinay-sur-Seine" and payload.source == "page_formation"
    assert "Session souhaitée : Du 11 janvier 2027" in payload.notes and "Estimation affichée : 1 190 €" in payload.notes


def test_stage_48n_et_secours_par_famille(env):
    asyncio.run(dp.demande_page(dp.DemandePageIn(**BASE, formation="points", type="Stage obligatoire (lettre 48N)"), None))
    assert env[0][0].formation_id == "f-points" and env[0][0].cas_stage == "obligatoire_probatoire"
    asyncio.run(dp.demande_page(dp.DemandePageIn(**BASE, formation="vtc", type="Type inconnu"), None))
    assert env[1][0].formation_id == "f-vtc"
    with pytest.raises(HTTPException):
        asyncio.run(dp.demande_page(dp.DemandePageIn(**BASE, formation="inconnue", type="?"), None))


def test_libelles_caces_des_fiches_du_18_12(env):
    """Formules R489 du 17/12 telles qu'écrites dans les maquettes d'Ayoub."""
    for libelle, formule, categories in (("R489 – Pack 1B + 3 + 5", "pack_3_categories", ["1B", "3", "5"]),
                                         ("R489 – 1 catégorie (1B, 3 ou 5)", "une_categorie", None),
                                         ("R489 – Recyclage", "recyclage", None)):
        asyncio.run(dp.demande_page(dp.DemandePageIn(**BASE, formation="caces", type=libelle), None))
        payload = env[-1][0]
        assert payload.formation_id == "f-caces" and payload.formule == formule
        assert payload.caces_categories == categories
