"""Comptage des sessions (2026-12-07) : seuls Payé / CPF validé prennent une
place ; VTC/Taxi « prêt » = réglé + CMA à OUI ; CMA en texte libre rangée."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

from services import session_bilan as b  # noqa: E402


def test_cma_texte_libre():
    assert [b.cma_etat(v) for v in ["OUI", "oui ", "NON", "À PAYER", "A payer", "CMA à régler par le centre", "CENTRE",
                                     "En vérification", "Pièces refusées", "À compléter", None, "xyz"]] == [
        "ok", "ok", "non", "a_payer", "a_payer", "a_payer", "a_payer", "verification", "refusee", "a_completer",
        "a_renseigner", "autre"]


def test_compter_et_places():
    insc = [
        {"category": "VTC_TAXI", "payment_status": "cpf_valide", "cma": "OUI", "price": 1000, "amount_paid": 1000},
        {"category": "VTC_TAXI", "payment_status": "paid", "cma": "NON", "price": 900},
        {"category": "VTC_TAXI", "payment_status": "pending", "cma": "OUI", "price": 900},
        {"category": "VTC_TAXI", "payment_status": "cpf_attente", "price": 1000},
        {"category": "PERMIS", "payment_status": "paid", "price": 230},
    ]
    k = b.compter(insc)
    assert (k["total"], k["confirmes"], k["en_attente"], k["cpf_attente"]) == (5, 3, 2, 1)
    assert (k["besoin_cma"], k["cma_ok"], k["cma_a_regulariser"], k["prets"]) == (4, 2, 2, 2)
    assert k["encaisse"] == 2130 and k["a_encaisser"] == 1900
    p = b.avec_places({"capacite_max": 4, "external_reserved": 2}, k)
    assert (p["places_restantes"], p["surreservation"], p["remplissage"]) == (0, 1, 125)
