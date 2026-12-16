"""Un rendez-vous pris clôt la demande de rappel ouverte (2026-12-16)."""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_caces_session_flow import _Db  # noqa: E402
from services import rappels_inscriptions as s  # noqa: E402


def test_rdv_pris_clot_le_rappel(monkeypatch):
    db = _Db()
    monkeypatch.setattr(s, "db", db)
    db.callback_requests.docs += [
        {"id": "r1", "telephone": "06 11 22 33 44", "statut": "a_rappeler", "created_at": "2026-12-10"},
        {"id": "r2", "lead_id": "l9", "statut": "en_cours", "created_at": "2026-12-11"},
        {"id": "r3", "telephone": "0611223344", "statut": "traite", "handled": True, "created_at": "2026-12-09"},  # déjà clos
        {"id": "r4", "telephone": "0611223344", "statut": "a_rappeler", "created_at": "2026-12-20"},  # après le RDV
        {"id": "r5", "telephone": "0699999999", "statut": "a_rappeler", "created_at": "2026-12-10"},  # autre personne
    ]
    appt = {"id": "a1", "lead_id": "l9", "lead_phone": "+33611223344", "scheduled_at": "2026-12-18T09:00:00+01:00",
            "commercial_name": "Ana", "created_at": "2026-12-15"}
    n = asyncio.run(s.cloturer_rappels_rdv(appt, {"id": "u1", "name": "Ana"}))
    statuts = {r["id"]: r["statut"] for r in db.callback_requests.docs}
    assert n == 2
    assert statuts == {"r1": "rdv_pris", "r2": "rdv_pris", "r3": "traite", "r4": "a_rappeler", "r5": "a_rappeler"}
    r1 = next(r for r in db.callback_requests.docs if r["id"] == "r1")
    assert r1["handled"] is True and r1["rdv_id"] == "a1" and r1["tentatives"][-1]["resultat"] == "rdv_pris"
