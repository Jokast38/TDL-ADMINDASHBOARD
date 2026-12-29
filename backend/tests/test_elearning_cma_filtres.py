"""Filtres inscription CMA / dossier CMA et statut CMA manuel (29/12/2026)."""
import asyncio

import pytest
from fastapi import HTTPException

from models.elearning import ElearningUpdateIn
from routers import elearning
from services import tdl_brain


def _capture(monkeypatch, reponse):
    appels = []

    async def faux_call(method, path, **kwargs):
        appels.append((method, path, kwargs.get("params"), kwargs.get("json")))
        return reponse

    monkeypatch.setattr(tdl_brain, "_call", faux_call)
    return appels


def test_filtres_cma_et_dossier_transmis(monkeypatch):
    appels = _capture(monkeypatch, {"apprenants": [], "total": 0})
    asyncio.run(elearning.list_apprenants(cma="valide", dossier="complet", limit=1000, user={}))
    assert appels[0][2]["cma"] == "valide"
    assert appels[0][2]["dossier"] == "complet"

    asyncio.run(elearning.list_apprenants(limit=100, user={}))
    assert "cma" not in appels[1][2] and "dossier" not in appels[1][2]


@pytest.mark.parametrize("champ", ["cma", "dossier"])
def test_filtre_invalide_refuse(champ):
    with pytest.raises(HTTPException) as e:
        asyncio.run(elearning.list_apprenants(**{champ: "n_importe_quoi"}, user={}))
    assert e.value.status_code == 400


def test_statut_cma_manuel_transmis(monkeypatch):
    appels = _capture(monkeypatch, {"apprenant": {"id": "abc", "cmaRegistrationStatus": "valide"}})
    res = asyncio.run(elearning.update_apprenant("abc", ElearningUpdateIn(cma_registration_status="valide"), user={}))
    assert res["cmaRegistrationStatus"] == "valide"
    assert appels[0][:2] == ("PATCH", "/api/v1/apprenants/abc")
    assert appels[0][3] == {"cmaRegistrationStatus": "valide"}


def test_statut_cma_manuel_invalide_refuse():
    with pytest.raises(HTTPException) as e:
        asyncio.run(elearning.update_apprenant("abc", ElearningUpdateIn(cma_registration_status="oui"), user={}))
    assert e.value.status_code == 400


def test_statistiques_transmises(monkeypatch):
    appels = _capture(monkeypatch, {"stats": {"total": 3}})
    res = asyncio.run(elearning.apprenants_stats(tier="uber", user={}))
    assert res["stats"]["total"] == 3
    assert appels[0][:3] == ("GET", "/api/v1/apprenants/stats", {"tier": "uber"})
    with pytest.raises(HTTPException):
        asyncio.run(elearning.apprenants_stats(tier="autre", user={}))
