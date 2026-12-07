"""Import Excel VTC/Taxi (2026-12-07) : rattache les candidats à la session
déjà planifiée (même formation, mois, centre, créneau) au lieu d'en recréer
une au 2e lundi du mois."""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

from routers import vtc_import as vi  # noqa: E402


class _Cur:
    def __init__(self, d):
        self.d = d

    async def to_list(self, _n):
        return self.d


class _Stages:
    def __init__(self, docs):
        self.docs = docs

    def find(self, q, _p=None):
        import re
        pref = re.compile(q["date_debut"]["$regex"])
        return _Cur([d for d in self.docs if d["formation_id"] == q["formation_id"] and pref.match(d["date_debut"])
                     and d.get("statut") != "annule"])


STAGES = [
    {"id": "import", "formation_id": "vtc", "date_debut": "2026-12-14", "lieu_ville": "Épinay-sur-Seine", "creneau": "JOUR",
     "import_key": "vtc_import_x"},
    {"id": "jour-epinay", "formation_id": "vtc", "date_debut": "2026-12-07", "lieu_ville": "Epinay-sur-Seine", "heure_debut": "09:00"},
    {"id": "soir-epinay", "formation_id": "vtc", "date_debut": "2026-12-07", "lieu_ville": "Épinay-sur-Seine", "heure_debut": "18:00"},
    {"id": "jour-creil", "formation_id": "vtc", "date_debut": "2026-12-14", "lieu_ville": "Creil", "creneau": "JOUR"},
    {"id": "annulee", "formation_id": "vtc", "date_debut": "2026-12-01", "lieu_ville": "Creil", "creneau": "SOIR", "statut": "annule"},
]


def _trouve(monkeypatch, *args):
    monkeypatch.setattr(vi.db, "stages", _Stages(STAGES), raising=False)
    s = asyncio.run(vi.session_existante("vtc", 2026, 12, *args))
    return s and s["id"]


def test_session_existante_prioritaire(monkeypatch):
    assert _trouve(monkeypatch, "EPINAY-SUR-SEINE", "JOUR") == "jour-epinay"
    assert _trouve(monkeypatch, "EPINAY-SUR-SEINE", "SOIR") == "soir-epinay"  # créneau déduit de 18:00
    assert _trouve(monkeypatch, "CREIL", "JOUR") == "jour-creil"
    assert _trouve(monkeypatch, "CREIL", "SOIR") is None  # annulée ignorée -> création
