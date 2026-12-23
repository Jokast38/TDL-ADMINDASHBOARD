"""Réinscription à l'examen CMA après échec (2026-12-23)."""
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
from models.inscription import InscriptionIn  # noqa: E402
from routers import inscriptions  # noqa: E402
from services import reinscription_cma  # noqa: E402

STAFF = {"id": "s1", "name": "Lina", "role": "admin"}


async def _rien(*_a, **_k):
    return None


@pytest.fixture
def env(monkeypatch):
    d = _Db()
    monkeypatch.setattr(inscriptions, "db", d)
    monkeypatch.setattr(reinscription_cma, "db", d)
    qui = {"user": STAFF}

    async def utilisateur(_req):
        return qui["user"]
    monkeypatch.setattr(inscriptions, "get_optional_user", utilisateur)
    for nom in ("log_action", "trigger_n8n", "send_email", "notify_public_inscription",
                "notify_custom_inscription_recipients", "send_capi_event"):
        monkeypatch.setattr(inscriptions, nom, _rien)
    monkeypatch.setattr(inscriptions.TrelloService, "create_card", staticmethod(_rien))
    import services.meta_rapprochement as mr
    import services.rappels_inscriptions as ri
    import services.lead_inscription_sync as ls
    monkeypatch.setattr(mr, "rapprocher_inscription", _rien)
    monkeypatch.setattr(ri, "cloturer_rappels_inscrit", _rien)
    monkeypatch.setattr(ls, "synchroniser_inscription", _rien)
    return d, qui


def _payload(formation_id, email="karim@x.fr", **extra):
    return InscriptionIn(formation_id=formation_id, student_name="Karim", student_email=email,
                         student_phone="0612345678", source="admin_walkin", **extra)


def test_formation_creee_une_seule_fois_et_hors_catalogue(env):
    d, _ = env
    f1 = asyncio.run(reinscription_cma.formation_reinscription())
    f2 = asyncio.run(reinscription_cma.formation_reinscription())
    assert f1["id"] == f2["id"] and len(d.formations.docs) == 1
    assert f1["active"] is False and f1["category"] == "VTC_TAXI" and f1["reinscription_cma"] is True


def test_inscription_avec_montant_saisi_et_titre_precis(env):
    d, _ = env
    f = asyncio.run(reinscription_cma.formation_reinscription())
    res = asyncio.run(inscriptions.creer_inscription(
        _payload(f["id"], price=250, reinscription_examen="taxi", reinscription_epreuve="pratique"), None))
    i = res["inscription"]
    assert i["price"] == 250
    assert i["reinscription_cma"] == {"examen": "TAXI", "epreuve": "pratique"}
    assert i["formation_title"] == "Réinscription examen CMA — Taxi (pratique)"
    assert res["dossier"]["formation_title"] == i["formation_title"]
    assert res["dossier"]["documents_requis"] == []


def test_refus_sans_montant_examen_ou_hors_equipe(env):
    _, qui = env
    f = asyncio.run(reinscription_cma.formation_reinscription())
    cas = [
        dict(reinscription_examen="VTC", reinscription_epreuve="theorique"),             # pas de montant
        dict(price=0, reinscription_examen="VTC", reinscription_epreuve="theorique"),    # montant nul
        dict(price=200, reinscription_epreuve="theorique"),                              # pas d'examen
        dict(price=200, reinscription_examen="VTC", reinscription_epreuve="oral"),       # épreuve inconnue
    ]
    for extra in cas:
        with pytest.raises(HTTPException) as e:
            asyncio.run(inscriptions.creer_inscription(_payload(f["id"], **extra), None))
        assert e.value.status_code == 400
    qui["user"] = None  # visiteur du site public
    with pytest.raises(HTTPException) as e:
        asyncio.run(inscriptions.creer_inscription(
            _payload(f["id"], price=200, reinscription_examen="VTC", reinscription_epreuve="theorique"), None))
    assert e.value.status_code == 403


def test_autre_epreuve_cree_une_nouvelle_inscription(env):
    d, _ = env
    f = asyncio.run(reinscription_cma.formation_reinscription())
    asyncio.run(inscriptions.creer_inscription(
        _payload(f["id"], price=200, reinscription_examen="VTC", reinscription_epreuve="theorique"), None))
    asyncio.run(inscriptions.creer_inscription(
        _payload(f["id"], price=200, reinscription_examen="VTC", reinscription_epreuve="pratique"), None))
    assert [i["reinscription_cma"]["epreuve"] for i in d.inscriptions.docs] == ["theorique", "pratique"]
