"""CACES R489 (2026-12-17) : 1 catégorie au choix 790 € / pack 1B + 3 + 5 à 1 190 €."""
import pytest
from fastapi import HTTPException

from routers.inscriptions import categories_selon_formule

R489 = {"category": "CACES", "title": "CACES R489", "formules": [
    {"cle": "pack_3_categories", "libelle": "Pack 3 catégories", "prix": 1190, "nb_categories": 3},
    {"cle": "une_categorie", "libelle": "1 catégorie au choix", "prix": 790, "nb_categories": 1},
    {"cle": "recyclage", "libelle": "Recyclage", "prix": 890},
]}


def test_pack_donne_les_trois_categories():
    assert categories_selon_formule(["3"], R489, "pack_3_categories") == ["1B", "3", "5"]
    assert categories_selon_formule(None, R489, "pack_3_categories") == ["1B", "3", "5"]


def test_ancienne_cle_retombe_sur_le_pack():
    # Ancien site encore en cache : formule « initial » inconnue -> première formule (pack).
    assert categories_selon_formule(["1B", "3", "5"], R489, "initial") == ["1B", "3", "5"]


def test_une_categorie():
    assert categories_selon_formule(["5"], R489, "une_categorie") == ["5"]
    with pytest.raises(HTTPException) as e:
        categories_selon_formule(["1B", "3"], R489, "une_categorie")
    assert e.value.status_code == 400


def test_recyclage_libre_et_autres_formations():
    assert categories_selon_formule(["1B", "3"], R489, "recyclage") == ["1B", "3"]
    assert categories_selon_formule(None, {"category": "VTC", "formules": R489["formules"]}, "pack_3_categories") is None
