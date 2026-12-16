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


def test_inscription_sans_prospect_cree_son_prospect(monkeypatch):
    """2026-12-16 : une inscription sans prospect crée le sien, déjà qualifié."""
    db = _Db()
    monkeypatch.setattr(s, "db", db)
    db.leads.docs += [{"id": "l1", "name": "A", "email": "a@x.fr", "statut": "a_relancer"}]
    db.inscriptions.docs += [
        {"id": "i1", "student_email": "A@x.fr", "status": "active", "payment_status": "pending", "created_at": "2026-12-01"},
        # Même personne inscrite deux fois, sur place puis en ligne : un seul prospect.
        {"id": "i2", "student_name": "Bob", "student_phone": "06 11 22 33 44", "status": "active", "payment_status": "pending",
         "source": "admin_walkin", "formation_title": "VTC", "category": "VTC", "created_at": "2026-12-02"},
        {"id": "i3", "student_name": "Bob", "student_email": "bob@x.fr", "student_phone": "+33611223344", "status": "active",
         "payment_status": "paid", "source": "inscription_publique", "formation_title": "Taxi", "created_at": "2026-12-05"},
        {"id": "i4", "student_email": "annule@x.fr", "status": "annulee", "payment_status": "pending", "created_at": "2026-12-03"},
        {"id": "i5", "student_name": "Sans contact", "status": "active", "payment_status": "pending", "created_at": "2026-12-03"},
    ]
    db.leads.distinct = lambda *_a, **_k: _async([])
    changes = asyncio.run(s.synchroniser_tout())
    crees = [l for l in db.leads.docs if l.get("cree_depuis_inscription")]
    assert len(crees) == 1
    bob = crees[0]
    assert bob["name"] == "Bob" and bob["email"] == "bob@x.fr" and bob["inscription_id"] == "i3"
    assert bob["statut"] == "inscrit"                 # une des deux inscriptions est payée
    assert bob["source"] == "inscription_sur_place"   # origine = première inscription
    assert bob["created_at"] == "2026-12-02" and bob["interest"] == "Taxi"
    assert sum(1 for c in changes if c.get("cree")) == 1
    # l1 passe « En cours » ; au 2e passage plus rien à créer ni à changer.
    assert next(l for l in db.leads.docs if l["id"] == "l1")["statut"] == "en_cours_inscription"
    assert asyncio.run(s.synchroniser_tout()) == []


def test_origine_des_prospects_crees():
    from core.config import canonicalize_lead_origin
    assert canonicalize_lead_origin(s.source_prospect("admin_walkin")) == "sur_place"
    assert canonicalize_lead_origin(s.source_prospect("inscription_publique")) == "site_web"
    assert canonicalize_lead_origin(s.source_prospect("excel_import_vtc_taxi_2026")) == "vtc_taxi_excel"
    assert canonicalize_lead_origin(s.source_prospect(None)) == "ex_inscription"
