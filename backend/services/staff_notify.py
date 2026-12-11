import uuid
from datetime import datetime, timedelta, timezone
from typing import Dict, Iterable, Optional
from urllib.parse import quote

from core.config import ROLES_DOSSIERS_MGMT, ROLES_ALL_STAFF, PUBLIC_FRONTEND_URL, effective_assigned_categories
from core.database import db
from core.notification_rules import (
    inscription_needs_reminder, is_business_hours, is_public_inscription, payment_label, reminder_age_due,
)
from core.placement_rules import formateur_is_permis, planning_deadline, planning_year, reminder_window_open
from core.utils import now_iso, format_date_long_fr, format_date_fr
from services.email import send_email
from core.emails_equipe import email_equipe_actif, emails_coupes
from services.email_template import render_branded_email, render_staff_notification
from services.push import send_push_to_users
from services.whatsapp import send_whatsapp
from services.appointment_notify import format_rdv
from core.stage_hours import is_recup, stage_hours
from core import whatsapp_templates as wa

CONTACT_EMAIL = "contact@tdl-formation.fr"
CEO_EMAIL = "r.tafial@curbee.fr"
DOSSIER_MILESTONE_STEP = 50
PLANNING_REMINDER_INTERVAL_DAYS = 7

# Rôles concernés par les demandes de rappel (mêmes que _NOTIFY_ROLES dans
# routers/callback.py — dupliqué ici pour éviter un import circulaire).
# Alertes sur le remplissage des sessions (sous-effectif, session complète) :
# toute l'équipe sauf les formateurs.
ROLES_SESSION_FILL_NOTIF = tuple(r for r in ROLES_ALL_STAFF if r != "animateur")
CALLBACK_NOTIFY_ROLES = ("responsable_admission", "agent_admin", "commercial", "responsable_commercial", "agent_telephonique")


async def check_dossier_milestone(user_id: str) -> None:
    """Félicite l'employé (email + push) et notifie le CEO dès qu'il franchit
    un multiple de DOSSIER_MILESTONE_STEP dossiers traités (inscriptions
    traitées + demandes de rappel traitées cumulées) — à appeler juste après
    chaque action de traitement (voir routers/inscriptions.py::update_inscription
    et routers/callback.py::update_callback_request)."""
    inscr_count = await db.inscriptions.count_documents({"processed_by": user_id})
    callback_count = await db.callback_requests.count_documents({"handled_by": user_id})
    u = await db.users.find_one({"id": user_id}, {"_id": 0, "name": 1, "email": 1, "manual_dossier_adjustment": 1})
    if not u:
        return
    total = inscr_count + callback_count + (u.get("manual_dossier_adjustment") or 0)
    if total <= 0 or total % DOSSIER_MILESTONE_STEP != 0:
        return
    if u.get("email"):
        await mail_equipe("objectif_dossiers", 
            u["email"], f"🏆 Félicitations — {total} dossiers traités !",
            f"<p>Bonjour {u.get('name', '')},</p>"
            f"<p>Vous venez de traiter votre <b>{total}ᵉ dossier</b> ! Merci pour votre sérieux et votre engagement, "
            "ça ne passe pas inaperçu.</p><p>L'équipe TDL Formation</p>",
        )
    await mail_equipe("objectif_dossiers", 
        CEO_EMAIL, f"🏆 {u.get('name', '')} a traité {total} dossiers",
        f"<p>Bonjour,</p><p><b>{u.get('name', '')}</b> ({u.get('email', '')}) vient de franchir la barre des "
        f"<b>{total} dossiers traités</b> (inscriptions + demandes de rappel).</p><p>TDL Formation — Suivi d'activité</p>",
    )
    try:
        await send_push_to_users([user_id], "🏆 Félicitations !", f"Vous avez traité {total} dossiers", "/admin/activite")
    except Exception:
        pass

# Une demande toute fraîche (< 1h) ne doit pas déclencher de rappel dès le
# premier passage de la boucle — l'email de notification immédiate suffit,
# le rappel concerne les demandes qui traînent.
_MIN_AGE_FOR_REMINDER = timedelta(hours=1)

CATEGORY_LABELS = {
    "CACES": "CACES", "PERMIS": "Récupération de points", "AUTO_ECOLE": "Auto-école",
    "SSIAP": "SSIAP", "VTC_TAXI": "VTC / Taxi", "ECSR": "ECSR", "VENTE": "Conseiller de Vente",
}


async def _assigned_staff(category: Optional[str], center: Optional[str], roles: Iterable[str]) -> list:
    staff = await db.users.find(
        {"active": True, "role": {"$in": list(roles)}},
        {"_id": 0, "id": 1, "email": 1, "name": 1, "role": 1, "assigned_categories": 1, "assigned_centers": 1, "assigned_training_assignments": 1},
    ).to_list(100)
    result = []
    for member in staff:
        assignments = member.get("assigned_training_assignments") or []
        if assignments:
            matches = (not category or not center) or any(
                a.get("category") == category and a.get("center") == center for a in assignments
            )
        else:
            categories = effective_assigned_categories(member)
            centers = member.get("assigned_centers") or []
            matches = (not categories or not category or category in categories) and (not centers or not center or center in centers)
        if matches:
            result.append(member)
    return result


def _member_handles_category(member: dict, category: Optional[str]) -> bool:
    if not category:
        return True
    assignments = member.get("assigned_training_assignments") or []
    if assignments:
        return any(a.get("category") == category for a in assignments)
    categories = effective_assigned_categories(member)
    return not categories or category in categories


def _member_handles_dossier(member: dict, dossier: dict) -> bool:
    if dossier.get("assigned_to"):
        return dossier["assigned_to"] == member["id"]
    return _member_handles_category(member, dossier.get("category"))


def _staff_email(body_html: str, action_label: Optional[str] = None, action_path: Optional[str] = None) -> str:
    url = f"{PUBLIC_FRONTEND_URL}{action_path}" if action_path else None
    return render_staff_notification(body_html, action_label, url)


async def mail_equipe(cle, to, subject, html, **kw):
    """Email à l'équipe, sauf si ce type est coupé dans Paramètres → Email
    (core/emails_equipe.py) ; passe par le db/send_email de ce module."""
    from core.emails_equipe import mail_equipe as _mail
    return await _mail(cle, to, subject, html, base=db, envoi=send_email, **kw)


async def queue_recap_event(category: Optional[str], label: str, path: str, roles: Optional[Iterable[str]] = None,
                            type_email: Optional[str] = None) -> None:
    """Information sans urgence, reprise dans le prochain récap du matin
    (voir send_daily_pending_dossiers_digest) au lieu d'un email immédiat.
    `type_email` : type désactivable dans Paramètres (core/emails_equipe.py)."""
    if type_email and not await email_equipe_actif(type_email, db):
        return
    await db.staff_recap_events.insert_one({
        "id": str(uuid.uuid4()), "category": category, "label": label, "path": path,
        "roles": list(roles) if roles else None, "created_at": now_iso(), "sent_at": None, "type_email": type_email,
    })


async def notify_new_contact(
    category: Optional[str], roles: Iterable[str],
    email_subject: str, email_body_html: str,
    push_title: str, push_body: str, push_url: str = "/admin/leads",
    center: Optional[str] = None,
    action_label: Optional[str] = None, action_path: Optional[str] = None,
    email_now: bool = True, type_email: Optional[str] = None,
) -> None:
    """Route un évènement vers le personnel assigné à cette catégorie de
    formation : push dans tous les cas, email immédiat avec bouton seulement
    si `email_now` (voir core/notification_rules.py) — sinon il rejoint le
    récap du matin. Si personne n'est assigné à cette catégorie (ou catégorie
    inconnue), on retombe sur l'email de contact générique — comportement
    historique conservé, aucun lead perdu."""
    staff = await _assigned_staff(category, center, roles)
    # Type d'email coupé dans Paramètres (2026-11-30) : push seulement.
    if type_email and not await email_equipe_actif(type_email, db):
        if staff:
            await send_push_to_users([m["id"] for m in staff], push_title, push_body, push_url)
        return
    if not email_now:
        await queue_recap_event(category, email_subject, push_url, roles, type_email=type_email)
        if staff:
            await send_push_to_users([m["id"] for m in staff], push_title, push_body, push_url)
        return
    html = _staff_email(email_body_html, action_label, action_path or push_url if action_label else None)
    if not staff:
        await send_email(CONTACT_EMAIL, email_subject, html)
        return
    for member in staff:
        if member.get("email"):
            await send_email(member["email"], email_subject, html)
    await send_push_to_users([m["id"] for m in staff], push_title, push_body, push_url)


def _inscription_path(inscription: dict) -> str:
    return f"/admin/inscriptions?q={quote(inscription.get('student_email') or '')}"


async def notify_public_inscription(inscription: dict) -> None:
    """Nouvelle inscription venue du site public : email immédiat avec son
    statut de paiement. Une inscription faite par l'équipe (sur place, centre
    d'appel...) n'appelle pas cette notification : elle rejoint le récap."""
    name = inscription.get("student_name", "")
    title = inscription.get("formation_title", "")
    phone = inscription.get("student_phone")
    financement = inscription.get("financing_mode")
    body = (
        "<p>Nouvelle inscription depuis le site :</p>"
        f"<p><b>{name}</b> ({inscription.get('student_email', '')}{', ' + phone if phone else ''})</p>"
        f"<p>Formation : <b>{title}</b> ({CATEGORY_LABELS.get(inscription.get('category'), inscription.get('category') or '')})</p>"
        f"<p>Paiement : <b>{payment_label(inscription.get('payment_status'))}</b>"
        f"{' — financement : ' + financement if financement else ''}</p>"
    )
    await notify_new_contact(
        category=inscription.get("category"), roles=ROLES_DOSSIERS_MGMT,
        email_subject=f"📝 Nouvelle inscription — {name} — {payment_label(inscription.get('payment_status'))}",
        email_body_html=body,
        push_title="Nouvelle inscription",
        push_body=f"{name} — {title}",
        push_url="/admin/inscriptions",
        center=inscription.get("center") or None,
        action_label="Traiter l'inscription", action_path=_inscription_path(inscription),
        type_email="inscription_site",
    )


