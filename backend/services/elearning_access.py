"""Accès Brain (TDL Brain, standard) pour les élèves en formation VTC/Taxi
PHYSIQUE (présentiel) une fois leur inscription payée ou leur CPF validé
(30/11/2026) — appelé depuis routers/inscriptions.py::update_inscription au
même point que les automatisations de placement/convocation. Distinct du
flux e-learning en ligne (routers/elearning.py) où le staff choisit
explicitement premium/standard/uber : ici le niveau "standard" est attribué
automatiquement, sans action humaine, et jamais utilisé pour rétrograder un
apprenant qui aurait déjà un niveau (premium/uber/standard) côté TDL Brain -
voir la vérification `if not apprenant.get("elearningTier")` plus bas.
Best-effort : une erreur réseau/config ne doit jamais faire échouer la mise
à jour du statut de paiement elle-même."""
import logging

from services.tdl_brain import TdlBrainError, TdlBrainNotConfigured, create_or_match_apprenant, update_apprenant

logger = logging.getLogger(__name__)

# Seules les formations de cette catégorie (présentiel VTC/Taxi) donnent
# accès au Brain en standard - les autres catégories (CACES, PERMIS,
# AUTO_ECOLE, SSIAP...) ne sont pas concernées par cet outil de révision VTC.
_CATEGORIE_ELIGIBLE = "VTC_TAXI"


def _split_name(student_name: str) -> tuple:
    parts = (student_name or "").strip().split(" ")
    parts = [p for p in parts if p]
    if not parts:
        return None, None
    return parts[0], (" ".join(parts[1:]) or None)


def niveau_inscription(inscription: dict) -> str:
    """Niveau e-learning de l'offre choisie (formule « premium » / « standard »
    de la formation), « standard » par défaut (2026-12-04 : la formule
    premium était ignorée, tout le monde recevait standard)."""
    tier = inscription.get("elearning_tier")
    return tier if tier in ("premium", "standard") else "standard"


async def grant_standard_brain_access(inscription: dict) -> None:
    if inscription.get("category") != _CATEGORIE_ELIGIBLE:
        return
    email = inscription.get("student_email")
    if not email:
        return
    first_name, last_name = _split_name(inscription.get("student_name") or "")
    tier = niveau_inscription(inscription)
    try:
        # Niveau passé DÈS la création (2026-12-04). Avant, le compte était
        # créé sans niveau, donc « en attente d'activation » (accès fermé) :
        # l'élève recevait l'email de bienvenue, puis le niveau était posé
        # sans rouvrir l'accès, et la plateforme lui affichait « Accès
        # suspendu ».
        result = await create_or_match_apprenant(email=email, first_name=first_name, last_name=last_name,
                                                 elearning_tier=tier)
        apprenant = result.get("apprenant") or {}
        # Évite un appel HTTP inutile dans le cas évident (déjà vu un niveau
        # ici) - mais la vraie garantie contre l'écrasement d'un niveau choisi
        # entre-temps par le staff (dashboard E-learning) vient de
        # onlyIfPending=True ci-dessous, qui rend l'écriture atomique côté
        # TDL Brain (.is("elearning_tier", null) dans la même requête SQL) -
        # sans ce flag, lire ici puis écrire plus bas serait vulnérable à une
        # course avec une modification manuelle concurrente.
        # Compte déjà existant sans niveau (inscrit sur le site, en attente
        # d'activation) : niveau ET réouverture de l'accès, comme le bouton
        # « Activer » de la page E-learning. onlyIfPending : ne touche jamais
        # un compte qui a déjà un niveau (ni un accès fermé pour une autre
        # raison, ex. inscription à l'examen CMA).
        if not apprenant.get("elearningTier") and apprenant.get("id"):
            await update_apprenant(apprenant["id"], elearning_tier=tier, only_if_pending=True, active=True)
    except (TdlBrainNotConfigured, TdlBrainError) as e:
        logger.warning(f"Activation accès Brain standard impossible pour {email} ({e}) - à vérifier manuellement")
