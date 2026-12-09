"""Journées et heures de Paris pour le suivi d'activité (2026-12-09)."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from core.paris import debut_jour_utc, fin_jour_utc, plage_jours
from services.compte_rendu_employe import heure_paris


def test_journee_hiver():
    # 8 décembre à Paris = 7 déc. 23:00 UTC -> 8 déc. 22:59:59 UTC
    assert debut_jour_utc("2026-12-08") == "2026-12-07T23:00:00+00:00"
    assert fin_jour_utc("2026-12-08") == "2026-12-08T22:59:59.999999+00:00"


def test_journee_ete():
    assert debut_jour_utc("2026-07-01") == "2026-06-30T22:00:00+00:00"


def test_bornes_en_comparaison_de_texte():
    p = plage_jours("2026-12-08", "2026-12-08")
    a_00h30_paris = "2026-12-07T23:30:00.123456+00:00"
    a_23h30_paris_veille = "2026-12-07T22:30:00+00:00"
    a_00h30_lendemain = "2026-12-08T23:30:00+00:00"
    assert p["$gte"] <= a_00h30_paris <= p["$lte"]
    assert not (p["$gte"] <= a_23h30_paris_veille)
    assert not (a_00h30_lendemain <= p["$lte"])


def test_heure_affichee_pdf():
    assert heure_paris("2026-12-08T08:15:00+00:00").strftime("%H:%M") == "09:15"