async def notify_custom_inscription_recipients(inscription: dict) -> None:
    """Liste explicite choisie par l'admin (Paramètres → Email,
    settings.inscription_notify_user_ids) : email + push à CHAQUE nouvelle
    inscription (y compris celles créées par l'équipe), indépendamment du
    routage par catégorie/centre de notify_public_inscription — demande du
    2026-12-04. Best-effort : une erreur d'envoi à un destinataire n'empêche
    pas les autres."""
    settings = await db.settings.find_one({"id": "global"}, {"_id": 0, "inscription_notify_user_ids": 1}) or {}
    user_ids = settings.get("inscription_notify_user_ids") or []
    if not user_ids:
        return
    recipients = await db.users.find(
        {"id": {"$in": user_ids}, "active": True}, {"_id": 0, "id": 1, "email": 1},
    ).to_list(len(user_ids))
    if not recipients:
        return

    name = inscription.get("student_name", "")
    title = inscription.get("formation_title", "")
    phone = inscription.get("student_phone")
    html = _staff_email(
        "<p>Nouvelle inscription :</p>"
        f"<p><b>{name}</b> ({inscription.get('student_email', '')}{', ' + phone if phone else ''})</p>"
        f"<p>Formation : <b>{title}</b> ({CATEGORY_LABELS.get(inscription.get('category'), inscription.get('category') or '')})</p>",
        action_label="Voir l'inscription", action_path=_inscription_path(inscription),
    )
    subject = f"📝 Nouvelle inscription — {name}"
    for member in recipients:
        if member.get("email"):
            await send_email(member["email"], subject, html)
    await send_push_to_users([m["id"] for m in recipients], "Nouvelle inscription", f"{name} — {title}", "/admin/inscriptions")


async def notify_inscription_paid(inscription: dict) -> None:
    """L'email de nouvelle inscription part avant le paiement (le visiteur est
    ensuite envoyé sur Stripe) : il indique donc "Non payé". On prévient une
    seule fois quand le paiement arrive, si le dossier n'est pas déjà traité."""
    if not is_public_inscription(inscription):
        return
    dossier = await db.dossiers.find_one({"inscription_id": inscription["id"]}, {"_id": 0, "status": 1}) or {}
    if dossier.get("status") != "nouveau":
        return
    first_time = await db.inscriptions.update_one(
        {"id": inscription["id"], "paid_staff_notified_at": {"$exists": False}},
        {"$set": {"paid_staff_notified_at": now_iso()}},
    )
    if not first_time.modified_count:
        return
    name = inscription.get("student_name", "")
    title = inscription.get("formation_title", "")
    await notify_new_contact(
        category=inscription.get("category"), roles=ROLES_DOSSIERS_MGMT,
        email_subject=f"💳 Paiement reçu — {name}",
        email_body_html=f"<p><b>{name}</b> vient de payer son inscription à <b>{title}</b>.</p><p>Paiement : <b>Payé</b></p>",
        push_title="Paiement reçu",
        push_body=f"{name} — {title}",
        push_url="/admin/inscriptions",
        center=inscription.get("center") or None,
        action_label="Traiter l'inscription", action_path=_inscription_path(inscription),
        type_email="paiement_recu",
    )


async def notify_new_lead(lead: dict) -> None:
    """Nouveau prospect arrivé tout seul (formulaire Meta) — les imports en
    masse ne passent pas par ici : ils sont déjà connus de l'équipe."""
    name = lead.get("name", "")
    phone = lead.get("phone")
    email = lead.get("email")
    interest = lead.get("interest")
    body = (
        "<p>Nouveau prospect via Meta :</p>"
        f"<p>Nom : <b>{name}</b>"
        f"{'<br>Téléphone : <b>' + phone + '</b>' if phone else ''}"
        f"{'<br>Email : <b>' + email + '</b>' if email else ''}</p>"
        f"{'<p>Intérêt : <b>' + interest + '</b></p>' if interest else ''}"
    )
    await notify_new_contact(
        category=lead.get("category"), roles=CALLBACK_NOTIFY_ROLES,
        email_subject=f"🎯 Nouveau lead — {name}",
        email_body_html=body,
        push_title="Nouveau lead",
        push_body=f"{name}{' — ' + interest if interest else ''}",
        push_url="/admin/leads",
        action_label="Traiter le lead", action_path=f"/admin/leads?q={quote(email or phone or name)}",
        type_email="nouveau_lead",
    )


async def send_pending_inscription_reminders(now: Optional[datetime] = None) -> int:
    """Rappel unique pour une inscription du site toujours pas traitée après
    4h (voir core/notification_rules.py), regroupé par employé. Une fois ce
    rappel passé, elle reste listée dans le récap quotidien tant qu'elle n'est
    pas traitée."""
    now = now or datetime.now(timezone.utc)
    if not is_business_hours(now):
        return 0
    dossiers = await db.dossiers.find(
        {"status": "nouveau", "public_reminder_sent_at": {"$exists": False}}, {"_id": 0}
    ).to_list(5000)
    due = [d for d in dossiers if (ref := _parse_iso(d.get("created_at"))) and reminder_age_due(ref, now)]
    if not due:
        return 0
    inscriptions = await db.inscriptions.find({"id": {"$in": [d.get("inscription_id") for d in due]}}, {"_id": 0}).to_list(len(due))
    by_id = {i["id"]: i for i in inscriptions}
    pending = [d for d in due if d.get("inscription_id") in by_id and inscription_needs_reminder(by_id[d["inscription_id"]], d)]
    if not pending:
        return 0

    def _email(items: list) -> tuple:
        rows = "".join(
            "<tr>"
            f"<td style='padding:6px 10px;border-bottom:1px solid #eee;'>{d.get('student_name', '')}</td>"
            f"<td style='padding:6px 10px;border-bottom:1px solid #eee;'>{by_id[d['inscription_id']].get('student_phone') or ''}</td>"
            f"<td style='padding:6px 10px;border-bottom:1px solid #eee;'>{d.get('formation_title', '')}</td>"
            f"<td style='padding:6px 10px;border-bottom:1px solid #eee;'>{payment_label(by_id[d['inscription_id']].get('payment_status'))}</td></tr>"
            for d in items
        )
        table = (
            "<p>Ces inscriptions venues du site n'ont pas encore été prises en charge :</p>"
            "<table style='border-collapse:collapse;width:100%;'>"
            "<tr><th style='text-align:left;padding:6px 10px;'>Nom</th><th style='text-align:left;padding:6px 10px;'>Téléphone</th>"
            "<th style='text-align:left;padding:6px 10px;'>Formation</th><th style='text-align:left;padding:6px 10px;'>Paiement</th></tr>"
            f"{rows}</table>"
            "<p style='margin-top:16px;'>L'étudiant attend d'être recontacté sous 24h.</p>"
        )
        return f"⏰ {len(items)} inscription(s) du site à traiter", _staff_email(table, "Traiter les inscriptions", "/admin/inscriptions")

    staff = await db.users.find(
        {"active": True, "role": {"$in": list(ROLES_DOSSIERS_MGMT)}},
        {"_id": 0, "id": 1, "email": 1, "name": 1, "role": 1, "assigned_categories": 1, "assigned_centers": 1, "assigned_training_assignments": 1},
    ).to_list(200)
    notified = 0
    covered = set()
    for member in staff:
        mine = [d for d in pending if _member_handles_dossier(member, d)]
        if not mine or not member.get("email"):
            continue
        subject, html = _email(mine)
        await mail_equipe("inscriptions_a_traiter", member["email"], subject, html)
        await send_push_to_users([member["id"]], "Inscriptions à traiter", f"{len(mine)} inscription(s) du site en attente", "/admin/inscriptions")
        covered.update(d["id"] for d in mine)
        notified += 1

    orphans = [d for d in pending if d["id"] not in covered]
    if orphans:
        subject, html = _email(orphans)
        await mail_equipe("inscriptions_a_traiter", CONTACT_EMAIL, subject, html)
    for d in pending:
        await db.dossiers.update_one({"id": d["id"]}, {"$set": {"public_reminder_sent_at": now_iso()}})
    return notified


def _parse_iso(value: str):
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


