"""Grille théorique du mois (demande du 2026-12-21) : plus de tirage au sort,
une grille choisie par le premier testeur du mois, la même pour toutes les
sessions et tous les formateurs — routers/caces_exam.py."""
import os
import sys

import pytest
from fastapi import HTTPException

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_caces_session_flow import ADMIN, EXAM_DAY, TESTEUR, ce, env, run  # noqa: E402,F401

TESTEUR2 = {"id": "t2", "name": "Testeur Deux", "role": "animateur", "titre": "Testeur CACES"}


def _seconde_session(db, sid="s2", jour=EXAM_DAY):
    db.stages.docs.append({"id": sid, "formation_id": "fc", "formation_titre": "CACES R489", "date_debut": jour,
                           "date_fin": jour, "lieu_ville": "Creil", "animateur_ids": ["t2"]})
    db.inscriptions.docs.append({"id": f"{sid}-i", "stage_id": sid, "status": "active", "student_id": f"{sid}-u",
                                 "student_name": "Candidat S2", "student_email": "s2@x.fr"})
    db.users.docs.append({"id": "t2", "name": "Testeur Deux", "signature_path": "signatures/t1.png"})


def test_choix_obligatoire_puis_meme_grille_pour_tout_le_mois(env):
    db, _today = env
    with pytest.raises(HTTPException) as e:
        run(ce.generate_papers("s1", ce.GenerateIn(), TESTEUR))
    assert e.value.status_code == 400 and "novembre 2026" in e.value.detail
    assert not db.caces_grilles_mois.docs

    state = run(ce.generate_papers("s1", ce.GenerateIn(grille="2"), TESTEUR))
    assert {c["grille"] for c in db.caces_theorie_copies.docs} == {"2"}
    assert state["grille_mois"]["numero"] == "2" and state["grille_mois"]["choisie_par"] == "Testeur Un"
    assert state["mois_examen"] == "2026-11"

    # Un autre testeur, une autre session du même mois : grille 2 imposée.
    _seconde_session(db)
    with pytest.raises(HTTPException) as e:
        run(ce.generate_papers("s2", ce.GenerateIn(grille="1"), TESTEUR2))
    assert e.value.status_code == 409 and "grille 2" in e.value.detail
    run(ce.generate_papers("s2", ce.GenerateIn(), TESTEUR2))
    copie_s2 = next(c for c in db.caces_theorie_copies.docs if c["stage_id"] == "s2")
    assert copie_s2["grille"] == "2"


def test_nouveau_mois_nouvelle_grille(env):
    db, today = env
    run(ce.generate_papers("s1", ce.GenerateIn(grille="1"), TESTEUR))
    _seconde_session(db, jour="2026-12-03")
    today["value"] = "2026-12-03"
    with pytest.raises(HTTPException):
        run(ce.generate_papers("s2", ce.GenerateIn(), TESTEUR2))
    run(ce.generate_papers("s2", ce.GenerateIn(grille="2"), TESTEUR2))
    assert {g["mois"]: g["numero"] for g in db.caces_grilles_mois.docs} == {"2026-11": "1", "2026-12": "2"}


def test_equipe_change_la_grille_du_mois(env):
    db, _today = env
    run(ce.generate_papers("s1", ce.GenerateIn(grille="1"), TESTEUR))
    out = run(ce.changer_grille_du_mois("2026-11", ce.GrilleMoisIn(numero="2"), ADMIN))
    assert out["numero"] == "2" and out["choisie_par"] == "Admin"
    # Les copies déjà générées gardent leur grille ; les suivantes prennent la nouvelle.
    assert {c["grille"] for c in db.caces_theorie_copies.docs} == {"1"}
    _seconde_session(db)
    run(ce.generate_papers("s2", ce.GenerateIn(), TESTEUR2))
    assert next(c for c in db.caces_theorie_copies.docs if c["stage_id"] == "s2")["grille"] == "2"
    with pytest.raises(HTTPException):
        run(ce.changer_grille_du_mois("2026-11", ce.GrilleMoisIn(numero="5"), ADMIN))
    with pytest.raises(HTTPException):
        run(ce.changer_grille_du_mois("novembre", ce.GrilleMoisIn(numero="1"), ADMIN))
