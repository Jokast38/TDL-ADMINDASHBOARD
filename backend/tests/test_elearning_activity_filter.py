"""Filtre « activité » et annulation du déblocage d'examen blanc (14/12/2026)."""
import asyncio

import pytest
from fastapi import HTTPException

from routers import elearning
from services import tdl_brain


def test_filtre_activite_transmis_a_tdl_brain(monkeypatch):
    appels = []

    async def faux_call(method, path, **kwargs):
        appels.append((method, path, kwargs.get("params")))
        return {"apprenants": [], "total": 0}

    monkeypatch.setattr(tdl_brain, "_call", faux_call)
    asyncio.run(elearning.list_apprenants(activity="never", limit=1000, user={}))
    assert appels[0][2]["activity"] == "never"

    asyncio.run(elearning.list_apprenants(limit=100, user={}))
    assert "activity" not in appels[1][2]


def test_filtre_activite_invalide_refuse():
    with pytest.raises(HTTPException) as e:
        asyncio.run(elearning.list_apprenants(activity="n_importe_quoi", user={}))
    assert e.value.status_code == 400


def test_annulation_deblocage_examen_blanc(monkeypatch):
    appels = []

    async def faux_call(method, path, **kwargs):
        appels.append((method, path))

    monkeypatch.setattr(tdl_brain, "_call", faux_call)
    assert asyncio.run(elearning.cancel_apprenant_exam_blanc_unlock("abc", user={})) == {"ok": True}
    assert appels == [("DELETE", "/api/v1/apprenants/abc/exam-blanc-unlock")]