async def send_pending_callback_reminders() -> int:
    """Relance par email/push le personnel assigné pour chaque demande de
    rappel encore non traitée (`handled=False`) depuis plus d'1h — appelée
    toutes les 4h par la boucle de fond (voir server.py) et manuellement via
    POST /reminders/callbacks/run. Regroupe toutes les demandes en attente
    d'un même employé dans un seul email (pas un email par demande)."""
    now = datetime.now(timezone.utc)
    pending = await db.callback_requests.find({"handled": {"$ne": True}}, {"_id": 0}).to_list(2000)
    pending = [p for p in pending if (ref := _parse_iso(p.get("created_at"))) and (now - ref) >= _MIN_AGE_FOR_REMINDER]
    # Rappel planifié pour plus tard (page Rappels, 2026-11-24) : pas de
    # relance avant son heure — la personne assignée est prévenue à l'heure.
    pending = [p for p in pending if not ((due := _parse_iso(p.get("scheduled_at"))) and (due if due.tzinfo else due.replace(tzinfo=timezone.utc)) > now)]
    if not pending:
        return 0

    staff = await db.users.find(
        {"active": True, "role": {"$in": list(CALLBACK_NOTIFY_ROLES)}},
        {"_id": 0, "id": 1, "email": 1, "name": 1, "role": 1, "assigned_categories": 1, "assigned_centers": 1, "assigned_training_assignments": 1},
    ).to_list(200)

    notified = 0
    for member in staff:
        assigned = effective_assigned_categories(member)
        assigned_centers = member.get("assigned_centers") or []
        assignments = member.get("assigned_training_assignments") or []
        # Sans catégorie assignée, cette personne voit déjà toutes les demandes
        # dans son dashboard (voir GET /callback-requests) — elle reçoit donc
        # un rappel sur tout ce qui est en attente, pas seulement "le sien".
        mine = []
        for pending_item in pending:
            if assignments:
                matches = (
                    not pending_item.get("interest") or not pending_item.get("center")
                    or any(a.get("category") == pending_item.get("interest") and a.get("center") == pending_item.get("center") for a in assignments)
                )
            else:
                matches = (
                    (not assigned or not pending_item.get("interest") or pending_item["interest"] in assigned)
                    and (not assigned_centers or not pending_item.get("center") or pending_item["center"] in assigned_centers)
                )
            if matches:
                mine.append(pending_item)
        if not mine or not member.get("email"):
            continue

        rows = "".join(
            f"<tr><td style='padding:6px 10px;border-bottom:1px solid #eee;'>{p['prenom']} {p['nom']}</td>"
            f"<td style='padding:6px 10px;border-bottom:1px solid #eee;'>{p.get('telephone','')}</td>"
            f"<td style='padding:6px 10px;border-bottom:1px solid #eee;'>{CATEGORY_LABELS.get(p.get('interest'), 'Non précisé')}</td>"
            f"<td style='padding:6px 10px;border-bottom:1px solid #eee;'>{p.get('center') or 'Non précisé'}</td></tr>"
            for p in mine
        )
        subject = f"⏰ {len(mine)} demande(s) de rappel toujours en attente"
        body = (
            f"<p>Bonjour {member.get('name','')},</p>"
            f"<p>Les demandes de rappel suivantes n'ont toujours pas été traitées :</p>"
            f"<table style='border-collapse:collapse;width:100%;'>"
            f"<tr><th style='text-align:left;padding:6px 10px;'>Nom</th><th style='text-align:left;padding:6px 10px;'>Téléphone</th><th style='text-align:left;padding:6px 10px;'>Intérêt</th><th style='text-align:left;padding:6px 10px;'>Centre</th></tr>"
            f"{rows}</table>"
        )
        await mail_equipe("rappels_en_attente", member["email"], subject, _staff_email(body, "Traiter les demandes", "/admin/rappels"))
        await send_push_to_users(
            [member["id"]], "Demandes de rappel en attente",
            f"{len(mine)} demande(s) non traitée(s)", "/admin/rappels",
        )
        notified += 1
    return notified


async def send_daily_pending_dossiers_digest(min_gap: Optional[timedelta] = None) -> int:
    """Envoie chaque matin (10h — voir _daily_dossiers_digest_loop dans
    server.py) à chaque employé assigné un récapitulatif des dossiers
    d'inscription encore au statut "nouveau" (= pas encore pris en charge)
    ET des demandes de rappel non traitées (`handled != True`) — uniquement
    ce qui reste à faire, jamais ce qui est déjà en cours de traitement.
    Les nouveaux dossiers arrivés depuis le dernier envoi sont mis en avant
    séparément. Dès qu'un employé fait avancer un dossier (bouton
    "Traitement en cours" dans Inscriptions.jsx, qui passe le statut à
    "en_verification", ou tout autre statut suivant) ou marque une demande
    de rappel traitée, il sort automatiquement de ce récap — pas besoin d'un
    champ dédié pour le "mute".

    `min_gap` évite les envois en rafale si le process redémarre plusieurs
    fois de suite (déploiements, rechargement en dev) : si le dernier envoi
    date de moins de `min_gap`, on ne renvoie rien. Utilisé par l'envoi
    immédiat au démarrage et par la boucle planifiée ; le déclenchement
    manuel (POST /reminders/dossiers-digest/run) ne le passe pas, donc force
    toujours l'envoi pour permettre de tester à la demande."""
    settings = await db.settings.find_one({"id": "global"}, {"_id": 0, "dossiers_digest_last_sent_at": 1}) or {}
    last_sent = _parse_iso(settings.get("dossiers_digest_last_sent_at"))

    if min_gap and last_sent and (datetime.now(timezone.utc) - last_sent) < min_gap:
        return 0

    # Les dossiers issus d'un import en masse (Excel VTC/Taxi...) sont déjà
    # connus de l'équipe au moment de l'import — pas une nouvelle demande à
    # traiter — donc exclus du récap pour ne pas noyer les vraies nouvelles
    # inscriptions (voir routers/vtc_import.py).
    pending = await db.dossiers.find(
        {"status": "nouveau", "source": {"$not": {"$regex": "^excel_import"}}}, {"_id": 0}
    ).to_list(2000)
    # Le récap doit aussi couvrir les demandes de rappel encore non traitées
    # (`handled != True`) — auparavant ce mail ne parlait que des dossiers,
    # laissant les demandes de rappel hors du récap matinal.
    pending_callbacks = await db.callback_requests.find({"handled": {"$ne": True}}, {"_id": 0}).to_list(2000)
    # Tout ce qui ne justifie pas un email immédiat (voir queue_recap_event).
    recap_events = await db.staff_recap_events.find({"sent_at": None}, {"_id": 0}).to_list(2000)
    # Parties coupées dans Paramètres → Email (2026-11-30).
    coupes = await emails_coupes(db)
    if "recap_dossiers" in coupes:
        pending = []
    if "recap_rappels" in coupes:
        pending_callbacks = []
    events_coupes = [e for e in recap_events if "recap_evenements" in coupes or (e.get("type_email") in coupes)]
    if events_coupes:
        await db.staff_recap_events.update_many(
            {"id": {"$in": [e["id"] for e in events_coupes]}}, {"$set": {"sent_at": now_iso(), "non_envoye": True}})
        recap_events = [e for e in recap_events if e not in events_coupes]
    if not pending and not pending_callbacks and not recap_events:
        await db.settings.update_one({"id": "global"}, {"$set": {"dossiers_digest_last_sent_at": now_iso()}}, upsert=True)
        return 0

    staff = await db.users.find(
        {"active": True, "role": {"$in": list(ROLES_DOSSIERS_MGMT)}},
        {"_id": 0, "id": 1, "email": 1, "name": 1, "role": 1, "assigned_categories": 1, "assigned_centers": 1, "assigned_training_assignments": 1},
    ).to_list(200)

    notified = 0
    for member in staff:
        assignments = member.get("assigned_training_assignments") or []
        categories = effective_assigned_categories(member)
        centers = member.get("assigned_centers") or []

        # Un dossier déjà pris en charge par quelqu'un d'autre ne pollue pas la
        # boîte mail du reste de l'équipe.
        mine = [d for d in pending if _member_handles_dossier(member, d)]
        mine_events = [
            e for e in recap_events
            if (not e.get("roles") or member.get("role") in e["roles"]) and _member_handles_category(member, e.get("category"))
        ]

        mine_callbacks = []
        for p in pending_callbacks:
            if assignments:
                matches = (
                    not p.get("interest") or not p.get("center")
                    or any(a.get("category") == p.get("interest") and a.get("center") == p.get("center") for a in assignments)
                )
            else:
                matches = (
                    (not categories or not p.get("interest") or p["interest"] in categories)
                    and (not centers or not p.get("center") or p["center"] in centers)
                )
            if matches:
                mine_callbacks.append(p)

        if (not mine and not mine_callbacks and not mine_events) or not member.get("email"):
            continue

        new_ids = {
            d["id"] for d in mine
            if last_sent is None or ((ref := _parse_iso(d.get("created_at"))) and ref > last_sent)
        }
        new_ones = [d for d in mine if d["id"] in new_ids]
        older_ones = [d for d in mine if d["id"] not in new_ids]

        def _rows(items, highlight=False):
            style = "background:#fff8e1;" if highlight else ""
            return "".join(
                f"<tr style='{style}'>"
                f"<td style='padding:6px 10px;border-bottom:1px solid #eee;'>{d.get('student_name','')}</td>"
                f"<td style='padding:6px 10px;border-bottom:1px solid #eee;'>{d.get('formation_title','')}</td>"
                f"<td style='padding:6px 10px;border-bottom:1px solid #eee;'>{CATEGORY_LABELS.get(d.get('category'), d.get('category') or '')}</td>"
                f"<td style='padding:6px 10px;border-bottom:1px solid #eee;'>{d.get('status','')}</td>"
                f"<td style='padding:6px 10px;border-bottom:1px solid #eee;'>{format_date_fr(d.get('created_at'))}</td></tr>"
                for d in items
            )

        header = (
            "<tr><th style='text-align:left;padding:6px 10px;'>Étudiant</th>"
            "<th style='text-align:left;padding:6px 10px;'>Formation</th>"
            "<th style='text-align:left;padding:6px 10px;'>Catégorie</th>"
            "<th style='text-align:left;padding:6px 10px;'>Statut</th>"
            "<th style='text-align:left;padding:6px 10px;'>Reçu le</th></tr>"
        )
        sections = ""
        if new_ones:
            sections += (
                f"<p style='margin:16px 0 6px;'><b>🆕 {len(new_ones)} nouvelle(s) inscription(s) depuis le dernier récap :</b></p>"
                f"<table style='border-collapse:collapse;width:100%;'>{header}{_rows(new_ones, highlight=True)}</table>"
            )
        if older_ones:
            sections += (
                f"<p style='margin:16px 0 6px;'><b>{len(older_ones)} dossier(s) toujours en attente :</b></p>"
                f"<table style='border-collapse:collapse;width:100%;'>{header}{_rows(older_ones)}</table>"
            )
        if mine_callbacks:
            cb_rows = "".join(
                f"<tr><td style='padding:6px 10px;border-bottom:1px solid #eee;'>{p['prenom']} {p['nom']}</td>"
                f"<td style='padding:6px 10px;border-bottom:1px solid #eee;'>{p.get('telephone','')}</td>"
                f"<td style='padding:6px 10px;border-bottom:1px solid #eee;'>{CATEGORY_LABELS.get(p.get('interest'), 'Non précisé')}</td></tr>"
                for p in mine_callbacks
            )
            sections += (
                f"<p style='margin:16px 0 6px;'><b>📞 {len(mine_callbacks)} demande(s) de rappel non traitée(s) :</b></p>"
                f"<table style='border-collapse:collapse;width:100%;'>"
                f"<tr><th style='text-align:left;padding:6px 10px;'>Nom</th><th style='text-align:left;padding:6px 10px;'>Téléphone</th><th style='text-align:left;padding:6px 10px;'>Intérêt</th></tr>"
                f"{cb_rows}</table>"
            )
        if mine_events:
            event_rows = "".join(
                f"<li style='margin-bottom:4px;'><a href='{PUBLIC_FRONTEND_URL}{e['path']}' style='color:#0a0a0a;'>{e['label']}</a> "
                f"<span style='color:#999999;'>({format_date_fr(e.get('created_at'))})</span></li>"
                for e in mine_events
            )
            sections += (
                f"<p style='margin:16px 0 6px;'><b>🗂️ {len(mine_events)} évènement(s) depuis le dernier récap :</b></p>"
                f"<ul style='padding-left:18px;margin:0;'>{event_rows}</ul>"
            )

        total = len(mine) + len(mine_callbacks) + len(mine_events)
        subject = f"📋 {total} élément(s) à voir" + (f" — {len(new_ones)} nouveau(x)" if new_ones else "")
        body = (
            f"<p>Bonjour {member.get('name','')},</p>"
            f"<p>Voici le récapitulatif du matin : dossiers et demandes de rappel pas encore traités, et évènements récents.</p>"
            f"{sections}"
        )
        await send_email(member["email"], subject, _staff_email(body, "Ouvrir les inscriptions", "/admin/inscriptions"))
        await send_push_to_users(
            [member["id"]], "Éléments en attente",
            f"{total} élément(s) non traité(s)" + (f", {len(new_ones)} nouveau(x)" if new_ones else ""),
            "/admin/inscriptions",
        )
        notified += 1

    if recap_events:
        await db.staff_recap_events.update_many(
            {"id": {"$in": [e["id"] for e in recap_events]}}, {"$set": {"sent_at": now_iso()}}
        )
    await db.settings.update_one({"id": "global"}, {"$set": {"dossiers_digest_last_sent_at": now_iso()}}, upsert=True)
    return notified


