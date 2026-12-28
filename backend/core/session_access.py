"""Accès des formateurs à leurs sessions (émargement, demandes de signature,
feuille PDF) — demande du 2026-11-05 :

  - une session est fermée par défaut : le formateur la voit dans son espace,
    grisée, sans pouvoir l'ouvrir ;
  - elle ne s'ouvre que le jour même (un des jours de la session) :
      * par un admin ou un agent, depuis la page Sessions de formation,
      * sinon automatiquement à 8h30 (heure de Paris — 9h30 jusqu'au
        2026-11-09, avancé pour les stages de récupération de points qui
        commencent à 8h) ;
  - elle se ferme automatiquement à 16h45 (heure de Paris), et un agent peut
    la fermer avant.

Réouverture après coup (2026-12-22) : un formateur qui n'a pas pu faire
signer demande la réouverture d'un jour de la session, même passé ou après
16h45 (routers/emargement_reouvertures.py) ; l'Admin CACES (session CACES)
ou l'équipe l'accorde pour quelques heures. Pendant ce temps, la session est
ouverte pour CE jour-là : `jour` vaut le jour rouvert, et le formateur émarge
comme le jour même.

    stage["reouvertures"] = {"2026-12-20": {"jusqu_a": iso, "par": nom, "demande_id": id}}

L'état est calculé à la demande à partir de l'heure et de `stage.acces`
(ouvertures/fermetures manuelles, par jour) : pas de tâche planifiée, donc
rien à rater si le serveur Render était en veille à 8h30 ou à 16h45.

    stage["acces"] = {"2026-11-06": {"ouvert_at": iso, "ouvert_par": nom,
                                     "ferme_at": iso, "ferme_par": nom}}
"""
from datetime import date, datetime, time, timedelta
from typing import Optional
from zoneinfo import ZoneInfo

PARIS = ZoneInfo("Europe/Paris")
OUVERTURE_AUTO = time(8, 30)
FERMETURE_AUTO = time(16, 45)


def paris_now() -> datetime:
    return datetime.now(PARIS)


def stage_days(stage: dict) -> list:
    try:
        d1 = date.fromisoformat(stage["date_debut"][:10])
        d2 = date.fromisoformat(stage["date_fin"][:10])
    except (KeyError, TypeError, ValueError):
        return [str(stage.get("date_debut", ""))[:10]]
    return [(d1 + timedelta(days=i)).isoformat() for i in range((d2 - d1).days + 1)]


def _parse(iso: Optional[str]) -> Optional[datetime]:
    if not iso:
        return None
    try:
        dt = datetime.fromisoformat(iso)
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=PARIS)


def reouverture_active(stage: dict, now: Optional[datetime] = None) -> Optional[dict]:
    """Réouverture accordée et pas encore expirée (la plus récente si
    plusieurs jours ont été rouverts en même temps)."""
    now = (now or paris_now()).astimezone(PARIS)
    days = stage_days(stage)
    best = None
    for jour, r in (stage.get("reouvertures") or {}).items():
        fin = _parse((r or {}).get("jusqu_a"))
        if jour in days and fin and fin > now and (best is None or jour > best["jour"]):
            best = {**r, "jour": jour}
    return best


def _jour_fr(iso: str) -> str:
    return f"{iso[8:10]}/{iso[5:7]}" if len(iso) >= 10 else iso


def _heure(v: Optional[str]) -> Optional[time]:
    try:
        h, m = str(v or "").strip()[:5].split(":")
        return time(int(h), int(m))
    except (ValueError, TypeError):
        return None


def horaires_acces(stage: dict) -> tuple:
    """Ouverture / fermeture automatiques pour CETTE session (2026-12-28) :
    8h30-16h45 par défaut, mais ouverte 30 min avant le début et fermée 45 min
    après la fin quand la session commence plus tôt ou finit plus tard. Les
    journées CACES (8h-16h) étaient bloquées le matin jusqu'à 8h30."""
    ouverture, fermeture = OUVERTURE_AUTO, FERMETURE_AUTO
    debut, fin = _heure(stage.get("heure_debut")), _heure(stage.get("heure_fin"))
    jour = date(2000, 1, 1)
    if debut:
        ouverture = min(ouverture, (datetime.combine(jour, debut) - timedelta(minutes=30)).time())
    if fin and fin < time(23, 0):
        fermeture = max(fermeture, (datetime.combine(jour, fin) + timedelta(minutes=45)).time())
    return ouverture, fermeture


def access_status(stage: dict, now: Optional[datetime] = None) -> dict:
    """État d'accès du formateur à cette session, maintenant."""
    now = (now or paris_now()).astimezone(PARIS)
    today = now.date().isoformat()
    days = stage_days(stage)
    ouverture_auto, fermeture_auto = horaires_acces(stage)
    base = {"jour": today, "ouverture_auto": ouverture_auto.strftime("%H:%M"), "fermeture_auto": fermeture_auto.strftime("%H:%M")}

    if stage.get("statut") == "annule":
        return {**base, "ouvert": False, "raison": "annulee", "message": "Session annulée"}
    reouv = reouverture_active(stage, now)
    if reouv:
        fin = _parse(reouv["jusqu_a"]).astimezone(PARIS)
        par = f" par {reouv['par']}" if reouv.get("par") else ""
        return {**base, "jour": reouv["jour"], "ouvert": True, "raison": "reouverte", "par": reouv.get("par"),
                "jusqu_a": reouv["jusqu_a"],
                "message": f"Émargement du {_jour_fr(reouv['jour'])} rouvert{par} jusqu'à {fin:%H:%M}"}
    if today not in days:
        futur = [d for d in days if d > today]
        if futur:
            return {**base, "ouvert": False, "raison": "pas_le_jour", "prochain_jour": futur[0],
                    "message": f"Accessible le jour de la session, à partir de {base['ouverture_auto']}"}
        return {**base, "ouvert": False, "raison": "terminee", "message": "Session terminée"}
    if now.time() >= fermeture_auto:
        return {**base, "ouvert": False, "raison": "fermee_auto", "message": f"Fermée automatiquement à {base['fermeture_auto']}"}

    entry = (stage.get("acces") or {}).get(today) or {}
    ouvert_at, ferme_at = _parse(entry.get("ouvert_at")), _parse(entry.get("ferme_at"))
    if ferme_at and (not ouvert_at or ferme_at >= ouvert_at):
        return {**base, "ouvert": False, "raison": "fermee_agent", "par": entry.get("ferme_par"),
                "message": "Fermée par l'équipe TDL"}
    if ouvert_at:
        return {**base, "ouvert": True, "raison": "ouverte_agent", "par": entry.get("ouvert_par"),
                "message": f"Ouverte jusqu'à {base['fermeture_auto']}"}
    if now.time() >= ouverture_auto:
        return {**base, "ouvert": True, "raison": "ouverte_auto", "message": f"Ouverte jusqu'à {base['fermeture_auto']}"}
    return {**base, "ouvert": False, "raison": "en_attente",
            "message": f"Ouverture par l'équipe TDL, ou automatiquement à {base['ouverture_auto']}"}
