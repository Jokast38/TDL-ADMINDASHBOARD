"""Formations à plusieurs formules (VTC en ligne Standard 889 € / Premium
tutoré 1 590 €, demande du 2026-11-30)."""
import os
import sys

import pytest
from fastapi import HTTPException

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

from routers import inscriptions as ins  # noqa: E402
from routers import formations as fo  # noqa: E402

VTC = {"price": 889, "formules": [
    {"cle": "standard", "libelle": "Standard", "prix": 889, "elearning_tier": "standard"},
    {"cle": "premium_tutore", "libelle": "Premium tutoré", "prix": 1590, "elearning_tier": "premium"},
]}


def test_prix_suit_la_formule():
    assert ins._formule(VTC, "premium_tutore")["prix"] == 1590
    assert ins._formule(VTC, None)["cle"] == "standard"          # défaut : première formule
    assert ins._formule(VTC, "inconnue", strict=True) is None
    assert ins._formule({"price": 990}, "standard") is None       # formation à prix unique
    assert ins._champs_formule(VTC, "premium_tutore") == {
        "formule": "premium_tutore", "formule_libelle": "Premium tutoré", "elearning_tier": "premium"}


def test_formules_validees():
    out = fo._formules_valides([{"cle": "Premium Tutoré", "libelle": " Premium tutoré ", "prix": 1590, "elearning_tier": ""}])
    assert out[0]["cle"] == "premium_tutoré" and out[0]["libelle"] == "Premium tutoré" and out[0]["elearning_tier"] is None
    with pytest.raises(HTTPException):
        fo._formules_valides([{"cle": "a", "libelle": "A", "prix": 0}])
    with pytest.raises(HTTPException):
        fo._formules_valides([{"cle": "a", "libelle": "A", "prix": 1}, {"cle": "a", "libelle": "B", "prix": 2}])