async def notify_staff_exam_theorique_result(dossier: dict, result: str) -> None:
    """Notifie le personnel assigné qu'un apprenant a déclaré son résultat à
    l'examen théorique (section 1.2 du cahier des charges — bouton "Réussi /
    Échoué" côté apprenant) : push immédiat, email via le récap du matin.
    Priorité au responsable du dossier (`assigned_to`) s'il y en a un, sinon
    routage par catégorie comme pour les autres notifications staff."""
    decision_label = "réussi ✅" if result == "reussi" else "échoué ❌"
    await queue_recap_event(
        dossier.get("category"),
        f"📝 Résultat examen théorique — {dossier.get('student_name', '')} : {decision_label}",
        "/admin/dossiers", ROLES_DOSSIERS_MGMT, type_email="dossier_examen",
    )
    recipients = []
    if dossier.get("assigned_to"):
        assignee = await db.users.find_one({"id": dossier["assigned_to"], "active": True}, {"_id": 0, "id": 1, "email": 1})
        if assignee:
            recipients.append(assignee)
    if not recipients:
        recipients = await _assigned_staff(dossier.get("category"), None, ROLES_DOSSIERS_MGMT)
    if not recipients:
        return
    await send_push_to_users(
        [m["id"] for m in recipients], "Résultat examen théorique",
        f"{dossier.get('student_name', '')} — {decision_label}", "/admin/dossiers",
    )


async def _dossier_phone(dossier: dict) -> Optional[str]:
    """Le dossier ne porte pas le téléphone : celui de l'inscription, sinon
    celui du compte apprenant."""
    if dossier.get("student_phone"):
        return dossier["student_phone"]
    if dossier.get("inscription_id"):
        insc = await db.inscriptions.find_one({"id": dossier["inscription_id"]}, {"_id": 0, "student_phone": 1}) or {}
        if insc.get("student_phone"):
            return insc["student_phone"]
    if dossier.get("student_id"):
        student = await db.users.find_one({"id": dossier["student_id"]}, {"_id": 0, "phone": 1}) or {}
        return student.get("phone")
    return None


async def send_document_reminders(min_gap_hours: int = 72) -> int:
    """Relance les apprenants dont le dossier a des documents manquants, au
    plus une fois tous les `min_gap_hours` par dossier (72h par défaut) —
    invite explicitement à venir en agence avec les documents manquants pour
    compléter le dossier sur place (section 1.3). Le personnel assigné à la
    catégorie du dossier reçoit la même relance en copie, pour pouvoir
    lui-même recontacter l'apprenant si besoin. Appelée par la boucle de fond
    (voir server.py) et via POST /reminders/documents/run pour un test/cron
    externe."""
    # Interrupteur Paramètres → Email (demande du 2026-11-10) : les dossiers
    # sont encore complétés sur place au paiement, les relances semaient la
    # confusion chez les apprenants. Désactivées tant que non réactivées.
    settings = await db.settings.find_one({"id": "global"}, {"_id": 0, "doc_reminders_enabled": 1}) or {}
    if not settings.get("doc_reminders_enabled"):
        return 0

    now = datetime.now(timezone.utc)
    dossiers = await db.dossiers.find({"status": {"$ne": "termine"}}, {"_id": 0}).to_list(5000)
    notified = 0
    staff_cache: dict = {}

    for d in dossiers:
        requis = d.get("documents_requis") or []
        if not requis or not d.get("student_email"):
            continue
        docs = await db.documents.find(
            {"id": {"$in": d.get("documents", [])}, "is_deleted": False}, {"_id": 0}
        ).to_list(200)
        fournis = {doc["doc_type"] for doc in docs if doc.get("verification_status") != "rejected"}
        manquants = [r for r in requis if r not in fournis]
        if not manquants:
            continue

        last_reminded = _parse_iso(d.get("doc_reminder_last_sent_at"))
        if last_reminded and (now - last_reminded) < timedelta(hours=min_gap_hours):
            continue

        manquants_label = ", ".join(manquants)
        await send_email(
            d["student_email"],
            f"Documents manquants — {d.get('formation_title', '')}",
            (
                f"<p>Bonjour {d.get('student_name', '')},</p>"
                f"<p>Il manque encore les documents suivants pour compléter votre dossier "
                f"<b>{d.get('formation_title', '')}</b> :</p>"
                f"<p><b>{manquants_label}</b></p>"
                f"<p>Vous pouvez les téléverser depuis votre espace apprenant, ou venir "
                f"directement en agence avec ces documents pour compléter votre dossier sur place.</p>"
                f"<p>TDL Formation</p>"
            ),
        )
        phone = await _dossier_phone(d)
        if phone:
            await send_whatsapp(
                phone, wa.DOCUMENTS_MANQUANTS, [d.get("student_name"), d.get("formation_title"), manquants_label],
                extra={"dossier_id": d["id"]},
            )
        await db.dossiers.update_one({"id": d["id"]}, {"$set": {"doc_reminder_last_sent_at": now_iso()}})
        notified += 1

        # Notification à l'équipe : uniquement en push, pas par email — une
        # relance automatique peut concerner beaucoup de candidats par jour,
        # et un email par relance par membre d'équipe noie vite la boîte mail
        # pour une simple information (voir demande du 2026-10-15).
        category = d.get("category")
        if category not in staff_cache:
            staff_cache[category] = await _assigned_staff(category, None, ROLES_DOSSIERS_MGMT)
        staff = staff_cache[category]
        if staff:
            await send_push_to_users(
                [m["id"] for m in staff], "Relance documents envoyée",
                f"{d.get('student_name', '')} ({manquants_label})", "/admin/dossiers",
            )

    return notified


