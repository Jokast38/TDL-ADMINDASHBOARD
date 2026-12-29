"""Contenu de l'attestation de stage de récupération de points (2026-12-29) :
dates « du … au … », adresse du centre selon la session, cas de stage sans
défaut silencieux, identité reprise du profil (pièces) et de l'inscription."""
import asyncio
import io

import routers.stage_attestations as A
from services.pdf import generate_stage_recup_points_attestation


def test_adresse_selon_le_centre():
    assert A.adresse_stage({"lieu_ville": "Creil"}) == "TOP DRIVE LEARNING, 27 Place Saint-Médard, 60100 Creil"
    assert A.adresse_stage({"lieu_ville": "Épinay-sur-Seine (93)"}) == "TOP DRIVE LEARNING, 59 Avenue Joffre, 93800 Épinay-sur-Seine"
    assert A.adresse_stage(None) == ""


def test_cas_non_renseigne_reste_a_preciser():
    assert "à préciser" in A.libelle_cas(None)
    assert A.libelle_cas("obligatoire_probatoire").startswith("Cas n°2")


def test_identite_reprise_du_profil_puis_de_l_inscription(monkeypatch):
    async def profil(_sid):
        return {"numero_permis": "123456789012", "ville": "Creil", "code_postal": "60100"}

    class Insc:
        async def find_one(self, *a, **k):
            return {"date_naissance": "1990-05-04"}

    class Db:
        inscriptions = Insc()

    monkeypatch.setattr(A.identity_extraction, "get_profile_defaults", profil)
    monkeypatch.setattr(A, "db", Db())
    dossier = {"student_id": "u1", "inscription_id": "i1", "student_name": "Jean DUPONT",
               "attestation_numero_permis": "999"}
    s = asyncio.run(A.stagiaire_attestation_complet(dossier))
    assert s["numero_permis"] == "999"  # la fiche du stagiaire prime
    assert s["ville"] == "60100 Creil"
    assert s["date_naissance"] == "1990-05-04"
    assert s["nom"] == "DUPONT" and s["prenom"] == "JEAN"


def _texte(pdf: bytes) -> str:
    from pypdf import PdfReader
    return " ".join(PdfReader(io.BytesIO(pdf)).pages[0].extract_text().split())


def test_phrase_du_au_avec_adresse():
    pdf = generate_stage_recup_points_attestation(
        {"nom": "DUPONT", "prenom": "JEAN"}, ["2027-01-12", "2027-01-11"],
        A.ADRESSE_CREIL, {"directeur_nom": "TAFIAL RODDY"}, {}, cas_stage_label=A.libelle_cas("volontaire"))
    t = _texte(pdf)
    assert "s'est déroulé du 11/01/2027 au 12/01/2027 à TOP DRIVE LEARNING, 27 Place Saint-Médard, 60100 Creil" in t
    assert "Cas n°1" in t
