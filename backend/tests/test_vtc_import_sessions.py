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


def test_paiement_selon_cpf_et_notes():
    """2026-12-28 : notes réelles du fichier VTC_TAXI 2026."""
    sp = vi.statut_paiement
    assert sp("OUI", "CMA + CPF = OK")[0] == "cpf_valide"
    assert sp("OUI", "CPF RÉGLÉ AUPARAVANT")[0] == "cpf_valide"
    assert sp("OUI", "FRAIS DINSCRIPTION RÉGLÉ")[0] == "cpf_valide"
    assert sp("OUI", "RESTE CPF")[0] == "cpf_attente"
    assert sp("OUI", "EN ATTENTE DU DOCUMENT CPF")[0] == "cpf_attente"
    assert sp("OUI", "PASSE DEMAIN (VENDREDI) POUR REGLER CPF")[0] == "cpf_attente"
    assert sp("OUI", "LETTRE ENVOYER AU CPF DES QUE SA SE DEBLOQUE IL VALIDE AVEC LE CPF")[0] == "cpf_attente"
    assert sp("", "EN ATENTE DE REGLEMENT CMA ET VALIDATION CPF")[0] == "cpf_attente"
    assert sp("OUI", "FORMULE 1490€ VTC FINANCEMENT PERSO / LE PAIEMENT EN 4 FOIS A ÉTÉ LANCER")[0] == "paid"
    assert sp("OUI", "PAIEMENT LUI MEME EN PLUISIEUR FOIS REGLER AVEC ALMA")[0] == "paid"
    assert sp("NON", None) == ("cpf_attente", "CPF en attente (colonne CPF = NON)")
    assert sp(None, "")[0] == "cpf_attente"