async def send_weekly_admin_report() -> int:
    """Compte-rendu hebdomadaire envoyé uniquement aux comptes admin, les
    samedis (fin de semaine) et lundis (début de semaine) — voir
    _weekly_admin_report_loop dans server.py. Résume ce qui a été fait la
    semaine écoulée (dossiers traités, inscriptions reçues, demandes de
    rappel traitées) et ce qu'il reste à faire (dossiers "nouveau" et
    demandes de rappel non traitées, tous âges confondus — pas seulement
    ceux de la semaine)."""
    now = datetime.now(timezone.utc)
    week_ago = now - timedelta(days=7)
    week_ago_iso = week_ago.isoformat()

    dossiers_traites = await db.dossiers.count_documents({
        "status": {"$ne": "nouveau"}, "updated_at": {"$gte": week_ago_iso},
    })
    inscriptions_recues = await db.inscriptions.count_documents({"created_at": {"$gte": week_ago_iso}})
    callbacks_traites = await db.callback_requests.count_documents({
        "handled": True, "updated_at": {"$gte": week_ago_iso},
    })

    dossiers_restants = await db.dossiers.count_documents({"status": "nouveau"})
    callbacks_restants = await db.callback_requests.count_documents({"handled": {"$ne": True}})

    admins = await db.users.find(
        {"active": True, "role": "admin"}, {"_id": 0, "id": 1, "email": 1, "name": 1}
    ).to_list(50)
    if not admins:
        return 0

    period_label = f"{week_ago.strftime('%d-%m')} — {now.strftime('%d-%m-%Y')}"
    subject = f"📊 Compte-rendu hebdomadaire ({period_label})"
    body = (
        f"<p>Bonjour,</p>"
        f"<p>Voici le compte-rendu de la semaine écoulée ({period_label}).</p>"
        f"<p style='margin:16px 0 6px;'><b>✅ Fait cette semaine :</b></p>"
        f"<ul>"
        f"<li>{dossiers_traites} dossier(s) fait(s) avancer (sorti(s) du statut « nouveau »)</li>"
        f"<li>{inscriptions_recues} nouvelle(s) inscription(s) reçue(s)</li>"
        f"<li>{callbacks_traites} demande(s) de rappel traitée(s)</li>"
        f"</ul>"
        f"<p style='margin:16px 0 6px;'><b>⏳ Reste à faire :</b></p>"
        f"<ul>"
        f"<li>{dossiers_restants} dossier(s) pas encore pris en charge</li>"
        f"<li>{callbacks_restants} demande(s) de rappel en attente</li>"
        f"</ul>"
        f"<p style='margin-top:16px;'>Rendez-vous sur le dashboard pour le détail.</p>"
    )
    notified = 0
    for admin in admins:
        if not admin.get("email"):
            continue
        await mail_equipe("rapport_hebdo", admin["email"], subject, body)
        notified += 1
    if admins:
        await send_push_to_users(
            [a["id"] for a in admins], "Compte-rendu hebdomadaire",
            f"{dossiers_restants} dossier(s) et {callbacks_restants} demande(s) restant à traiter",
            "/admin",
        )
    return notified


async def send_daily_leads_digest() -> int:
    """Récap quotidien (fin de journée) envoyé aux comptes admin : combien de
    prospects restent à traiter, par catégorie de formation puis par
    campagne/compte — pour les deux sources de prospects (Cosmosia/formulaire
    public via db.leads, et Meta Lead Ads via db.meta_lead_imports), qui ont
    des champs de qualification différents donc sont traitées séparément.
    Plus lisible que les tableaux détaillés du dashboard : juste "reste X sur
    Y" par regroupement, pour une lecture en 30 secondes."""
    admins = await db.users.find(
        {"active": True, "role": "admin"}, {"_id": 0, "id": 1, "email": 1, "name": 1}
    ).to_list(50)
    if not admins:
        return 0

    # --- Prospects Cosmosia/formulaire (db.leads) : par catégorie > campagne ---
    leads_pipeline = [
        {"$group": {
            "_id": {"category": "$category", "campaign": "$campaign"},
            "total": {"$sum": 1},
            "restants": {"$sum": {"$cond": [{"$eq": ["$contacted", True]}, 0, 1]}},
        }},
    ]
    leads_rows = await db.leads.aggregate(leads_pipeline).to_list(500)
    leads_by_category: Dict[str, list] = {}
    for r in leads_rows:
        cat = r["_id"].get("category") or "Non catégorisé"
        leads_by_category.setdefault(cat, []).append({
            "campaign": r["_id"].get("campaign") or "Sans campagne",
            "total": r["total"], "restants": r["restants"],
        })

    # --- Prospects Meta (db.meta_lead_imports) : par compte > campagne ---
    meta_pipeline = [
        {"$group": {
            "_id": {"account": "$meta_account", "campaign": "$campaign_name"},
            "total": {"$sum": 1},
            "restants": {"$sum": {"$cond": [{"$eq": ["$qualification", "a_contacter"]}, 1, 0]}},
        }},
    ]
    meta_rows = await db.meta_lead_imports.aggregate(meta_pipeline).to_list(500)
    meta_by_account: Dict[str, list] = {}
    for r in meta_rows:
        acc = r["_id"].get("account") or "Compte non précisé"
        meta_by_account.setdefault(acc, []).append({
            "campaign": r["_id"].get("campaign") or "Sans campagne",
            "total": r["total"], "restants": r["restants"],
        })

    if not leads_by_category and not meta_by_account:
        return 0

    def _section_rows(groups: Dict[str, list]) -> str:
        html = ""
        for group_name, rows in sorted(groups.items()):
            group_total = sum(r["total"] for r in rows)
            group_restants = sum(r["restants"] for r in rows)
            html += (
                f"<p style='margin:14px 0 4px;'><b>{CATEGORY_LABELS.get(group_name, group_name)}</b> "
                f"— {group_restants} restant(s) sur {group_total}</p>"
                f"<table style='border-collapse:collapse;width:100%;margin-bottom:4px;'>"
                f"<tr style='background:#f5f5f5;text-align:left;'>"
                f"<th style='padding:4px 10px;font-size:12px;'>Campagne</th>"
                f"<th style='padding:4px 10px;font-size:12px;'>Restant / Total</th></tr>"
            )
            for r in sorted(rows, key=lambda x: -x["restants"]):
                html += (
                    f"<tr><td style='padding:4px 10px;border-bottom:1px solid #eee;font-size:13px;'>{r['campaign']}</td>"
                    f"<td style='padding:4px 10px;border-bottom:1px solid #eee;font-size:13px;'>{r['restants']} / {r['total']}</td></tr>"
                )
            html += "</table>"
        return html

    total_leads_restants = sum(r["restants"] for rows in leads_by_category.values() for r in rows)
    total_leads = sum(r["total"] for rows in leads_by_category.values() for r in rows)
    total_meta_restants = sum(r["restants"] for rows in meta_by_account.values() for r in rows)
    total_meta = sum(r["total"] for rows in meta_by_account.values() for r in rows)

    today_label = datetime.now(timezone.utc).strftime("%d-%m-%Y")
    subject = f"📋 Récap quotidien des prospects ({today_label}) — {total_leads_restants + total_meta_restants} restant(s)"
    body = (
        f"<p>Bonjour,</p>"
        f"<p>Voici l'état des prospects en fin de journée.</p>"
    )
    if leads_by_category:
        body += (
            f"<p style='margin:16px 0 4px;'><b>📇 Prospects (formulaire / Cosmosia) — {total_leads_restants} restant(s) sur {total_leads}</b></p>"
            + _section_rows(leads_by_category)
        )
    if meta_by_account:
        body += (
            f"<p style='margin:16px 0 4px;'><b>📘 Prospects Meta — {total_meta_restants} restant(s) sur {total_meta}</b></p>"
            + _section_rows(meta_by_account)
        )
    body += "<p style='margin-top:16px;'>Rendez-vous sur le dashboard (pages Prospects / Marketing) pour le détail.</p>"

    notified = 0
    for admin in admins:
        if not admin.get("email"):
            continue
        await mail_equipe("recap_prospects", admin["email"], subject, body)
        notified += 1
    return notified


SESSION_REMINDER_DAYS_BEFORE = 3


async def send_session_reminders() -> int:
    """Rappel automatique — apprenants inscrits ET formateurs assignés — pour
    chaque session de stage qui commence dans SESSION_REMINDER_DAYS_BEFORE
    jours (voir _session_reminders_loop dans server.py). Un seul envoi par
    session (`reminder_sent_at` posé sur le stage), pas de relance en boucle."""
    target_date = (datetime.now(timezone.utc) + timedelta(days=SESSION_REMINDER_DAYS_BEFORE)).date().isoformat()
    stages = await db.stages.find(
        {"date_debut": target_date, "reminder_sent_at": {"$exists": False}, "statut": {"$ne": "annule"}},
        {"_id": 0},
    ).to_list(200)
    if not stages:
        return 0

    notified = 0
    for stage in stages:
        inscriptions = await db.inscriptions.find(
            {"stage_id": stage["id"], "status": "active"},
            {"_id": 0, "student_email": 1, "student_name": 1, "student_id": 1, "category": 1, "payment_status": 1,
             "source": 1, "created_by": 1, "status": 1},
        ).to_list(200)
        # Pas payé (site ou équipe) : ni rappel, ni compté (2026-11-30).
        from services.reservations_non_payees import paiement_recu
        inscriptions = [i for i in inscriptions if paiement_recu(i)]
        animateur_ids = list(stage.get("animateur_ids") or [])
        if stage.get("animateur_id") and stage["animateur_id"] not in animateur_ids:
            animateur_ids.append(stage["animateur_id"])
        animateurs = await db.users.find({"id": {"$in": animateur_ids}}, {"_id": 0, "id": 1, "email": 1, "name": 1}).to_list(20)

        lieu = f"{stage.get('lieu_adresse', '')}, {stage.get('lieu_ville', '')}".strip(", ")
        date_debut_fr = format_date_long_fr(stage['date_debut'])
        date_fin_fr = format_date_long_fr(stage.get('date_fin', ''))
        h_debut, h_fin = stage_hours(stage)
        horaires = f"de {h_debut.replace(':', 'h')} à {h_fin.replace(':', 'h')}"
        if is_recup(stage):
            horaires += " — début à l'heure précise, merci d'arriver 15 minutes avant. Les retards ne sont pas tolérés"
        for insc in inscriptions:
            if not insc.get("student_email"):
                continue
            await send_email(
                insc["student_email"],
                f"📅 Rappel — votre session commence le {date_debut_fr}",
                (
                    f"<p>Bonjour {insc.get('student_name', '')},</p>"
                    f"<p>Rappel : votre session <b>{stage.get('formation_titre', '')}</b> débute le "
                    f"<b>{date_debut_fr}</b> (fin le {date_fin_fr}), à <b>{lieu}</b>.</p>"
                    f"<p>Horaires : <b>{horaires}</b>.</p>"
                    + ("<p><b>Équipements obligatoires : chaussures de sécurité et gilet de sécurité (haute visibilité).</b> "
                       "Sans ces équipements, vous ne pourrez pas participer aux épreuves pratiques.</p>"
                       if insc.get("category") == "CACES" else "")
                    + f"<p>À bientôt !<br>TDL Formation</p>"
                ),
            )
            if insc.get("student_id"):
                await send_push_to_users(
                    [insc["student_id"]], "Rappel de session",
                    f"{stage.get('formation_titre', '')} débute le {stage['date_debut']}", "/espace-etudiant",
                )
            notified += 1
        # Formateurs : plus ici depuis le 2026-12-02 — confirmation à J-8,
        # voir send_formateur_session_confirmations.
        await db.stages.update_one({"id": stage["id"]}, {"$set": {"reminder_sent_at": now_iso()}})
    return notified


