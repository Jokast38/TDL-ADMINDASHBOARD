"""Qualification des prospects tirée des inscriptions (2026-12-14) —
services/lead_inscription_sync.py."""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_caces_session_flow import _Db  # noqa: E402
from services import lead_inscription_sync as s  # noqa: E402
from services.lead_migration import statut_to_qualification  # noqa: E402


def _i(**kw):
    return {"id": "x", "status": "active", "payment_status": "pending", "contact_status": "en_cours", **kw}


def test_regles():
    assert s.etat_inscriptions([]) is None
    assert s.etat_inscriptions([_i()]) == "en_cours_inscription"
    # Le paiement seul suffit (décision du 2026-12-14).
    assert s.etat_inscriptions([_i(payment_status="paid")]) == "inscrit"
    assert s.etat_inscriptions([_i(payment_status="cpf_attente", contact_status="finalisee")]) == "en_cours_inscription"
    assert s.etat_inscriptions([_i(payment_status="paid", contact_status="finalisee")]) == "inscrit"
    assert s.etat_inscriptions([_i(payment_status="cpf_valide", contact_status="finalisee")]) == "inscrit"
    assert s.etat_inscriptions([_i(payment_status="paid", contact_status="finalisee", status="annulee")]) is None

    assert s.statut_cible("a_relancer", "inscrit") == "inscrit"
    assert s.statut_cible("inscrit", "inscrit") is None
    assert s.statut_cible("inscrit", None) == "en_cours_inscription"      # « Inscrit » sans paiement : redescend
    assert s.statut_cible("inscrit", "en_cours_inscription") == "en_cours_inscription"
    assert s.statut_cible("a_contacter", "en_cours_inscription") == "en_cours_inscription"
    assert s.statut_cible("non_interesse", "en_cours_inscription") is None  # clos par un agent : inchangé
    assert s.statut_cible("paye", "en_cours_inscription") is None           # payé par lien : inchangé
    assert s.statut_cible("a_relancer", None) is None


def test_interesse_n_est_plus_une_qualification():
    assert statut_to_qualification({"statut": "a_relancer", "chaleur": "chaud"}) == "a_relancer"
    assert statut_to_qualification({"statut": "en_cours_inscription"}) == "en_cours_inscription"


def test_synchro(monkeypatch):
    db = _Db()
    monkeypatch.setattr(s, "db", db)
    db.leads.docs += [
        {"id": "l1", "name": "A", "email": "A@x.fr", "statut": "a_relancer"},
        {"id": "l2", "name": "B", "phone": "+33612345678", "statut": "inscrit"},
        {"id": "l3", "name": "C", "email": "c@x.fr", "statut": "inscrit"},
    ]
    db.inscriptions.docs += [
        {"id": "i1", "student_email": "a@x.fr", "status": "active", "payment_status": "cpf_valide", "contact_status": "finalisee"},
        {"id": "i2", "student_phone": "06 12 34 56 78", "status": "active", "payment_status": "processing", "contact_status": "en_cours"},
    ]
    db.leads.distinct = lambda *_a, **_k: _async([])
    changes = asyncio.run(s.synchroniser_tout())
    statuts = {l["id"]: l["statut"] for l in db.leads.docs}
    assert statuts == {"l1": "inscrit", "l2": "en_cours_inscription", "l3": "en_cours_inscription"}
    assert len(changes) == 3
    assert asyncio.run(s.synchroniser_tout()) == []  # rien de plus au 2e passage


async def _async(v):
    return v
