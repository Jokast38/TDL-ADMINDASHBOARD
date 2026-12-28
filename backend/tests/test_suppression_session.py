"""Suppression d'une session (routers/stages.py, demande du 2026-12-28) :
ouverte à la responsable d'admission, refusée s'il reste des inscrits,
session + émargements archivés — base simulée."""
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
from routers import stages  # noqa: E402
from core import caces_access, caces_corbeille  # noqa: E402
from core.config import ROLES_SESSIONS_DELETE  # noqa: E402

LYDIA = {"id": "u1", "name": "Lydia", "role": "responsable_admission"}


def run(c):
    return asyncio.run(c)


@pytest.fixture
def db(monkeypatch):
    d = _Db()

    async def delete_many(query):
        coll = d.emargements
        coll.docs[:] = [x for x in coll.docs if x.get("stage_id") != query.get("stage_id")]
    d.emargements.delete_many = delete_many
    for mod in (stages, caces_access, caces_corbeille):
        monkeypatch.setattr(mod, "db", d)
    logs = []

    async def fake_log(*a, **_k):
        logs.append(a)
    monkeypatch.setattr(stages, "log_action", fake_log)
    d.logs = logs
    d.formations.docs.append({"id": "f1", "category": "SSIAP"})
    d.stages.docs.append({"id": "s1", "formation_id": "f1", "formation_titre": "SSIAP 1", "date_debut": "2027-01-12"})
    d.emargements.docs.append({"id": "e1", "stage_id": "s1"})
    return d


def test_roles_autorises():
    assert "responsable_admission" in ROLES_SESSIONS_DELETE and "admin" in ROLES_SESSIONS_DELETE
    assert "agent_telephonique" not in ROLES_SESSIONS_DELETE


def test_refus_si_inscrits(db):
    db.inscriptions.docs.append({"id": "i1", "stage_id": "s1", "status": "active"})
    with pytest.raises(HTTPException) as e:
        run(stages.delete_stage("s1", LYDIA))
    assert e.value.status_code == 409
    assert db.stages.docs and db.emargements.docs


def test_suppression_archivee(db):
    db.inscriptions.docs.append({"id": "i2", "stage_id": "s1", "status": "cancelled"})
    assert run(stages.delete_stage("s1", LYDIA)) == {"ok": True}
    assert not db.stages.docs and not db.emargements.docs
    arch = db.caces_suppressions.docs[0]
    assert arch["type"] == "session" and arch["par_name"] == "Lydia"
    assert arch["objet"]["stage"]["id"] == "s1" and arch["objet"]["emargements"][0]["id"] == "e1"
    assert db.logs and db.logs[0][1] == "session_supprimee"