FORMATEUR_CONFIRMATION_DAYS_BEFORE = 8


async def send_formateur_session_confirmations() -> int:
    """Confirmation de session aux formateurs (2026-12-02) : légalement, ils
    doivent être prévenus au plus tard 8 jours avant (ils recevaient le
    rappel à J-3 et nous l'ont remonté). Part pour toute session non annulée
    qui commence dans les 8 jours, à chaque formateur pas encore confirmé
    sur cette session (`formateurs_confirmes`) : à J-8 en temps normal, et
    dès le passage suivant pour un formateur assigné plus tard (remplacement).
    Une session déjà rappelée à J-3 avec l'ancien système n'est pas renvoyée."""
    today = datetime.now(timezone.utc).date()
    fin = (today + timedelta(days=FORMATEUR_CONFIRMATION_DAYS_BEFORE)).isoformat()
    stages = await db.stages.find(
        {"date_debut": {"$gt": today.isoformat(), "$lte": fin}, "statut": {"$ne": "annule"}}, {"_id": 0},
    ).to_list(500)
    notified = 0
    for stage in stages:
        ids = list(stage.get("animateur_ids") or [])
        if stage.get("animateur_id") and stage["animateur_id"] not in ids:
            ids.append(stage["animateur_id"])
        deja = set(stage.get("formateurs_confirmes") or [])
        if stage.get("reminder_sent_at") and "formateurs_confirmes" not in stage:
            continue  # rappel J-3 de l'ancien système déjà parti
        a_prevenir = [i for i in ids if i not in deja]
        if not a_prevenir:
            continue
        animateurs = await db.users.find({"id": {"$in": ids}}, {"_id": 0, "id": 1, "email": 1, "name": 1}).to_list(20)
        noms = {a["id"]: a.get("name", "") for a in animateurs}
        lieu = ", ".join(p for p in (stage.get("lieu_adresse"), stage.get("lieu_ville")) if p)
        date_debut_fr = format_date_long_fr(stage["date_debut"])
        date_fin_fr = format_date_long_fr(stage.get("date_fin") or stage["date_debut"])
        h_debut, h_fin = stage_hours(stage)
        for a in animateurs:
            if a["id"] not in a_prevenir:
                continue
            binome = ", ".join(n for i, n in noms.items() if i != a["id"] and n)
            if a.get("email"):
                await mail_equipe(
                    "rappel_session_formateur", a["email"],
                    f"📅 Confirmation — session à animer le {date_debut_fr}",
                    (
                        f"<p>Bonjour {a.get('name', '')},</p>"
                        f"<p>Nous vous confirmons la session <b>{stage.get('formation_titre', '')}</b> que vous animez "
                        f"du <b>{date_debut_fr}</b> au <b>{date_fin_fr}</b>, à <b>{lieu}</b>, "
                        f"{h_debut.replace(':', 'h')}-{h_fin.replace(':', 'h')}"
                        + (f", avec {binome}" if binome else "") + ".</p>"
                        "<p>Merci de nous prévenir au plus vite en cas d'empêchement.</p><p>TDL Formation</p>"
                    ),
                )
            await send_push_to_users(
                [a["id"]], "Confirmation de session",
                f"{stage.get('formation_titre', '')} du {stage['date_debut']}", "/espace-animateur",
            )
            notified += 1
        await db.stages.update_one({"id": stage["id"]}, {"$set": {
            "formateurs_confirmes": sorted(deja | set(a_prevenir)), "formateurs_confirmes_at": now_iso()}})
    return notified


UNDERSTAFFED_ALERT_DAYS_BEFORE = 10
UNDERSTAFFED_ALERT_MIN_INSCRITS = 10


async def send_understaffed_session_alerts() -> int:
    """Alerte de sous-effectif — pour chaque session de stage qui commence
    dans UNDERSTAFFED_ALERT_DAYS_BEFORE jours (10) avec moins de
    UNDERSTAFFED_ALERT_MIN_INSCRITS (10) inscrits actifs, prévient TOUT le
    personnel hors formateurs (voir _understaffed_session_alerts_loop dans server.py) pour
    qu'une relance commerciale puisse encore être tentée avant la date.
    Un seul envoi par session (`understaffed_alert_sent_at` posé sur le
    stage), pas de relance en boucle même si le sous-effectif persiste."""
    target_date = (datetime.now(timezone.utc) + timedelta(days=UNDERSTAFFED_ALERT_DAYS_BEFORE)).date().isoformat()
    stages = await db.stages.find(
        {"date_debut": target_date, "understaffed_alert_sent_at": {"$exists": False}, "statut": {"$ne": "annule"}},
        {"_id": 0},
    ).to_list(200)
    if not stages:
        return 0

    # Agents et admins seulement : le remplissage d'une session ne regarde pas
    # les formateurs (demande du 2026-11-22, comme « Session complète »).
    staff = await db.users.find(
        {"active": True, "role": {"$in": list(ROLES_SESSION_FILL_NOTIF)}}, {"_id": 0, "id": 1, "email": 1, "name": 1}
    ).to_list(500)
    if not staff:
        return 0

    notified = 0
    for stage in stages:
        from services.session_bilan import places_prises
        nb_inscrits = await places_prises(stage["id"])  # réglés seulement (2026-12-07)
        # Toujours marquer la session comme vérifiée, même si elle est pleine
        # — sans ça, une session qui franchit le seuil des 10 jours sans être
        # sous-effectif serait réévaluée indéfiniment à chaque passage de la
        # boucle (24h) jusqu'à ce qu'elle finisse, par hasard, sous le seuil.
        await db.stages.update_one({"id": stage["id"]}, {"$set": {"understaffed_alert_sent_at": now_iso()}})
        if nb_inscrits >= UNDERSTAFFED_ALERT_MIN_INSCRITS:
            continue

        lieu = f"{stage.get('lieu_adresse', '')}, {stage.get('lieu_ville', '')}".strip(", ")
        date_debut_fr = format_date_long_fr(stage['date_debut'])
        subject = f"⚠️ Sous-effectif — session du {date_debut_fr} ({nb_inscrits}/{UNDERSTAFFED_ALERT_MIN_INSCRITS})"
        body = _staff_email(
            f"<p>La session <b>{stage.get('formation_titre', '')}</b> débute le <b>{date_debut_fr}</b> "
            f"(dans {UNDERSTAFFED_ALERT_DAYS_BEFORE} jours), à <b>{lieu}</b>, avec seulement "
            f"<b>{nb_inscrits} inscrit(s)</b> sur un minimum visé de {UNDERSTAFFED_ALERT_MIN_INSCRITS}.</p>"
            "<p>Une relance commerciale ciblée peut encore permettre de compléter le groupe avant la date.</p>",
            "Voir les sessions", "/admin/stages",
        )
        for s in staff:
            if s.get("email"):
                await mail_equipe("sous_effectif", s["email"], subject, body)
        await send_push_to_users(
            [s["id"] for s in staff], "⚠️ Sous-effectif de session",
            f"{stage.get('formation_titre', '')} le {stage['date_debut']} — {nb_inscrits}/{UNDERSTAFFED_ALERT_MIN_INSCRITS} inscrit(s)",
            "/admin/stages",
        )
        notified += len(staff)
    return notified


