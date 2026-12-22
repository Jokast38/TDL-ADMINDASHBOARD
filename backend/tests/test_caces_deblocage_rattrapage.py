"""Déblocage de l'examen par l'Admin CACES avant le jour prévu et rattrapage
de questions à la correction théorique (demande du 2026-12-14) —
routers/caces_exam.py."""
import os
import sys

import pytest
from fastapi import HTTPException

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_caces_session_flow import ADMIN, EXAM_DAY, TESTEUR, ce, env, run  # noqa: E402,F401

ADMIN_CACES = {"id": "ac", "name": "Anas", "role": "animateur", "titre": "Testeur CACES", "admin_caces": True}


def test_deblocage_examen_avant_le_jour(env):
    db, today = env
    today["value"] = "2026-11-10"
    with pytest.raises(HTTPException):
        run(ce.generate_papers("s1", ce.GenerateIn(), TESTEUR))
    assert ce.examen_ouvert(db.stages.docs[0]) is False

    out = run(ce.debloquer_examen("s1", ce.DeblocageIn(debloque=True), ADMIN_CACES))
    assert out["jour_examen"] and out["examen_debloque_par"] == "Anas"
    run(ce.generate_papers("s1", ce.GenerateIn(grille="1"), TESTEUR))
    assert len(db.caces_theorie_copies.docs) == 2
    copie = db.caces_theorie_copies.docs[0]
    assert run(ce.correct_paper("s1", copie["id"], ce.CorrectionIn(erreurs=[1]), TESTEUR))["pct"] == 99

    # Le lendemain du jour prévu, l'examen se referme comme d'habitude.
    today["value"] = "2026-11-20"
    assert ce.examen_ouvert(db.stages.docs[0]) is False
    with pytest.raises(HTTPException):
        run(ce.debloquer_examen("s1", ce.DeblocageIn(debloque=True), ADMIN))

    # Annulation du déblocage.
    today["value"] = "2026-11-10"
    run(ce.debloquer_examen("s1", ce.DeblocageIn(debloque=False), ADMIN))
    assert ce.examen_ouvert(db.stages.docs[0]) is False


def test_rattrapage_question_manquee(env):
    db, today = env
    today["value"] = EXAM_DAY
    run(ce.generate_papers("s1", ce.GenerateIn(grille="1"), TESTEUR))
    copie = db.caces_theorie_copies.docs[0]
    # 31 erreurs -> 69 % : échec ; on en accorde 2 -> 71 % : réussite (si les thèmes tiennent).
    themes = [q["theme"] for q in copie["questions"]]
    # Erreurs réparties pour rester au-dessus de 50 % dans chaque thème.
    quota = {"generales": 7, "technologie": 12, "abaque": 4, "exploitation": 8}
    erreurs = []
    for i, t in enumerate(themes, start=1):
        if quota[t]:
            erreurs.append(i)
            quota[t] -= 1
    echec = run(ce.correct_paper("s1", copie["id"], ce.CorrectionIn(erreurs=erreurs), TESTEUR))
    assert not echec["passed"] and echec["bonnes"] == 69

    # Une question juste ne peut pas être « rattrapée » : ignorée.
    juste = next(i for i in range(1, 101) if i not in erreurs)
    ok = run(ce.correct_paper("s1", copie["id"], ce.CorrectionIn(erreurs=erreurs, rattrapages=erreurs[:2] + [juste]), TESTEUR))
    assert ok["passed"] and ok["bonnes"] == 71
    assert ok["rattrapages"] == sorted(erreurs[:2])
    assert ok["erreurs"] == sorted(erreurs[2:])
    assert db.caces_theorie_copies.docs[0]["resultat"]["rattrapages"] == sorted(erreurs[:2])
