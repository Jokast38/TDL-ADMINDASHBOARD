"""Champ Adresse (2026-12-04) : suggestions via l'API Adresse de l'État
(Google refusait tout, facturation non activée) ; Google seulement en secours."""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

import pytest  # noqa: E402
from fastapi import HTTPException  # noqa: E402

from routers import places  # noqa: E402


class _Resp:
    def __init__(self, data, ok=True):
        self.data, self.ok = data, ok

    def raise_for_status(self):
        if not self.ok:
            raise RuntimeError("500")

    def json(self):
        return self.data


def _client(reponses, urls):
    class C:
        def __init__(self, **_k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_a):
            return False

        async def get(self, url, params=None):
            urls.append(url)
            r = reponses.pop(0)
            if isinstance(r, Exception):
                raise r
            return r
    return C


FEAT = {"features": [{"properties": {"label": "59 Avenue Joffre 93800 Épinay-sur-Seine", "city": "Épinay-sur-Seine"}}]}


def test_suggestion_puis_details_sans_google(monkeypatch):
    urls = []
    monkeypatch.setattr(places.httpx, "AsyncClient", _client([_Resp(FEAT)], urls))
    monkeypatch.setattr(places, "GOOGLE_PLACES_API_KEY", "")
    r = asyncio.run(places.places_autocomplete("59 avenue Joffre", user={}))
    (p,) = r["predictions"]
    assert p["description"] == "59 Avenue Joffre 93800 Épinay-sur-Seine" and urls == [places.BAN_URLS[0]]
    d = asyncio.run(places.places_details(p["place_id"], user={}))
    assert d == {"formatted_address": "59 Avenue Joffre 93800 Épinay-sur-Seine", "ville": "Épinay-sur-Seine"}


def test_deuxieme_adresse_si_premiere_en_panne(monkeypatch):
    urls = []
    monkeypatch.setattr(places.httpx, "AsyncClient", _client([RuntimeError("x"), _Resp(FEAT)], urls))
    r = asyncio.run(places.places_autocomplete("59 avenue Joffre", user={}))
    assert len(r["predictions"]) == 1 and urls == places.BAN_URLS


def test_tout_en_panne_sans_cle_erreur_visible(monkeypatch):
    monkeypatch.setattr(places.httpx, "AsyncClient", _client([_Resp({}, ok=False), _Resp({}, ok=False)], []))
    monkeypatch.setattr(places, "GOOGLE_PLACES_API_KEY", "")
    with pytest.raises(HTTPException) as e:
        asyncio.run(places.places_autocomplete("59 avenue Joffre", user={}))
    assert e.value.status_code == 503
