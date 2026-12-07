"""Replanifier un rendez-vous (2026-12-07) : la personne rappelle en avance."""
import asyncio
import os
import sys
from datetime import datetime, timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

import pytest
from fastapi import HTTPException

import routers.call_center as cc
from core.rdv_suivi import PARIS
from models.call_appointment import RdvReplanifierIn


class _Res:
    def __init__(self, n):
        self.matched_count = n


class _Cursor:
    def __init__(self, docs):
        self.docs = docs

    async def to_list(self, _n):
        return self.docs


def _match(doc, query):
    for k, v in query.items():
        if isinstance(v, dict) and "$in" in v:
            if doc.get(k) not in v["$in"]:
                return False
        elif doc.get(k) != v:
            return False
    return True


class _Coll:
    def __init__(self, docs=None):
        self.docs = docs or []

    async def find_one(self, query, _p=None):
        return next((dict(d) for d in self.docs if _match(d, query)), None)

    def find(self, query, _p=None):
        return _Cursor([dict(d) for d in self.docs if _match(d, query)])

    async def update_one(self, query, update):
        for d in self.docs:
            if _match(d, query):
                d.update(update.get("$set", {}))
                for k, v in update.get("$push", {}).items():
                    d.setdefault(k, []).extend(v["$each"] if isinstance(v, dict) and "$each" in v else [v])
                return _Res(1)
        return _Res(0)


class _Db:
    def __init__(self, appts):
        self.call_appointments = _Coll(appts)
        self.users = _Coll([{"id": "u1", "name": "Sarah"}, {"id": "u2", "name": "Karim"}])
        self.leads = _Coll([{"id": "L1", "name": "Jean"}])
        self.meta_lead_imports = _Coll()


def _iso(dt):
    return dt.isoformat()


@pytest.fixture
def env(monkeypatch):
    demain = (datetime.now(PARIS) + timedelta(days=1)).replace(hour=10, minute=0, second=0, microsecond=0)
    appts = [
        {"id": "A", "lead_id": "L1", "lead_name": "Jean", "commercial_id": "u1", "commercial_name": "Sarah",
         "scheduled_at": _iso(demain + timedelta(days=2)), "status": "planifie", "reminder_sent": True},
        {"id": "B", "lead_id": "L1", "commercial_id": "u1", "scheduled_at": _iso(demain), "status": "planifie"},
        {"id": "C", "lead_id": "L1", "commercial_id": "u1", "scheduled_at": _iso(demain), "status": "effectue"},
    ]
    db = _Db(appts)
    monkeypatch.setattr(cc, "db", db)
    envoyes = []

    async def _confirm(appt, kind="confirmation"):
        envoyes.append((appt["id"], kind))

    async def _log(*a, **k):
        return None

    monkeypatch.setattr(cc, "confirm_to_prospect", _confirm)
    monkeypatch.setattr(cc, "log_action", _log)
    return db, demain, envoyes


USER = {"id": "u2", "name": "Karim", "role": "agent_telephonique"}


def test_replanifie_avance_le_rdv_et_garde_l_historique(env):
    db, demain, envoyes = env
    nouveau = _iso(demain + timedelta(hours=2))
    out = asyncio.run(cc.replanifier_rendez_vous("A", RdvReplanifierIn(scheduled_at=nouveau, motif="A rappelé en avance"), USER))
    assert out["scheduled_at"] == nouveau and out["status"] == "planifie" and out["reminder_sent"] is False
    assert out["commercial_id"] == "u1"  # même personne par défaut
    assert out["nb_replanifications"] == 1 and out["replanifications"][0]["motif"] == "A rappelé en avance"
    assert out["replanifications"][0]["by_name"] == "Karim"
    assert "Replanifié" in out["notes_history"][-1]["text"]
    assert "Replanifié" in db.leads.docs[0]["notes"]
    assert envoyes == [("A", "modification")]


def test_creneau_deja_pris_refuse(env):
    _, demain, _ = env
    with pytest.raises(HTTPException) as e:
        asyncio.run(cc.replanifier_rendez_vous("A", RdvReplanifierIn(scheduled_at=_iso(demain)), USER))
    assert e.value.status_code == 409


def test_absent_replanifie_autre_personne_sans_prevenir(env):
    db, demain, envoyes = env
    db.call_appointments.docs[0]["status"] = "absent"
    out = asyncio.run(cc.replanifier_rendez_vous("A", RdvReplanifierIn(
        scheduled_at=_iso(demain), commercial_id="u2", prevenir=False), USER))
    assert out["status"] == "planifie" and out["commercial_name"] == "Karim"
    assert out["replanifications"][0]["ancien_statut"] == "absent"
    assert envoyes == []


def test_refus_effectue_et_date_passee(env):
    _, demain, _ = env
    with pytest.raises(HTTPException):
        asyncio.run(cc.replanifier_rendez_vous("C", RdvReplanifierIn(scheduled_at=_iso(demain + timedelta(days=3))), USER))
    with pytest.raises(HTTPException):
        asyncio.run(cc.replanifier_rendez_vous("A", RdvReplanifierIn(scheduled_at=_iso(demain - timedelta(days=3))), USER))
