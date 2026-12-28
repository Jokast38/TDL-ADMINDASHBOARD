"""Aperçu du RDV sous les notes des prospects « RDV pris » (2026-12-28)."""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

from test_caces_session_flow import _Db  # noqa: E402
from routers import leads  # noqa: E402


def test_prochain_rdv_sinon_dernier(monkeypatch):
    d = _Db()
    monkeypatch.setattr(leads, "db", d)
    d.call_appointments.docs += [
        {"id": "a", "lead_id": "l1", "scheduled_at": "2020-01-01T09:00:00.000Z", "status": "fait", "commercial_name": "Bouchra"},
        {"id": "b", "lead_id": "l1", "scheduled_at": "2099-01-05T14:30:00.000Z", "status": "planifie", "kind": "physique"},
        {"id": "c", "lead_id": "l1", "scheduled_at": "2099-01-01T10:00:00.000Z", "status": "annule"},
        {"id": "d", "lead_id": "old-meta", "scheduled_at": "2020-02-01T10:00:00.000Z", "status": "absent"},
        {"id": "e", "lead_id": "l3", "scheduled_at": "2099-01-01T10:00:00.000Z", "status": "planifie"},
    ]
    items = [{"id": "l1", "qualification": "rdv_pris"}, {"id": "l2", "qualification": "rdv_pris"},
             {"id": "l3", "qualification": "a_relancer"}]
    asyncio.run(leads._avec_rdv(items, {"old-meta": "l2"}))
    assert items[0]["rdv"]["scheduled_at"].startswith("2099-01-05")  # prochain, l'annulé ignoré
    assert items[1]["rdv"]["status"] == "absent"  # ancienne fiche Meta reliée
    assert "rdv" not in items[2]  # pas « RDV pris »
