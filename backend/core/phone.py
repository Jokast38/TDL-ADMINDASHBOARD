"""Téléphone obligatoire sur toutes les entrées (2026-12-09) : des inscriptions
arrivaient sans numéro (formulaire du site, inscriptions sur place), impossibles
à rappeler."""
import re
from typing import Optional

from fastapi import HTTPException

# Français (06 12 34 56 78, +33 6 12 34 56 78, 0033...) ou international (+XX…).
_FR = re.compile(r"^(0[1-9]\d{8}|\+33[1-9]\d{8}|0033[1-9]\d{8})$")
_INTL = re.compile(r"^\+[1-9]\d{7,14}$")

MSG_OBLIGATOIRE = "Le numéro de téléphone est obligatoire"
MSG_INVALIDE = "Numéro de téléphone invalide (10 chiffres, ex : 06 12 34 56 78)"


def telephone_valide(raw: Optional[str]) -> Optional[str]:
    """Numéro nettoyé (espaces, points, tirets retirés) s'il est valide, sinon None."""
    cleaned = re.sub(r"[\s.\-()]", "", raw or "")
    if _FR.match(cleaned) or _INTL.match(cleaned):
        return cleaned
    return None


def telephone_obligatoire(raw: Optional[str]) -> str:
    """Erreur 400 si le numéro manque ou n'est pas un numéro de téléphone."""
    if not (raw or "").strip():
        raise HTTPException(status_code=400, detail=MSG_OBLIGATOIRE)
    phone = telephone_valide(raw)
    if not phone:
        raise HTTPException(status_code=400, detail=MSG_INVALIDE)
    return phone
