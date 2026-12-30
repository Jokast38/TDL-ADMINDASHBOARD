"""Demandes de l'Admin CACES du 2026-12-22 — routers/caces_exam.py,
routers/caces_cartes.py, core/caces_grilles.py :
- épreuves théoriques quand il le décide (pas seulement le jour prévu) ;
- pas de demi-point sur les grilles pratiques ;
- temps de référence T1/T2/T3 ;
- cartes et documents des sessions passées ;
- chaque action dans le journal d'activité."""
import os
import sys

import pytest
from fastapi import HTTPException

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_caces_session_flow import EXAM_DAY, TESTEUR, ce, env, run  # noqa: E402,F401
from routers import caces_cartes  # noqa: E402

ADMIN_CACES = {"id": "t1", "name": "Anas", "role": "animateur", "titre": "Testeur CACES", "admin_caces": True}


@pytest.fixture
def journal(env, monkeypatch):
    db, _today = env
    import services.activity as activity
    import services.suivi_prospects as suivi
    monkeypatch.setattr(activity, "db", db)
    monkeypatch.setattr(suivi, "noter_traitement", lambda entry: None)
    monkeypatch.setattr(caces_cartes, "db", db)
    return db.activity_log.docs


def test_admin_genere_et_corrige_hors_jour_examen(env, journal):
    db, today = env
    today["value"] = "2026-11-10"  # deux jours avant le jour prévu, sans déblocage
    with pytest.raises(HTTPException):
        run(ce.generate_papers("s1", ce.GenerateIn(grille="1"), TESTEUR))
    state = run(ce.generate_papers("s1", ce.GenerateIn(grille="1"), ADMIN_CACES))
    assert state["jour_examen"] and state["examen_libre_admin"]
    copie = db.caces_theorie_copies.docs[0]
    assert run(ce.correct_paper("s1", copie["id"], ce.CorrectionIn(erreurs=[1]), ADMIN_CACES))["pct"] == 99
    # Après la session aussi.
    today["value"] = "2026-12-20"
    run(ce.download_papers("s1", ADMIN_CACES))
    actions = [e["action"] for e in journal]
    assert "caces_questionnaires_generes" in actions and "caces_copie_corrigee" in actions
    assert "caces_document_telecharge" in actions and "caces_grille_mois" in actions
    gen = next(e for e in journal if e["action"] == "caces_questionnaires_generes")
    assert gen["user_name"] == "Anas" and gen["meta"]["admin_caces"] and "hors jour d'examen" in gen["meta"]["note"]
    assert gen["target_type"] == "stage" and gen["target_id"] == "s1"


def test_pas_de_demi_point():
    g = ce.grille_pratique("3")
    crit = g["volets"][0]["themes"][0]["points"][0]["criteres"][0]
    with pytest.raises(ValueError) as e:
        ce.score_pratique("3", {f"0:{crit['id']}": 0.5})
    assert "demi-point" in str(e.value)
    ce.score_pratique("3", {f"0:{crit['id']}": 1})


def test_temps_de_reference():
    assert ce.grille_pratique("3")["temps_reference"] == {
        "T1": {"reference": 10, "max": 13}, "T2": {"reference": 32, "max": 42}, "T3": {"reference": 3.8, "max": 5}}
    assert ce.grille_pratique("1B")["temps_reference"]["T1"] == {"reference": 7.7, "max": 10}
    assert ce.grille_pratique("5")["temps_reference"]["T2"] == {"reference": 27, "max": 35}
    assert ce.grille_pratique("4")["temps_reference"] is None


def test_pratique_journalisee(env, journal):
    g = ce.grille_pratique("3")
    notes = {f"0:{c['id']}": c["max"] for t in g["volets"][0]["themes"] for p in t["points"] for c in p["criteres"]}
    run(ce.record_practical("s1", ce.PratiqueIn(inscription_id="i1", category="3", notes=notes, temps={"T1": "9 min"}), TESTEUR))
    e = next(x for x in journal if x["action"] == "caces_pratique_notee")
    assert e["meta"]["name"] == "Candidat 1" and "réussie" in e["meta"]["status"] and e["meta"]["note"] == "T1 = 9 min"
    assert "admin_caces" not in e["meta"]


def test_admin_voit_toutes_les_sessions_cartes(env, journal):
    db, today = env
    db.stages.docs.append({"id": "s9", "formation_id": "fc", "formation_titre": "CACES R489", "date_debut": "2026-10-01",
                           "date_fin": "2026-10-02", "animateur_ids": ["autre"]})
    today["value"] = "2026-12-20"
    out = run(caces_cartes.mes_cartes(ADMIN_CACES))
    assert {s["stage_id"] for s in out["sessions"]} == {"s1", "s9"}
    assert all(s["fenetre"]["ouvert"] for s in out["sessions"])
    # Un testeur sans le rôle ne voit que ses sessions.
    assert {s["stage_id"] for s in run(caces_cartes.mes_cartes(TESTEUR))["sessions"]} == {"s1"}


