"""Rôle « Admin CACES » (demande du 2026-12-14, pour Anas CUCHE).

Un formateur (role « animateur ») peut recevoir en plus ce rôle, réglé depuis
la page Formateurs (PUT /employees/{uid}/admin-caces). Il garde tout ce qu'a
un formateur (placement sur les sessions, planning, conventions, signature…)
et gagne, pour le CACES uniquement :
  - toutes les sessions CACES, passées comprises, et leurs documents ;
  - ouvrir / fermer une session aux formateurs ;
  - les épreuves en qualité de testeur sur toutes les sessions CACES ;
  - résultats, envoi des résultats et des cartes, attestations de formation.
Rien d'autre : pas de CRM, de paiements ni des autres formations.

C'est un drapeau `admin_caces` sur le compte plutôt qu'une nouvelle valeur de
`role` : beaucoup d'écrans cherchent les formateurs par role == "animateur"
(placement, conventions, planning), et l'Admin CACES doit y rester.
"""
from fastapi import Depends, HTTPException

from core.database import db
from core.security import get_current_user


def est_admin_caces(user: dict) -> bool:
    return bool(user and user.get("admin_caces")) and user.get("active", True) is not False


def require_caces_gestion(*roles):
    """Comme require_role(*roles), en acceptant aussi l'Admin CACES."""
    async def dep(user: dict = Depends(get_current_user)):
        if user.get("role") in roles or est_admin_caces(user):
            return user
        raise HTTPException(status_code=403, detail="Accès refusé")
    return dep


async def caces_formation_ids() -> list:
    return [f["id"] for f in await db.formations.find({"category": "CACES"}, {"_id": 0, "id": 1}).to_list(200)]


async def est_session_caces(stage: dict) -> bool:
    f = await db.formations.find_one({"id": stage.get("formation_id")}, {"_id": 0, "category": 1})
    return bool(f and f.get("category") == "CACES")


async def admin_caces_sur(user: dict, stage: dict) -> bool:
    """L'Admin CACES agit sur cette session (CACES uniquement)."""
    return est_admin_caces(user) and await est_session_caces(stage)
