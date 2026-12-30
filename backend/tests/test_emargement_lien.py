"""Émargement à distance par lien personnel (2026-12-29, Wilfrid) : l'email
ouvrait l'espace apprenant, qui demandait une connexion (les apprenants CACES
n'ont pas de mot de passe). Le lien ouvre maintenant la signature directement."""
import asyncio
import os
import sys

import pytest
from fastapi import HTTPException

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_caces_session_flow import _Db  # noqa: E402
import routers.emargements as E  # noqa: E402
from models.stage import EmargementRequestIn  # noqa: E402

FORMATEUR = {"id": "f1", "name": "Wilfrid", "role": "animateur"}


def run(c):
    return asyncio.run(c)


@pytest.fixture
def env(monkeypatch):
    db = _Db()
    monkeypatch.setattr(E, "db", db)
    db.stages.docs.append({"id": "s1", "formation_id": "fo1", "formation_titre": "CACES R489", "lieu_ville": "Épinay"})
    db.formations.docs.append({"id": "fo1", "title": "CACES R489"})
    db.inscriptions.docs.append({"id": "i1", "stage_id": "s1", "status": "active", "student_id": "u1",
                                 "student_name": "Jean DUPONT", "student_email": "jean@x.fr"})
    mails, signes, ouvert = [], [], {"v": True}

    async def mail(to, subject, html, **k):
        mails.append({"to": to, "html": html})
        return {"status": "sent"}

    async def rien(*a, **k):
        return None

    async def finalize(stage, payload, signed_by_animateur_id=None, signed_by_student=False, **k):
        signes.append(payload)
        return {}, {}
    monkeypatch.setattr(E, "send_email", mail)
    monkeypatch.setattr(E, "send_push_to_user", rien)
    monkeypatch.setattr(E, "require_formateur_access", lambda *a, **k: None)
    monkeypatch.setattr(E, "_stage_days", lambda stage: ["2026-12-29"])
    monkeypatch.setattr(E, "access_status", lambda stage: {"ouvert": ouvert["v"], "jour": "2026-12-29", "message": "Session fermée"})
    monkeypatch.setattr(E, "_finalize_emargement", finalize)
    monkeypatch.setattr(E, "_notify_if_all_signed", rien)
    return db, mails, signes, ouvert


def test_lien_personnel_sans_connexion(env):
    db, mails, signes, ouvert = env
    assert run(E.request_emargements("s1", EmargementRequestIn(session_date="2026-12-29", periode="matin"), FORMATEUR))["notified"] == 1
    token = db.emargement_requests.docs[0]["token"]
    assert len(token) >= 20 and f"/emargement/{token}" in mails[0]["html"] and "/espace-eleve" not in mails[0]["html"]

    info = run(E.emargement_lien(token))
    assert info["student_name"] == "Jean DUPONT" and info["signable"] and not info["signe"]
    with pytest.raises(HTTPException) as e:
        run(E.emargement_lien("x" * 30))
    assert e.value.status_code == 404
    with pytest.raises(HTTPException):
        run(E.signer_par_lien(token, E.EmargementLienIn(signature_data_url="rien")))

    ouvert["v"] = False  # session fermée : trop tard
    with pytest.raises(HTTPException) as e:
        run(E.signer_par_lien(token, E.EmargementLienIn(signature_data_url="data:image/png;base64,AAAA")))
    assert e.value.status_code == 403
    ouvert["v"] = True
    assert run(E.signer_par_lien(token, E.EmargementLienIn(signature_data_url="data:image/png;base64,AAAA")))["ok"]
    assert signes[0].inscription_id == "i1" and signes[0].periode == "matin"
    assert db.emargement_requests.docs[0]["status"] == "signed" and run(E.emargement_lien(token))["signe"]
    with pytest.raises(HTTPException) as e:  # une seule signature
        run(E.signer_par_lien(token, E.EmargementLienIn(signature_data_url="data:image/png;base64,AAAA")))
    assert e.value.status_code == 409
