"""Liste d'émargement (2026-12-14) : seulement les inscrits actifs DE LA
SESSION, pas tous les élèves passés de la même formation (constaté dans
l'espace animateur d'Anas, CACES)."""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

from test_caces_session_flow import _Db  # noqa: E402
from routers import stages  # noqa: E402


def test_emargement_liste_uniquement_la_session(monkeypatch):
    db = _Db()
    monkeypatch.setattr(stages, "db", db)
    db.stages.docs.append({"id": "s2", "formation_id": "caces", "date_debut": "2026-12-07", "date_fin": "2026-12-09"})
    db.inscriptions.docs.extend([
        {"id": "i1", "formation_id": "caces", "stage_id": "s2", "status": "active", "student_name": "Actuel", "created_at": "2"},
        {"id": "i2", "formation_id": "caces", "stage_id": "s1", "status": "active", "student_name": "Session passée", "created_at": "1"},
        {"id": "i3", "formation_id": "caces", "stage_id": "s2", "status": "cancelled", "student_name": "Annulé", "created_at": "3"},
        {"id": "i4", "formation_id": "caces", "status": "active", "student_name": "Sans session", "created_at": "4"},
    ])
    res = asyncio.run(stages.stage_inscrits("s2", "2026-12-08", "matin", {"id": "a", "role": "admin"}))
    assert [i["student_name"] for i in res] == ["Actuel"]
