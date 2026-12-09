"""Téléphone obligatoire sur les inscriptions, demandes de rappel et chatbot (2026-12-09)."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

import pytest
from fastapi import HTTPException

from core.phone import telephone_obligatoire, telephone_valide


@pytest.mark.parametrize("raw,attendu", [
    ("06 12 34 56 78", "0612345678"),
    ("06.12.34.56.78", "0612345678"),
    ("+33 6 12 34 56 78", "+33612345678"),
    ("0033612345678", "0033612345678"),
    ("+32 470 12 34 56", "+32470123456"),
])
def test_numeros_acceptes(raw, attendu):
    assert telephone_obligatoire(raw) == attendu


@pytest.mark.parametrize("raw", ["", "   ", None])
def test_numero_manquant(raw):
    with pytest.raises(HTTPException) as e:
        telephone_obligatoire(raw)
    assert e.value.status_code == 400 and "obligatoire" in e.value.detail


@pytest.mark.parametrize("raw", ["0612", "06123456789", "abc", "0012345678", "test@mail.fr"])
def test_numero_invalide(raw):
    assert telephone_valide(raw) is None
    with pytest.raises(HTTPException):
        telephone_obligatoire(raw)
