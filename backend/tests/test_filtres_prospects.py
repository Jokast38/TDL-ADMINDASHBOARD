"""Filtres cumulables des pages Prospects / Cosmosia (2026-12-17)."""
from datetime import datetime, timedelta, timezone

from services.lead_migration import filtre_qualification, statut_to_qualification
from services.suivi_prospects import resoudre_par_prospect


def _match(doc, cond):
    """Mini-évaluateur des seules formes utilisées par filtre_qualification."""
    for k, v in cond.items():
        if k == "$or":
            if not any(_match(doc, c) for c in v):
                return False
            continue
        val = doc.get(k)
        if isinstance(v, dict):
            for op, arg in v.items():
                if op == "$exists" and (k in doc) != arg:
                    return False
                if op == "$nin" and val in arg:
                    return False
                if op == "$ne" and val == arg:
                    return False
                if op == "$lte" and not (isinstance(val, str) and val <= arg):
                    return False
                if op == "$gt" and not (isinstance(val, str) and val > arg):
                    return False
        elif val != v:
            return False
    return True


def test_filtre_qualification_suit_la_qualification_affichee():
    loin = (datetime.now(timezone.utc) + timedelta(days=365)).isoformat()
    proche = (datetime.now(timezone.utc) + timedelta(days=7)).isoformat()
    docs = [
        {}, {"statut": None}, {"statut": "a_contacter"}, {"statut": "bizarre"},
        {"statut": "rendez_vous"}, {"statut": "injoignable"}, {"statut": "inscrit"}, {"statut": "paye"},
        {"statut": "en_cours_inscription"},
        {"statut": "non_interesse", "motif_cloture": "plus_interesse"},
        {"statut": "non_interesse", "motif_cloture": "refus"}, {"statut": "non_interesse"},
        {"statut": "a_relancer"}, {"statut": "a_relancer", "relancer_le": proche},
        {"statut": "a_relancer", "relancer_le": loin},
    ]
    for q in ["a_contacter", "non_qualifie", "rdv_pris", "pas_de_reponse", "a_relancer", "a_relancer_1_an",
              "plus_interesse", "en_cours_inscription", "inscrit", "paye"]:
        cond = filtre_qualification(q)
        for d in docs:
            assert _match(d, cond) == (statut_to_qualification(d) == q), (q, d)
    assert filtre_qualification("inconnue") is None


def test_traite_par_compte_l_ancien_id_meta_et_ignore_les_fiches_supprimees():
    derniers = {
        "lead-1": {"user_id": "a", "at": "2026-12-01T10:00:00"},
        "meta-1": {"user_id": "b", "at": "2026-12-02T10:00:00"},   # ancienne fiche Meta de lead-1, plus récente
        "meta-2": {"user_id": "a", "at": "2026-12-01T10:00:00"},   # ancienne fiche Meta de lead-2
        "supprime": {"user_id": "a", "at": "2026-12-03T10:00:00"},
    }
    alias = {"meta-1": "lead-1", "meta-2": "lead-2"}
    out = resoudre_par_prospect(derniers, alias, {"lead-1", "lead-2"})
    assert out == {"lead-1": derniers["meta-1"], "lead-2": derniers["meta-2"]}
