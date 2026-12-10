"""Inscrit oublié ajouté à une session passée (2026-12-10) : placé sans quota
ni attente de paiement, et sans convocation."""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

import pytest
from fastapi import HTTPException

import routers.inscriptions as ri
from models.inscription import StageAssignIn


class _Coll:
    def __init__(self, docs):
        self.docs = docs

    def _match(self, d, q):
        for k, v in q.items():
            if isinstance(v, dict) and "$ne" in v:
                if d.get(k) == v["$ne"]:
                    return False
            elif d.get(k) != v:
                return False
        return True

    async def find_one(self, q, _p=None):
        return next((dict(d) for d in self.docs if self._match(d, q)), None)

    async def update_one(self, q, upd):
        for d in self.docs:
            if self._match(d, q):
                d.update(upd.get("$set", {}))


class _Db:
    def __init__(self, stage):
        self.inscriptions = _Coll([{
            "id": "i1", "student_name": "Jean Oublié", "student_email": "jean@x.fr", "formation_id": "f1",
            "status": "active", "payment_status": "pending", "stage_id": None,
        }])
        self.stages = _Coll([stage])


@pytest.fixture
def env(monkeypatch):
    envois, journal = [], []

    async def _log(*a, **k):
        journal.append(a[1])

    async def _mail(*a, **k):
        envois.append(a)

    monkeypatch.setattr(ri, "log_action", _log)
    monkeypatch.setattr(ri, "send_email", _mail)

    def installer(stage):
        db = _Db(stage)
        monkeypatch.setattr(ri, "db", db)
        return db
    return installer, envois, journal


USER = {"id": "u1", "name": "Agent", "role": "admin"}


def test_session_passee_complete_et_non_paye(env):
    installer, envois, journal = env
    db = installer({"id": "s1", "formation_id": "f1", "formation_titre": "Stage points",
                    "date_debut": "2026-11-02", "date_fin": "2026-11-03", "statut": "complet", "capacite_max": 1})
    r = asyncio.run(ri.assign_inscription_stage("i1", StageAssignIn(stage_id="s1"), USER))
    assert r["stage_id"] == "s1" and db.inscriptions.docs[0]["stage_id"] == "s1"
    assert envois == [] and journal == ["inscription_ajout_session_passee"]


def test_session_a_venir_complete_reste_bloquee(env):
    installer, _, _ = env
    installer({"id": "s2", "formation_id": "f1", "date_debut": "2099-01-05", "date_fin": "2099-01-06",
               "statut": "complet", "capacite_max": 1})
    # Inscription payée : prend une place, donc la garde « complet » s'applique.
    ri.db.inscriptions.docs[0]["payment_status"] = "paid"
    with pytest.raises(HTTPException) as e:
        asyncio.run(ri.assign_inscription_stage("i1", StageAssignIn(stage_id="s2"), USER))
    assert e.value.status_code == 409