def test_temps_max_depasse_echec_meme_a_100_points(env, journal):
    """Demande du 2026-12-22 : un temps T1, T2 ou T3 au-delà du maximum de la
    fiche officielle fait échouer l'épreuve, même à 70 points ou plus."""
    from core.caces_grilles import minutes_saisies, temps_depasses
    assert minutes_saisies("4:30") == 4.5 and minutes_saisies("1h05") == 65 and minutes_saisies("90 s") == 1.5
    assert minutes_saisies("13 min") == 13 and minutes_saisies("") is None and minutes_saisies("vite") is None
    assert temps_depasses("3", {"T1": "13", "T2": "42", "T3": "5"}) == []  # au maximum pile : OK
    assert temps_depasses("3", {"T1": "13:30", "T3": "6 min"}) == ["T1", "T3"]
    assert temps_depasses("4", {"T1": "99"}) == []  # pas de temps de référence pour la cat. 4

    g = ce.grille_pratique("3")
    notes = {f"0:{c['id']}": c["max"] for t in g["volets"][0]["themes"] for p in t["points"] for c in p["criteres"]}
    assert ce.score_pratique("3", notes, {"T2": "40 min"})["passed"] is True
    score = ce.score_pratique("3", notes, {"T2": "43 min"})
    assert score["total"] == 100 and score["passed"] is False and score["temps_depasses"] == ["T2"]

    ev = run(ce.record_practical("s1", ce.PratiqueIn(inscription_id="i1", category="3", notes=notes, temps={"T2": "43 min"}), TESTEUR))
    assert ev["passed"] is False and ev["total"] == 100 and ev["temps_depasses"] == ["T2"]
    e = next(x for x in journal if x["action"] == "caces_pratique_notee")
    assert "échouée" in e["meta"]["status"] and "temps max dépassé : T2" in e["meta"]["status"]


def test_feuille_presence_toute_la_session(env, journal, monkeypatch):
    """Demande du 2026-12-23 : une feuille pour toute la session, chaque jour
    en matin / après-midi, formateur et testeur séparés."""
    import fitz
    import routers.caces_attestations as att
    db, _today = env
    monkeypatch.setattr(att, "db", db)
    db.users.docs[:] = [{"id": "t1", "name": "Anas CUCHE", "titre": "Testeur CACES"}, {"id": "f1", "name": "Rémy FORMATEUR", "titre": "Formateur"}]
    db.inscriptions.docs[0]["caces_categories"] = ["3", "1B"]
    db.inscriptions.docs[1]["caces_categories"] = ["5"]
    pdf = run(ce.download_emargement("s1", None, ADMIN_CACES)).body
    texte = "".join(p.get_text() for p in fitz.open(stream=pdf, filetype="pdf"))
    for attendu in ("MARDI 10/11", "MERCREDI 11/11", "JEUDI 12/11", "Formateur : Rémy FORMATEUR", "Testeur : Anas CUCHE",
                    "Catégorie(s) : 1B, 3, 5", "8h – 12h", "13h – 16h", "Candidat"):
        assert attendu in texte, texte[:400]


def test_feuille_presence_remplie_avec_signatures():
    """2026-12-30 : signature manuscrite dans la case, ABS, Présent (ancien
    émargement sans image), signatures formateur / testeur en bas."""
    import io
    from PIL import Image as PILImage
    import pymupdf
    from services.caces_feuille_presence_pdf import feuille_presence_pdf
    buf = io.BytesIO()
    PILImage.new("RGB", (120, 40), "white").save(buf, "PNG")
    png = buf.getvalue()
    info = {"telephone": "01", "categories": "1B", "lieu": "Épinay", "date_debut": "2026-12-28", "date_fin": "2026-12-29",
            "formateurs": ["Wilfrid SOURECHE"], "testeurs": ["Anas CUCHE"]}
    cases = {("i1", "2026-12-28", 0): png, ("i1", "2026-12-28", 1): "Présent", ("i2", "2026-12-29", 0): "ABS"}
    equipe = {"FORMATEUR": {("2026-12-28", 0): png}, "TESTEUR": {("2026-12-29", 1): png}}
    pdf = feuille_presence_pdf(info, ["2026-12-28", "2026-12-29"], [("DUPONT", "Jean", "i1"), ("MARTIN", "Paul", "i2")],
                               "08:00", "16:00", cases, equipe)
    page = pymupdf.open(stream=pdf, filetype="pdf")[0]
    texte = page.get_text()
    assert "Présent" in texte and "ABS" in texte and "DUPONT" in texte
    assert len(page.get_image_info()) >= 4  # logo + case + formateur + testeur
