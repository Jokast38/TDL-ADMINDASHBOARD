"""Horaires des sessions par type de formation (demande du 2026-11-09).

Les stages de récupération de points ont lieu de 8h00 à 16h00 : jusqu'ici
ils étaient créés au défaut générique 9h-17h, la convocation et le rappel
annonçaient donc 9h et des élèves arrivaient en retard."""

DEFAULT_HOURS = ("09:00", "17:00")
# Depuis le 2026-12-04 : 8h30-16h30 dans les deux centres (Épinay et Creil),
# stagiaires convoqués à 8h15 le premier jour (administratif et émargement).
RECUP_HOURS = ("08:30", "16:30")
RECUP_ACCUEIL = "08:15"
# CACES : 8h00-16h00 (demande du 2026-12-21), et non le défaut générique 9h-17h.
CACES_HOURS = ("08:00", "16:00")


def is_recup(stage_or_category) -> bool:
    """Stage de récupération de points : catégorie de formation PERMIS (ou,
    à défaut de catégorie connue, le titre de la formation)."""
    if isinstance(stage_or_category, str) or stage_or_category is None:
        return stage_or_category == "PERMIS"
    s = stage_or_category
    if s.get("formation_category"):
        return s["formation_category"] == "PERMIS"
    titre = (s.get("formation_titre") or "").lower()
    return "récupération" in titre or "recuperation" in titre or "récup" in titre


def default_hours(category) -> tuple:
    if category == "PERMIS":
        return RECUP_HOURS
    return CACES_HOURS if category == "CACES" else DEFAULT_HOURS


def stage_hours(stage: dict) -> tuple:
    """(début, fin) d'une session : ses horaires enregistrés, sinon le
    défaut de sa formation."""
    debut, fin = RECUP_HOURS if is_recup(stage) else default_hours(stage.get("formation_category"))
    return stage.get("heure_debut") or debut, stage.get("heure_fin") or fin
