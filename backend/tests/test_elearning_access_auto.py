"""Accès e-learning automatique à l'inscription VTC payée (2026-12-04) :
compte créé directement avec le niveau de l'offre (accès ouvert), et un
compte en attente d'activation est activé ET rouvert."""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

from services import elearning_access as ea  # noqa: E402

INSC = {"category": "VTC_TAXI", "student_email": "k@x.fr", "student_name": "Karim Benali"}


def _brain(monkeypatch, existant=None):
    appels = []

    async def create(**kw):
        appels.append(("create", kw))
        return {"apprenant": existant or {"id": "n", "elearningTier": kw.get("elearning_tier")}}

    async def update(aid, **kw):
        appels.append(("update", aid, kw))
        return {}
    monkeypatch.setattr(ea, "create_or_match_apprenant", create)
    monkeypatch.setattr(ea, "update_apprenant", update)
    return appels


def test_nouveau_compte_cree_avec_le_niveau_de_l_offre(monkeypatch):
    appels = _brain(monkeypatch)
    asyncio.run(ea.grant_standard_brain_access({**INSC, "elearning_tier": "premium"}))
    assert appels == [("create", {"email": "k@x.fr", "first_name": "Karim", "last_name": "Benali",
                                  "elearning_tier": "premium"})]


def test_sans_formule_standard(monkeypatch):
    appels = _brain(monkeypatch)
    asyncio.run(ea.grant_standard_brain_access(INSC))
    assert appels[0][1]["elearning_tier"] == "standard"


def test_compte_en_attente_active_et_rouvert(monkeypatch):
    appels = _brain(monkeypatch, existant={"id": "a1", "elearningTier": None})
    asyncio.run(ea.grant_standard_brain_access(INSC))
    assert appels[1] == ("update", "a1", {"elearning_tier": "standard", "only_if_pending": True, "active": True})


def test_compte_avec_niveau_inchange_et_hors_vtc_ignore(monkeypatch):
    appels = _brain(monkeypatch, existant={"id": "a1", "elearningTier": "premium"})
    asyncio.run(ea.grant_standard_brain_access(INSC))
    assert [a[0] for a in appels] == ["create"]
    appels.clear()
    asyncio.run(ea.grant_standard_brain_access({**INSC, "category": "CACES"}))
    assert appels == []
