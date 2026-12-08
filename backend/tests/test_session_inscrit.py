"""Session de l'inscription sous la qualification « Inscrit » / « Payé » (2026-12-08)."""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

import services.session_inscrit as si


class _Cursor:
    def __init__(self, docs):
        self.docs = docs

    def sort(self, key, direction):
        self.docs = sorted(self.docs, key=lambda d: d.get(key) or "", reverse=direction == -1)
        return self

    async def to_list(self, _n):
        return self.docs


def _ok(doc, cond):
    k, v = next(iter(cond.items()))
    return doc.get(k) in v["$in"]


class _Coll:
    def __init__(self, docs):
        self.docs = docs

    def find(self, query, _p=None):
        if "$or" in query:
            return _Cursor([d for d in self.docs if any(_ok(d, c) for c in query["$or"])])
        return _Cursor([d for d in self.docs if _ok(d, query)])


class _Db:
    inscriptions = _Coll([
        {"id": "i1", "student_email": "jean@x.fr", "stage_id": "s1", "status": "active", "created_at": "2026-12-01"},
        {"id": "i0", "student_email": "jean@x.fr", "stage_id": "s0", "status": "annulee", "created_at": "2026-12-05"},
        {"id": "i2", "student_email": "paul@x.fr", "student_phone": "06 12 34 56 78", "status": "active",
         "reservation_non_payee": True, "stage_choisi_id": "s1", "created_at": "2026-12-02"},
        {"id": "i3", "student_email": "zoe@x.fr", "status": "active", "en_attente_placement": True,
         "session_choisie_retiree": {"date_debut": "2026-12-01"}, "created_at": "2026-12-03"},
    ])
    stages = _Coll([{"id": "s1", "date_debut": "2026-12-14", "date_fin": "2026-12-18", "lieu_ville": "Épinay"}])


def test_session_des_inscrits(monkeypatch):
    monkeypatch.setattr(si, "db", _Db())
    items = [
        {"id": "a", "qualification": "inscrit", "email": "Jean@x.fr"},
        {"id": "b", "qualification": "paye", "email": "autre@x.fr", "phone": "+33612345678"},
        {"id": "c", "qualification": "inscrit", "email": "zoe@x.fr"},
        {"id": "d", "qualification": "interesse", "email": "jean@x.fr"},
        {"id": "e", "qualification": "inscrit", "email": "inconnu@x.fr"},
    ]
    asyncio.run(si.ajouter_sessions(items))
    a, b, c, d, e = items
    # inscription annulée ignorée, session affectée
    assert (a["session_inscription"]["date_debut"], a["session_inscription"]["date_fin"]) == ("2026-12-14", "2026-12-18")
    # retrouvée par téléphone : pas affectée, session choisie en attente de paiement
    assert b["session_inscription"]["date_debut"] is None
    assert b["session_inscription"]["reservation_non_payee"] and b["session_inscription"]["session_choisie_debut"] == "2026-12-14"
    assert c["session_inscription"]["en_attente_placement"] and c["session_inscription"]["session_retiree_debut"] == "2026-12-01"
    assert "session_inscription" not in d
    assert e["session_inscription"] is None
