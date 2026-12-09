"""Fuseau horaire de Paris pour le suivi d'activité (2026-12-09).

Les horodatages sont stockés en UTC (now_iso). Les journées, elles, sont celles
de Paris : avant, un jour « 2026-12-08 » allait de 01:00 à 00:59 heure de Paris
(02:00 en été), et la page affichait l'heure UTC, une heure de moins que le PDF.
"""
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

PARIS = ZoneInfo("Europe/Paris")


def aujourd_hui() -> date:
    return datetime.now(PARIS).date()


def aujourd_hui_iso() -> str:
    return aujourd_hui().isoformat()


def debut_jour_utc(jour: str) -> str:
    """Minuit heure de Paris du jour AAAA-MM-JJ, en ISO UTC."""
    d = datetime.combine(date.fromisoformat(jour[:10]), time.min, tzinfo=PARIS)
    return d.astimezone(timezone.utc).isoformat()


def fin_jour_utc(jour: str) -> str:
    """23:59:59.999999 heure de Paris du jour AAAA-MM-JJ, en ISO UTC."""
    d = datetime.combine(date.fromisoformat(jour[:10]) + timedelta(days=1), time.min, tzinfo=PARIS)
    return (d - timedelta(microseconds=1)).astimezone(timezone.utc).isoformat()


def plage_jours(date_from: str = None, date_to: str = None) -> dict:
    """Filtre sur un champ ISO UTC couvrant des journées entières de Paris."""
    out = {}
    if date_from:
        out["$gte"] = debut_jour_utc(date_from)
    if date_to:
        out["$lte"] = fin_jour_utc(date_to)
    return out
