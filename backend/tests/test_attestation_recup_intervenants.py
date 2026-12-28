"""Attestation de stage de récupération de points (2026-12-28) : BAFM et
psychologue = formateurs placés sur la session ; attestations listées dans
le dossier ; session de l'inscription si l'émargement est sur papier."""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

import pytest  # noqa: E402
from test_caces_session_flow import _Db  # noqa: E402
from routers import stage_attestations as sa, dossier_attestations as da  # noqa: E402

SETTINGS = {"attestation_psychologue_nom": "Psy par défaut", "attestation_psychologue_numero": "P-000"}


def run(c):
    return asyncio.run(c)


@pytest.fixture
def db(monkeypatch):
    d = _Db()
    monkeypatch.setattr(sa, "db", d)
    monkeypatch.setattr(da, "db", d)
    d.users.docs += [
        {"id": "psy", "name": "Assar PSY", "titre": "Psychologue", "agrement_bafm_numero": "ADELI-1"},
        {"id": "bafm", "name": "Nassera BAFM", "titre": "Animatrice BAFM", "matricule": "B-17"},
        {"id": "bafm2", "name": "Malik", "titre": "BAFM"},
    ]
    return d


def test_bafm_et_psy_places_meme_si_le_psy_est_en_premier(db):
    anim, _, _ = run(sa.intervenants_recup({"animateur_ids": ["psy", "bafm"]}, SETTINGS))
    assert anim["bafm_nom"] == "Nassera BAFM" and anim["bafm_numero"] == "B-17"
    assert anim["psychologue_nom"] == "Assar PSY" and anim["psychologue_numero"] == "ADELI-1"


def test_psy_par_defaut_seulement_si_aucun_place(db):
    anim, _, _ = run(sa.intervenants_recup({"animateur_ids": ["bafm"]}, SETTINGS))
    assert anim["bafm_nom"] == "Nassera BAFM" and anim["psychologue_nom"] == "Psy par défaut"


def test_plusieurs_bafm_chacun_sa_ligne(db):
    anim, _, _ = run(sa.intervenants_recup({"animateur_ids": ["bafm", "bafm2", "psy"]}, SETTINGS))
    assert [(f["titre"], f["nom"]) for f in anim["formateurs_list"]] == [
        ("BAFM", "Nassera BAFM"), ("BAFM", "Malik"), ("Psychologue", "Assar PSY")]


def test_stage_de_l_inscription_si_emargement_papier(db):
    db.inscriptions.docs.append({"id": "i1", "stage_id": "s1"})
    db.stages.docs.append({"id": "s1", "date_debut": "2026-12-01", "date_fin": "2026-12-02"})
    assert run(sa._find_completed_stage({"inscription_id": "i1"}))["id"] == "s1"


def test_liste_des_attestations_du_dossier(db):
    db.inscriptions.docs.append({"id": "i1", "stage_id": "s1"})
    db.stages.docs.append({"id": "s1", "date_debut": "2026-12-01", "date_fin": "2026-12-02"})
    db.generated_docs.docs.append({"id": "g1", "inscription_id": "i1", "type_doc": "attestation_presence",
                                   "session_date": "2026-12-01", "periode": "matin", "storage_path": "x"})
    d = {"id": "d1", "category": "PERMIS", "inscription_id": "i1", "attestation_ville": "Paris"}
    liste = run(da._liste(d))
    assert liste[0]["cle"] == "recup_a_signer" and liste[0]["disponible"] and "adresse" in liste[0]["manque"]
    assert liste[1]["titre"] == "Attestation de présence — 01/12/2026 (matin)"
    signe = run(da._liste({**d, "attestation_pdf_path": "p.pdf", "attestation_signed_at": "2026-12-03T10:00:00"}))
    assert signe[0]["cle"] == "recup_signee"


def test_separer_nom():
    assert sa.separer_nom("KAOUSSI Rayan") == ("KAOUSSI", "Rayan")
    assert sa.separer_nom("Rayan KAOUSSI") == ("KAOUSSI", "Rayan")
    assert sa.separer_nom("Jean De La FONTAINE") == ("FONTAINE", "Jean De La")
    assert sa.separer_nom("rayan kaoussi") == ("kaoussi", "rayan")
    st = sa.stagiaire_attestation({"student_name": "X Y", "student_nom": "de la Fontaine", "student_prenom": "Jean"})
    assert (st["nom"], st["prenom"]) == ("DE LA FONTAINE", "JEAN")
