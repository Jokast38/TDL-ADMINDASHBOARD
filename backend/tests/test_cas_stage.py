"""Cas du stage de récupération de points : 4 cas (2026-12-10)."""
from core.stage_recup_points import (
    CAS_STAGE_CHOICES, CAS_STAGE_LABELS, CAS_STAGE_DESCRIPTIONS, CAS_STAGE_SHORT_NAMES,
    cas_stage_label, cas_stage_valide,
)


def test_quatre_cas_complets_et_numerotes():
    assert len(CAS_STAGE_CHOICES) == 4
    for i, cas in enumerate(CAS_STAGE_CHOICES, start=1):
        assert CAS_STAGE_LABELS[cas].startswith(f"Cas n°{i} ")
        assert cas in CAS_STAGE_DESCRIPTIONS and f"Cas n°{i}" in CAS_STAGE_SHORT_NAMES[cas]


def test_validation_et_defaut():
    assert cas_stage_valide("composition_penale") == "composition_penale"
    assert cas_stage_valide("n_importe_quoi") is None and cas_stage_valide(None) is None
    assert cas_stage_label(None).startswith("Cas n°1")
    assert cas_stage_label("peine_complementaire").startswith("Cas n°4")
