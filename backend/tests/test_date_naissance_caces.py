"""Date de naissance à l'inscription CACES (2026-12-09)."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

import pytest
from fastapi import HTTPException

from routers.inscriptions import _date_naissance, _jjmmaaaa
from services.caces import _naissance_iso


def test_date_naissance_valide():
    assert _date_naissance("1990-04-12") == "1990-04-12"
    assert _date_naissance("") is None
    assert _jjmmaaaa("1990-04-12") == "12/04/1990"


@pytest.mark.parametrize("raw", ["12/04/1990", "2024-01-01", "1800-01-01", "abc"])
def test_date_naissance_refusee(raw):
    with pytest.raises(HTTPException):
        _date_naissance(raw)


def test_naissance_fiche_vers_carte():
    assert _naissance_iso("12/04/1990") == "1990-04-12"
    assert _naissance_iso("1990-04-12") == "1990-04-12"
    assert _naissance_iso("n/a") is None and _naissance_iso(None) is None