async def send_emargement_reminders() -> int:
    """Rappel automatique aux formateurs : pour chaque jour de session déjà
    passé (hier, pour laisser le temps de le faire en présentiel le jour
    même) où AUCUN émargement n'a encore été enregistré pour un apprenant
    actif, on relance le(s) formateur(s) pour qu'ils utilisent le bouton
    « Demander les émargements » (signature à distance) s'ils n'ont pas pu
    faire signer sur place. Un seul rappel par session/jour, quelle que soit
    la période (`emargement_reminder_sent_dates` sur le stage)."""
    yesterday = (datetime.now(timezone.utc) - timedelta(days=1)).date().isoformat()
    stages = await db.stages.find(
        {"statut": {"$ne": "annule"}, "date_debut": {"$lte": yesterday}, "date_fin": {"$gte": yesterday}},
        {"_id": 0},
    ).to_list(500)
    notified = 0
    for stage in stages:
        if yesterday in (stage.get("emargement_reminder_sent_dates") or []):
            continue
        inscrits = await db.inscriptions.find(
            {"stage_id": stage["id"], "status": "active"}, {"_id": 0, "id": 1}
        ).to_list(500)
        if not inscrits:
            continue
        signed_count = await db.emargements.count_documents({
            "stage_id": stage["id"], "session_date": yesterday,
            "inscription_id": {"$in": [i["id"] for i in inscrits]},
        })
        if signed_count > 0:
            # Au moins un émargement existe pour ce jour — l'animateur est
            # visiblement déjà sur le coup, pas besoin de le relancer.
            await db.stages.update_one({"id": stage["id"]}, {"$addToSet": {"emargement_reminder_sent_dates": yesterday}})
            continue

        animateur_ids = list(stage.get("animateur_ids") or [])
        if stage.get("animateur_id") and stage["animateur_id"] not in animateur_ids:
            animateur_ids.append(stage["animateur_id"])
        if not animateur_ids:
            continue
        if not await email_equipe_actif("emargement_attente", db):
            # Coupé dans Paramètres → Email (2026-11-30) : on note le jour
            # comme traité pour ne pas relancer en rafale à la réactivation.
            await db.stages.update_one({"id": stage["id"]}, {"$addToSet": {"emargement_reminder_sent_dates": yesterday}})
            continue
        formateurs = await db.users.find({"id": {"$in": animateur_ids}}, {"_id": 0, "id": 1, "email": 1, "name": 1}).to_list(20)
        message = (
            f"Bonjour,\n\n"
            f"La session {stage.get('formation_titre', '')} du {yesterday} n'a pas encore d'émargement enregistré "
            f"pour ses {len(inscrits)} apprenant(s).\n\n"
            "Si la signature n'a pas pu être prise en présentiel, vous pouvez demander à chaque apprenant de "
            "signer lui-même à distance depuis votre espace formateur, avec le bouton « Demander les émargements »."
        )
        for f in formateurs:
            if f.get("email"):
                try:
                    await send_email(f["email"], f"✏️ Émargements en attente — {yesterday}", render_branded_email(message))
                except Exception:
                    pass
        await send_push_to_users(
            [f["id"] for f in formateurs], "Émargements en attente",
            f"Session du {yesterday} — pensez à demander les signatures", "/espace-animateur",
        )
        await db.stages.update_one({"id": stage["id"]}, {"$addToSet": {"emargement_reminder_sent_dates": yesterday}})
        notified += len(formateurs)
    return notified


async def _formateur_doc_reminders_on() -> bool:
    """Interrupteur Paramètres → Email (demande du 2026-11-10) : les pièces
    et conventions des formateurs sont déjà réunies sur papier, les relances
    (pièces manquantes, convention à signer) sont coupées tant qu'il n'est
    pas réactivé."""
    s = await db.settings.find_one({"id": "global"}, {"_id": 0, "formateur_doc_reminders_enabled": 1}) or {}
    return bool(s.get("formateur_doc_reminders_enabled"))


async def send_formateur_dossier_reminders() -> int:
    """Suivi du délai de 24h pour compléter le dossier formateur (documents +
    convention, voir routers/employees.py) — un rappel au formateur lui-même
    entre 6h et 24h après la création de son compte, puis une alerte aux
    agents si toujours incomplet passé les 24h. Chaque email n'est envoyé
    qu'une fois (`dossier_reminder_sent_at` / `dossier_overdue_alert_sent_at`
    sur le compte)."""
    from routers.employees import _formateur_dossier_status, FORMATEUR_DOC_TYPES

    if not await _formateur_doc_reminders_on():
        return 0
    now = datetime.now(timezone.utc)
    animateurs = await db.users.find({"role": "animateur", "active": True}, {"_id": 0}).to_list(500)
    notified = 0
    for a in animateurs:
        status = await _formateur_dossier_status(a, a.get("convention_signed_at"))
        if status["dossier_complete"]:
            continue
        try:
            created = datetime.fromisoformat((a.get("created_at") or now_iso()).replace("Z", "+00:00"))
        except Exception:
            continue
        age = now - created

        if age >= timedelta(hours=6) and not status["dossier_overdue"] and not a.get("dossier_reminder_sent_at") and a.get("email"):
            missing_label = ", ".join(FORMATEUR_DOC_TYPES[k] for k in status["missing_documents"]) or "convention à signer"
            await send_email(
                a["email"], "⏰ Votre dossier formateur est à compléter",
                (
                    f"<p>Bonjour {a.get('name', '')},</p>"
                    f"<p>Il vous reste peu de temps pour compléter votre dossier (délai de 24h après la création "
                    f"de votre compte) : {missing_label}.</p>"
                    f"<p>Rendez-vous dans votre espace, onglet « Mon dossier ».</p><p>TDL Formation</p>"
                ),
            )
            await send_push_to_users([a["id"]], "Dossier à compléter", missing_label, "/espace-animateur")
            await db.users.update_one({"id": a["id"]}, {"$set": {"dossier_reminder_sent_at": now_iso()}})
            notified += 1

        elif status["dossier_overdue"] and not a.get("dossier_overdue_alert_sent_at"):
            agents = await db.users.find(
                {"active": True, "role": {"$in": ["admin", "responsable_admission", "agent_admin"]}}, {"_id": 0, "id": 1, "email": 1}
            ).to_list(100)
            for agent in agents:
                if agent.get("email"):
                    await mail_equipe("dossier_formateur_retard", 
                        agent["email"], f"🔴 Dossier formateur en retard — {a.get('name', '')}",
                        _staff_email(
                            f"<p>Le dossier de <b>{a.get('name', '')}</b> (créé le {format_date_long_fr(a.get('created_at'))}) "
                            f"dépasse le délai de 24h et reste incomplet.</p>",
                            "Voir les formateurs", "/admin/formateurs",
                        ),
                    )
            if agents:
                await send_push_to_users([ag["id"] for ag in agents], "Dossier formateur en retard", a.get("name", ""), "/admin/formateurs")
            await db.users.update_one({"id": a["id"]}, {"$set": {"dossier_overdue_alert_sent_at": now_iso()}})
            notified += 1
    return notified


async def send_convention_session_reminders() -> int:
    """Rappel de signature de convention ciblé sur une session précise : si
    un formateur n'a pas signé sa convention et anime une session qui
    débute dans 10 jours ou moins, on le relance (email + notification dans
    son espace) — plus pertinent que le seul délai générique de 24h après
    création du compte (send_formateur_dossier_reminders), qui ne couvre pas
    un formateur ancien réassigné à une nouvelle session bien après la
    création de son compte. Un seul rappel par session concernée
    (`convention_reminder_stage_id` sur le compte) — s'il est réassigné à
    une autre session avant d'avoir signé, un nouveau rappel repart."""
    from routers.employees import _next_upcoming_stage_for_animateur

    if not await _formateur_doc_reminders_on():
        return 0
    animateurs = await db.users.find(
        {"role": "animateur", "active": True, "convention_signed_at": {"$exists": False}}, {"_id": 0}
    ).to_list(500)
    notified = 0
    for a in animateurs:
        if not formateur_is_permis(a):
            continue
        stage = await _next_upcoming_stage_for_animateur(a["id"])
        if not stage or stage["days_until"] > 10 or stage["days_until"] < 0:
            continue
        if a.get("convention_reminder_stage_id") == stage["id"]:
            continue
        plural = "s" if stage["days_until"] > 1 else ""
        if a.get("email"):
            message = (
                f"Bonjour {a.get('name', '')},\n\n"
                f"Vous animez la session {stage.get('formation_titre', '')} du {format_date_long_fr(stage['date_debut'])} "
                f"(dans {stage['days_until']} jour{plural}), mais votre convention de collaboration n'est pas "
                "encore signée.\n\n"
                "Merci de la signer avant le début de la session, depuis votre espace formateur (onglet « Mon dossier »)."
            )
            await send_email(a["email"], "⏰ Convention à signer avant votre prochaine session", render_branded_email(message))
        await send_push_to_users(
            [a["id"]], "Convention à signer",
            f"Session du {stage['date_debut']} dans {stage['days_until']} jour{plural} — convention non signée", "/espace-animateur",
        )
        await db.users.update_one({"id": a["id"]}, {"$set": {"convention_reminder_stage_id": stage["id"]}})
        notified += 1
    return notified


# Formateur pas encore connecté : la page de connexion le ramène sur cet
# onglet une fois identifié (voir ProtectedRoute dans App.js).
PLANNING_PATH = "/espace-animateur?tab=planning"


def planning_reminder_message(name: str, year: int, deadline_fr: str) -> str:
    return (
        f"Bonjour {name},\n\n"
        f"Vous n'avez pas encore choisi vos dates pour l'année {year}.\n\n"
        f"Merci de vous placer avant le {deadline_fr}, depuis votre espace formateur (onglet « Planning »)."
    )


