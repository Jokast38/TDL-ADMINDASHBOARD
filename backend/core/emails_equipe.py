"""Emails automatiques envoyés à l'équipe, désactivables un par un dans
Paramètres → Email (demande du 2026-11-30 : la partie « dossiers » n'est pas
encore utilisée, ses emails encombrent les boîtes).

Désactiver un type coupe seulement l'email : les notifications dans le
dashboard (cloche, push) continuent. Stocké dans settings.emails_equipe_off
(liste des types coupés) ; absent = tout est envoyé.
"""
from core.database import db

# (groupe, [(clé, libellé, précision)])
EMAILS_EQUIPE = [
    ("Inscriptions et dossiers", [
        ("inscription_site", "Nouvelle inscription depuis le site", "Email immédiat avec le statut de paiement."),
        ("paiement_recu", "Paiement reçu d'une inscription du site", ""),
        ("inscriptions_a_traiter", "Relance : inscriptions du site non traitées", "4 h après l'inscription si personne ne l'a prise en charge."),
        ("recap_dossiers", "Récap du matin — dossiers d'inscription en attente", "La liste des dossiers au statut « nouveau »."),
        ("dossier_document", "Document déposé par un apprenant", ""),
        ("dossier_rdv", "Rendez-vous réservé par un apprenant", ""),
        ("dossier_attestation", "Attestation de stage signée", ""),
        ("dossier_examen", "Résultat d'examen théorique déclaré par un apprenant", "Repris dans le récap du matin."),
        ("placement_attente", "Inscrit à placer sur une session", "Stage non payé le jour J ou payé sur une session complète (récap du matin)."),
    ]),
    ("Prospects et rappels", [
        ("nouveau_lead", "Nouveau prospect Meta", ""),
        ("lead_chatbot", "Nouveau prospect du chatbot", ""),
        ("demande_rappel", "Nouvelle demande de rappel ou message de contact", ""),
        ("rappels_en_attente", "Relance : demandes de rappel en attente", ""),
        ("recap_rappels", "Récap du matin — demandes de rappel non traitées", ""),
        ("reponse_sms", "Réponse SMS d'un prospect", "Réponses aux campagnes SMS et prospects qualifiés par SMS."),
        ("appel_programme", "Rappel d'un appel programmé", "Envoyé dans l'heure qui précède l'appel."),
        ("rdv_sans_retour", "Rendez-vous sans retour", "Le lendemain à 9 h, à la personne assignée et aux responsables."),
        ("recap_prospects", "Récap quotidien des prospects", "Envoyé aux admins en fin de journée."),
    ]),
    ("Sessions et formateurs", [
        ("sous_effectif", "Alerte sous-effectif d'une session", "10 jours avant, moins de 10 inscrits."),
        ("session_complete", "Session marquée complète", ""),
        ("caces_theorie_terminee", "Théorie CACES en ligne terminée par un candidat", "À chaque copie soumise : note et temps passé, aux formateurs de la session et à l'Admin CACES."),
        ("reouverture_emargement", "Demande de réouverture d'un émargement", "Envoyé à l'Admin CACES (sessions CACES) ou aux responsables, pour qu'il accorde ou refuse."),
        ("dossier_formateur_retard", "Dossier formateur en retard", ""),
        ("planning_formateurs", "Formateurs sans dates choisies", "Récap envoyé avec la relance hebdomadaire."),
    ]),
    # Emails reçus par les formateurs (2026-11-30 : l'émargement n'est pas
    # encore utilisé, les relances d'émargement arrivaient quand même).
    ("Emails aux formateurs", [
        ("emargement_attente", "Émargements en attente", "Le lendemain d'un jour de session sans signature. Coupe aussi la notification du formateur."),
        ("emargement_complet", "Émargements complets", "Quand tous les apprenants ont signé. Coupe aussi la notification du formateur."),
        ("rappel_session_formateur", "Confirmation de session à animer", "8 jours avant le début de la session (délai légal), ou dès l'assignation si elle est plus tardive."),
        ("session_assignee_formateur", "Nouvelle session assignée", "À la création d'une session avec ce formateur."),
        ("session_annulee_formateur", "Session annulée", ""),
        ("planning_formateur", "« Choisissez vos dates »", "Relance hebdomadaire du 1er août au 30 novembre aux formateurs sans date."),
    ]),
    ("Récaps et autres", [
        ("recap_evenements", "Récap du matin — évènements récents", "Paiements, documents, rendez-vous… repris le matin."),
        ("rapport_hebdo", "Compte-rendu hebdomadaire", "Envoyé aux admins le samedi et le lundi."),
        ("commande_kami", "Nouvelle commande KAMI STREET", ""),
        ("objectif_dossiers", "Félicitations « N dossiers traités »", "À l'employé et au CEO à chaque palier atteint."),
    ]),
]

CLES = {k for _g, items in EMAILS_EQUIPE for k, _l, _p in items}


async def emails_coupes(base=None) -> set:
    """`base` : la base du module appelant (remplacée dans les tests)."""
    # Réglage illisible : on envoie tout (comportement d'avant ce réglage).
    try:
        s = await (base or db).settings.find_one({"id": "global"}, {"_id": 0, "emails_equipe_off": 1}) or {}
    except Exception:
        return set()
    return set(s.get("emails_equipe_off") or [])


async def email_equipe_actif(cle: str, base=None) -> bool:
    """False si ce type d'email à l'équipe est désactivé dans Paramètres."""
    return cle not in await emails_coupes(base)


def catalogue() -> list:
    return [{"groupe": g, "types": [{"cle": k, "libelle": l, "precision": p} for k, l, p in items]}
            for g, items in EMAILS_EQUIPE]


async def mail_equipe(cle: str, to: str, subject: str, html: str, base=None, envoi=None, **kw) -> dict:
    """send_email, sauf si ce type d'email à l'équipe est désactivé. Les
    modules appelants passent leur propre `db` et `send_email`."""
    if not await email_equipe_actif(cle, base):
        return {"status": "desactive"}
    if envoi is None:
        from services.email import send_email as envoi
    return await envoi(to, subject, html, **kw)