async def send_formateur_planning_reminders(force: bool = False, skip_ids: Optional[set] = None) -> int:
    """Rappel hebdomadaire, du 1er août au 30 novembre, aux formateurs qui n'ont
    choisi aucune date pour l'année suivante, avec un récapitulatif aux agents
    (voir core/placement_rules.py). Rien n'est envoyé tant qu'aucune date de
    cette année n'est ouverte à un formateur : il ne pourrait rien choisir.
    `force` : relance manuelle depuis la page Formateurs, sans attendre la
    semaine écoulée (toujours dans la période d'envoi). `skip_ids` : formateurs
    déjà prévenus autrement (pas de second email)."""
    from services.formateur_placement import planning_for, planning_overview

    today = datetime.now(timezone.utc).date()
    if not reminder_window_open(today):
        return 0
    settings = await db.settings.find_one({"id": "global"}, {"_id": 0, "planning_reminder_last_sent_on": 1}) or {}
    last_sent = settings.get("planning_reminder_last_sent_on")
    if not force and last_sent and (today - datetime.fromisoformat(last_sent).date()) < timedelta(days=PLANNING_REMINDER_INTERVAL_DAYS):
        return 0

    year = planning_year(today)
    deadline_fr = format_date_long_fr(planning_deadline(year).isoformat())
    jours = await planning_overview(year)
    animateurs = await db.users.find({"role": "animateur", "active": True}, {"_id": 0}).to_list(500)

    relances = []
    for a in animateurs:
        if jours.get(a["id"]) or a.get("is_test") or a["id"] in (skip_ids or set()):
            continue
        planning = await planning_for(a, year)
        if not any(s["peut_choisir"] for s in planning["sessions"]):
            continue
        relances.append(a)
        if a.get("email"):
            message = planning_reminder_message(a.get("name", ""), year, deadline_fr)
            await mail_equipe("planning_formateur", a["email"], f"📅 Choisissez vos dates {year}", render_branded_email(
                message, "Choisir mes dates", f"{PUBLIC_FRONTEND_URL}{PLANNING_PATH}",
            ))
        await send_push_to_users([a["id"]], f"Choisissez vos dates {year}", f"Avant le {deadline_fr}", PLANNING_PATH)

    if not relances:
        return 0
    noms = "".join(f"<li>{a.get('name', '')}</li>" for a in relances)
    agents = await db.users.find(
        {"active": True, "role": {"$in": ["admin", "responsable_admission", "agent_admin"]}}, {"_id": 0, "id": 1, "email": 1}
    ).to_list(100)
    for agent in agents:
        if agent.get("email"):
            await mail_equipe("planning_formateurs", 
                agent["email"], f"📅 Planning {year} — {len(relances)} formateur(s) sans date",
                _staff_email(
                    f"<p>Ces formateurs n'ont encore choisi aucune date pour {year} (date limite : {deadline_fr}) :</p><ul>{noms}</ul>",
                    "Voir les formateurs", "/admin/formateurs",
                ),
            )
    await db.settings.update_one({"id": "global"}, {"$set": {"planning_reminder_last_sent_on": today.isoformat()}}, upsert=True)
    return len(relances)


async def send_appointment_reminders() -> int:
    """Rappel automatique la veille d'un rendez-vous réservé (examen,
    entretien...) — voir _appointment_reminders_loop dans server.py. Chaque
    réservation n'est rappelée qu'une fois (`reminder_sent` sur la
    réservation elle-même, plusieurs réservations pouvant partager un même
    créneau)."""
    target_date = (datetime.now(timezone.utc) + timedelta(days=1)).date().isoformat()
    slots = await db.appointment_slots.find({"date": target_date}, {"_id": 0}).to_list(500)
    notified = 0
    for slot in slots:
        bookings = slot.get("bookings") or []
        pending = [b for b in bookings if not b.get("reminder_sent")]
        if not pending:
            continue
        for booking in pending:
            student = await db.users.find_one({"id": booking.get("student_id")}, {"_id": 0, "id": 1, "email": 1, "name": 1})
            if student and student.get("email"):
                await send_email(
                    student["email"],
                    f"📅 Rappel — rendez-vous demain à {slot['heure_debut']}",
                    (
                        f"<p>Bonjour {student.get('name', '')},</p>"
                        f"<p>Rappel : vous avez rendez-vous demain, <b>{slot['date']}</b> à "
                        f"<b>{slot['heure_debut']}</b> ({slot.get('department', '')}).</p>"
                        f"<p>TDL Formation</p>"
                    ),
                )
                await send_push_to_users([student["id"]], "Rappel rendez-vous", f"Demain à {slot['heure_debut']}", "/espace-etudiant")
                notified += 1
        await db.appointment_slots.update_one(
            {"id": slot["id"]},
            {"$set": {f"bookings.{i}.reminder_sent": True for i, b in enumerate(bookings) if not b.get("reminder_sent")}},
        )
    return notified


async def send_call_appointment_reminders() -> int:
    """Rappelle par email l'agent commercial peu avant un RDV d'appel qu'il a
    programmé (voir routers/call_center.py et db.call_appointments) — fenêtre
    courte (dans l'heure qui vient) contrairement au rappel de RDV candidat
    (la veille) car un appel programmé est généralement pris le jour même."""
    now = datetime.now(timezone.utc)
    window_end = (now + timedelta(hours=1)).isoformat()
    appts = await db.call_appointments.find(
        {"status": "planifie", "reminder_sent": {"$ne": True},
         "scheduled_at": {"$gte": now.isoformat(), "$lte": window_end}},
        {"_id": 0},
    ).to_list(500)
    notified = 0
    for appt in appts:
        commercial = await db.users.find_one({"id": appt.get("commercial_id")}, {"_id": 0, "id": 1, "email": 1, "name": 1})
        if not commercial or not commercial.get("email"):
            continue
        body = (
            f"<p>Bonjour {commercial.get('name', '')},</p>"
            f"<p>Rappel : appel programmé <b>{format_rdv(appt.get('scheduled_at'))}</b> avec "
            f"<b>{appt.get('lead_name', '')}</b>"
            f"{' (' + appt['lead_phone'] + ')' if appt.get('lead_phone') else ''}.</p>"
            f"{'<p>Intérêt : ' + appt['lead_interest'] + '</p>' if appt.get('lead_interest') else ''}"
            f"{'<p>Notes : ' + appt['notes'] + '</p>' if appt.get('notes') else ''}"
        )
        log = await mail_equipe("appel_programme", commercial["email"], "📞 Rappel — appel programmé bientôt", _staff_email(body, "Voir mes appels", "/admin/marketing"))
        if log["status"] in ("sent", "mocked", "desactive"):
            await send_push_to_users([commercial["id"]], "Appel programmé", f"Avec {appt.get('lead_name', '')} — {format_rdv(appt.get('scheduled_at'))}", "/admin/marketing")
            await db.call_appointments.update_one({"id": appt["id"]}, {"$set": {"reminder_sent": True}})
            notified += 1
    return notified


# ---------------------------------------------------------------------------
# Rendez-vous sans retour (cahier des charges « Rendez-vous dans le CRM »,
# 2026-11-10) : le lendemain à 9h, si la personne assignée n'a pas indiqué si
# le RDV a eu lieu, notification (email + push) à elle et, en copie
# groupée, aux admins et responsables d'admission. Une seule fois par RDV
# (`sans_retour_notified_at`) ; règles : core/rdv_suivi.py.
# ---------------------------------------------------------------------------

RDV_SANS_RETOUR_COPIE = ["admin", "responsable_admission"]


async def send_rdv_sans_retour_notifications(now: Optional[datetime] = None) -> int:
    from core import rdv_suivi
    now = now or datetime.now(rdv_suivi.PARIS)
    candidats = await db.call_appointments.find({"status": "planifie"}, {"_id": 0}).to_list(5000)
    a_notifier = [a for a in candidats if rdv_suivi.a_notifier(a, now)]
    if not a_notifier:
        return 0

    lignes = []
    for a in a_notifier:
        quand = format_rdv(a.get("scheduled_at"))
        path = f"/admin/rendez-vous?rdv={a['id']}"
        assignee = await db.users.find_one({"id": a.get("commercial_id")}, {"_id": 0, "id": 1, "email": 1, "name": 1}) or {}
        if assignee.get("email"):
            await mail_equipe("rdv_sans_retour", assignee["email"], f"Rendez-vous sans retour — {a.get('lead_name', '')}", _staff_email(
                f"<p>Bonjour {assignee.get('name', '')},</p>"
                f"<p>Le rendez-vous avec <b>{a.get('lead_name', '')}</b> du <b>{quand}</b> n'a pas de retour : "
                "merci d'indiquer s'il a eu lieu ou si le lead était absent.</p>",
                "Renseigner le rendez-vous", path,
            ))
        if assignee.get("id"):
            await send_push_to_users([assignee["id"]], "Rendez-vous sans retour", f"{a.get('lead_name', '')} — {quand}", path)
        await db.call_appointments.update_one({"id": a["id"]}, {"$set": {"sans_retour_notified_at": now_iso()}})
        lignes.append(f"<li><b>{a.get('lead_name', '')}</b> — {quand} — {a.get('commercial_name') or 'non attribué'}</li>")

    responsables = await db.users.find(
        {"active": True, "role": {"$in": RDV_SANS_RETOUR_COPIE}}, {"_id": 0, "id": 1, "email": 1},
    ).to_list(100)
    n = len(a_notifier)
    for r in responsables:
        if r.get("email"):
            await mail_equipe("rdv_sans_retour", r["email"], f"Rendez-vous sans retour — {n} rendez-vous", _staff_email(
                f"<p>{n} rendez-vous n'ont pas de retour (ni « effectué », ni « lead absent ») :</p><ul>{''.join(lignes)}</ul>",
                "Voir les rendez-vous", "/admin/rendez-vous?vue=equipe",
            ))
    if responsables:
        await send_push_to_users([r["id"] for r in responsables], "Rendez-vous sans retour",
                                 f"{n} rendez-vous à renseigner", "/admin/rendez-vous?vue=equipe")
    return n

