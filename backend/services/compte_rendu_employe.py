"""Compte rendu d'activité d'une personne de l'équipe (demande du 2026-12-08).

Page Activité > une personne : la liste des inscriptions suit maintenant la
période choisie (« Aujourd'hui », 7 jours…) — inscriptions créées ou
traitées par la personne sur la période, d'après le journal d'activité — et
le compte rendu s'exporte en PDF pour le faire suivre (responsable, direction).
"""
import io
from datetime import date as _date, datetime, timedelta
from typing import Dict, List, Optional
from xml.sax.saxutils import escape
from zoneinfo import ZoneInfo

from core.database import db

PARIS = ZoneInfo("Europe/Paris")

ACTION_LABELS = {
    "lead_contacte": "Lead contacté", "appel": "Appel", "dossier_traite": "Dossier traité",
    "rappel_traite": "Rappel traité", "lead_qualifie": "Qualification", "rdv_appel_cree": "Rendez-vous créé",
    "appel_attribue": "Appel attribué", "inscription_creee": "Inscription créée", "lead_note": "Note ajoutée",
    "lead_note_modifiee": "Note modifiée", "inscription_note": "Note sur une inscription",
    "inscription_note_modifiee": "Note d'inscription modifiée", "rdv_note": "Note de rendez-vous",
    "rappel_tentative": "Rappel — résultat", "rappel_planifie": "Rappel planifié",
    "rappel_pris_en_charge": "Rappel pris en charge", "lead_cree": "Prospect créé",
    "lead_assigne": "Prospect attribué", "lead_pipeline_status": "Statut du prospect",
    "inscription_caces_categories": "Catégories CACES", "inscription_cas_stage": "Cas du stage (points)", "inscription_ajout_session_passee": "Inscrit oublié ajouté à une session passée", "caces_carte_envoyee": "Carte CACES envoyée", "paiement_lien_envoye": "Lien de paiement envoyé",
    "rdv_replanifie": "Rendez-vous replanifié", "rdv_effectue": "Rendez-vous effectué", "rdv_absent": "Lead absent au RDV",
    "inscription_identite_corrigee": "Nom / prénom corrigé",
}
PAIEMENT_LABELS = {
    "paid": "Payé", "cpf_valide": "CPF validé", "cpf_attente": "CPF en attente", "pending": "En attente",
    "partial": "Partiel", "refunded": "Remboursé", "failed": "Échec",
}
TAG_LABELS = {
    "en_cours": "En cours d'inscription", "a_contacter": "À contacter", "sans_reponse": "Sans réponse",
    "finalisee": "Inscription finalisée", "non_qualifie": "Prospect non qualifié",
}
DOSSIER_LABELS = {
    "nouveau": "Dossier à traiter", "en_verification": "Dossier en cours", "complet": "Dossier complet",
    "soumis_ants": "Soumis ANTS", "termine": "Dossier terminé", "rejete": "Dossier à corriger",
}
INSCRIPTION_ACTIONS = ("inscription_creee", "dossier_traite", "inscription_note", "inscription_note_modifiee",
                       "inscription_caces_categories", "inscription_cas_stage", "inscription_ajout_session_passee", "caces_carte_envoyee")


def label_action(action: str) -> str:
    return ACTION_LABELS.get(action, action)


def heure_paris(iso: Optional[str]) -> Optional[datetime]:
    if not iso:
        return None
    try:
        d = datetime.fromisoformat(str(iso).replace("Z", "+00:00"))
    except ValueError:
        return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=ZoneInfo("UTC"))
    return d.astimezone(PARIS)


def detail(e: dict) -> str:
    """Même résumé que describeEntry() de EmployeeAudit.jsx."""
    m = e.get("meta") or {}
    parts = []
    if m.get("formation_title"):
        parts.append(f"Formation : {m['formation_title']}")
    if m.get("mode") == "sur_place":
        parts.append("Sur place (agent)")
    if m.get("title"):
        parts.append(f"Intitulé : {m['title']}")
    if m.get("price") is not None:
        parts.append(f"Montant : {m['price']} €")
    for k, lib in (("outcome", "Résultat"), ("qualification", "Qualification"), ("contact_status", "Tag"),
                   ("status", "Statut"), ("objection_reason", "Objection"), ("motif", "Motif")):
        if m.get(k):
            parts.append(f"{lib} : {m[k]}")
    if m.get("note"):
        parts.append(f"Note : « {m['note']} »")
    return " · ".join(parts)


def qui(e: dict) -> str:
    m = e.get("meta") or {}
    return m.get("lead_name") or m.get("student_name") or m.get("name") or ""


def _plage(date_from: str, date_to: str) -> dict:
    """Journées entières heure de Paris (2026-12-09)."""
    from core.paris import plage_jours
    return plage_jours(date_from, date_to)


async def inscriptions_periode(uid: str, date_from: str, date_to: str) -> List[dict]:
    """Inscriptions créées ou traitées par `uid` entre deux dates, chacune
    avec les actions de la personne dessus (plus récentes d'abord)."""
    logs = await db.activity_log.find(
        {"user_id": uid, "target_type": "inscription", "at": _plage(date_from, date_to)}, {"_id": 0},
    ).sort("at", -1).to_list(5000)
    actions: Dict[str, List[dict]] = {}
    for e in logs:
        if e.get("target_id"):
            actions.setdefault(e["target_id"], []).append({"action": e["action"], "label": label_action(e["action"]), "at": e["at"]})
    crees = await db.inscriptions.find(
        {"created_by": uid, "created_at": _plage(date_from, date_to)}, {"_id": 0, "id": 1, "created_at": 1},
    ).to_list(2000)
    for c in crees:
        lst = actions.setdefault(c["id"], [])
        if not any(a["action"] == "inscription_creee" for a in lst):
            lst.append({"action": "inscription_creee", "label": label_action("inscription_creee"), "at": c.get("created_at")})
    if not actions:
        return []
    inscs = await db.inscriptions.find({"id": {"$in": list(actions)}}, {
        "_id": 0, "id": 1, "student_name": 1, "student_email": 1, "student_phone": 1, "formation_title": 1,
        "payment_status": 1, "contact_status": 1, "status": 1, "stage_id": 1, "stage_choisi_id": 1,
        "reservation_non_payee": 1, "en_attente_placement": 1, "session_choisie_retiree": 1, "lieu_ville": 1,
        "price": 1, "amount_paid": 1, "created_at": 1, "updated_at": 1,
    }).to_list(len(actions))
    dossiers = {d["inscription_id"]: d.get("status") for d in await db.dossiers.find(
        {"inscription_id": {"$in": list(actions)}}, {"_id": 0, "inscription_id": 1, "status": 1}).to_list(len(actions))}
    from services.session_inscrit import resume
    stage_ids = list({s for i in inscs for s in (i.get("stage_id"), i.get("stage_choisi_id")) if s})
    stages = {s["id"]: s for s in await db.stages.find(
        {"id": {"$in": stage_ids}}, {"_id": 0, "id": 1, "date_debut": 1, "date_fin": 1, "lieu_ville": 1}).to_list(len(stage_ids) or 1)} if stage_ids else {}
    out = []
    for i in inscs:
        acts = sorted(actions.get(i["id"], []), key=lambda a: a.get("at") or "", reverse=True)
        out.append({**i, "dossier_status": dossiers.get(i["id"]), "session": resume(i, stages),
                    "tag_label": TAG_LABELS.get(i.get("contact_status") or "en_cours", i.get("contact_status")),
                    "dossier_label": DOSSIER_LABELS.get(dossiers.get(i["id"]), dossiers.get(i["id"])),
                    "payment_label": PAIEMENT_LABELS.get(i.get("payment_status"), i.get("payment_status") or ""),
                    "actions": acts, "derniere_action_at": acts[0]["at"] if acts else None})
    out.sort(key=lambda x: x.get("derniere_action_at") or "", reverse=True)
    return out


async def donnees(uid: str, date_from: str, date_to: str, action: Optional[str] = None) -> dict:
    """Tout ce que contient le compte rendu PDF."""
    employee = await db.users.find_one({"id": uid}, {"_id": 0, "id": 1, "name": 1, "role": 1, "email": 1})
    query = {"user_id": uid, "at": _plage(date_from, date_to)}
    if action:
        acts = [a.strip() for a in action.split(",") if a.strip()]
        query["action"] = acts[0] if len(acts) == 1 else {"$in": acts}
    journal = await db.activity_log.find(query, {"_id": 0}).sort("at", -1).to_list(3000)
    from routers.employees import enrichir_journal
    await enrichir_journal(journal)
    jours = []
    d0, d1 = _date.fromisoformat(date_from), _date.fromisoformat(date_to)
    while d0 <= d1 and len(jours) < 400:
        jours.append(d0.isoformat())
        d0 += timedelta(days=1)
    sessions = await db.user_sessions.find({"user_id": uid, "date": {"$in": jours}}, {"_id": 0, "date": 1, "active_seconds": 1}).to_list(500)
    minutes_par_jour = {s["date"]: round((s.get("active_seconds") or 0) / 60) for s in sessions}
    repartition: Dict[str, int] = {}
    for e in journal:
        repartition[e["action"]] = repartition.get(e["action"], 0) + 1
    return {
        "employee": employee, "date_from": date_from, "date_to": date_to, "filtre": action,
        "journal": journal, "minutes_par_jour": minutes_par_jour, "minutes": sum(minutes_par_jour.values()),
        "repartition": sorted(repartition.items(), key=lambda kv: -kv[1]),
        "inscriptions": await inscriptions_periode(uid, date_from, date_to),
    }


# ---------------------------------------------------------------- PDF

def _txt(v) -> str:
    """Texte sûr pour les polices standard du PDF (sans emoji)."""
    s = str(v if v is not None else "")
    s = s.replace("→", "->").replace("’", "'").replace("…", "...").replace("—", "-").replace("–", "-")
    return escape("".join(c for c in s if ord(c) < 256 or c == "€"))


def _fr(iso: Optional[str]) -> str:
    if not iso:
        return ""
    try:
        return _date.fromisoformat(str(iso)[:10]).strftime("%d/%m/%Y")
    except ValueError:
        return str(iso)


def _duree(minutes: int) -> str:
    if not minutes:
        return "0 min"
    h, m = divmod(int(minutes), 60)
    return f"{h}h{m:02d}" if h else f"{m} min"


_JOURS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]
_MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"]


def _jour_long(iso: str) -> str:
    d = _date.fromisoformat(iso)
    return f"{_JOURS[d.weekday()]} {d.day} {_MOIS[d.month - 1]} {d.year}".capitalize()


def generer_pdf(data: dict, edite_par: str = "") -> bytes:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import cm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle, KeepTogether

    noir, or_, gris = colors.HexColor("#0a0a0a"), colors.HexColor("#d4af37"), colors.HexColor("#6b7280")
    st = {
        "titre": ParagraphStyle("t", fontName="Helvetica-Bold", fontSize=17, leading=21, textColor=noir),
        "sous": ParagraphStyle("s", fontName="Helvetica", fontSize=9.5, leading=13, textColor=gris),
        "h2": ParagraphStyle("h2", fontName="Helvetica-Bold", fontSize=12, leading=16, spaceBefore=10, spaceAfter=4, textColor=noir),
        "h3": ParagraphStyle("h3", fontName="Helvetica-Bold", fontSize=10, leading=13, spaceBefore=6, spaceAfter=2),
        "n": ParagraphStyle("n", fontName="Helvetica", fontSize=8.5, leading=11),
        "p": ParagraphStyle("p", fontName="Helvetica", fontSize=7.5, leading=9.5, textColor=gris),
        "cell": ParagraphStyle("c", fontName="Helvetica", fontSize=7.5, leading=9.5),
        "cellb": ParagraphStyle("cb", fontName="Helvetica-Bold", fontSize=7.5, leading=9.5),
        "kpi": ParagraphStyle("k", fontName="Helvetica-Bold", fontSize=14, leading=17),
    }
    emp = data["employee"] or {}
    periode = _fr(data["date_from"]) if data["date_from"] == data["date_to"] else f"du {_fr(data['date_from'])} au {_fr(data['date_to'])}"
    maintenant = datetime.now(PARIS)

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=1.5 * cm, rightMargin=1.5 * cm, topMargin=1.4 * cm, bottomMargin=1.4 * cm,
                            title=f"Compte rendu - {emp.get('name', '')}", author="TDL Formation")
    el = [
        Paragraph("TDL Formation - Compte rendu d'activité", st["sous"]),
        Paragraph(_txt(emp.get("name") or "Employé"), st["titre"]),
        Paragraph(_txt(f"Période : {periode}" + (" · filtre appliqué" if data.get("filtre") else "")
                       + f" · édité le {maintenant.strftime('%d/%m/%Y à %H:%M')}" + (f" par {edite_par}" if edite_par else "")), st["sous"]),
        Spacer(1, 8),
    ]
    insc = data["inscriptions"]
    payees = sum(1 for i in insc if i.get("payment_status") in ("paid", "cpf_valide"))
    kpis = [
        (_duree(data["minutes"]), "Temps actif"), (str(len(data["journal"])), "Actions"),
        (str(len(insc)), "Inscriptions traitées"), (str(payees), "dont réglées"),
        (str(sum(1 for e in data["journal"] if e["action"] == "inscription_creee")), "Inscriptions créées"),
    ]
    t = Table([[Paragraph(_txt(v), st["kpi"]) for v, _ in kpis], [Paragraph(_txt(l), st["p"]) for _, l in kpis]],
              colWidths=[(doc.width / len(kpis))] * len(kpis))
    t.setStyle(TableStyle([("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#e5e7eb")),
                           ("INNERGRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#e5e7eb")),
                           ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#fafafa")),
                           ("TOPPADDING", (0, 0), (-1, -1), 5), ("BOTTOMPADDING", (0, 0), (-1, -1), 4)]))
    el.append(t)
    if data["repartition"]:
        el.append(Paragraph("Répartition par type", st["h2"]))
        el.append(Paragraph(_txt(" · ".join(f"{label_action(a)} : {n}" for a, n in data["repartition"])), st["n"]))

    el.append(Paragraph(f"Inscriptions traitées sur la période ({len(insc)})", st["h2"]))
    if not insc:
        el.append(Paragraph("Aucune inscription créée ou traitée sur la période.", st["p"]))
    else:
        rows = [[Paragraph(h, st["cellb"]) for h in ("Apprenant", "Formation", "Session", "Paiement", "Tag / dossier", "Actions de la personne")]]
        for i in insc:
            s = i.get("session") or {}
            sess = (f"{_fr(s.get('date_debut'))} -> {_fr(s.get('date_fin'))}" if s.get("date_debut") else "Non affecté")
            if s.get("reservation_non_payee"):
                sess += " (choisie, en attente de paiement)"
            if s.get("en_attente_placement"):
                sess += " (en attente de placement)"
            acts = "<br/>".join(_txt(f"{heure_paris(a['at']).strftime('%d/%m %H:%M') if heure_paris(a['at']) else ''} {a['label']}")
                                for a in i["actions"][:6])
            rows.append([
                Paragraph(f"<b>{_txt(i.get('student_name'))}</b><br/>{_txt(i.get('student_phone') or i.get('student_email') or '')}", st["cell"]),
                Paragraph(_txt(i.get("formation_title")), st["cell"]),
                Paragraph(_txt(sess), st["cell"]),
                Paragraph(_txt(i.get("payment_label") + (f" · {i['amount_paid']} €" if i.get("amount_paid") else "")), st["cell"]),
                Paragraph(_txt(" / ".join(x for x in (i.get("tag_label"), i.get("dossier_label")) if x) or "-"), st["cell"]),
                Paragraph(acts, st["cell"]),
            ])
        w = doc.width
        t = Table(rows, colWidths=[w * 0.19, w * 0.19, w * 0.17, w * 0.11, w * 0.12, w * 0.22], repeatRows=1)
        t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#f3f4f6")),
                               ("LINEBELOW", (0, 0), (-1, -1), 0.4, colors.HexColor("#e5e7eb")),
                               ("VALIGN", (0, 0), (-1, -1), "TOP"),
                               ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3)]))
        el.append(t)

    el.append(Paragraph(f"Journal détaillé ({len(data['journal'])} action(s))", st["h2"]))
    if not data["journal"]:
        el.append(Paragraph("Aucune action enregistrée sur la période.", st["p"]))
    par_jour: Dict[str, List[dict]] = {}
    for e in data["journal"]:
        d = heure_paris(e.get("at"))
        par_jour.setdefault(d.date().isoformat() if d else (e.get("at") or "")[:10], []).append(e)
    for jour in sorted(par_jour, reverse=True):
        entries = par_jour[jour]
        bloc = [Paragraph(_txt(f"{_jour_long(jour)} - {len(entries)} action(s) · temps actif {_duree(data['minutes_par_jour'].get(jour, 0))}"), st["h3"])]
        rows = []
        for e in entries:
            d = heure_paris(e.get("at"))
            texte = f"<b>{_txt(label_action(e['action']))}</b>" + (f" - {_txt(qui(e))}" if qui(e) else "")
            if detail(e):
                texte += f"<br/><font color='#6b7280'>{_txt(detail(e))}</font>"
            if e.get("target_notes"):
                texte += f"<br/><font color='#6b7280'><i>Note de la fiche : {_txt(str(e['target_notes'])[:400])}</i></font>"
            rows.append([Paragraph(d.strftime("%H:%M") if d else "", st["cell"]), Paragraph(texte, st["cell"])])
        t = Table(rows, colWidths=[1.3 * cm, doc.width - 1.3 * cm])
        t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LINEBELOW", (0, 0), (-1, -1), 0.3, colors.HexColor("#f0f0f0")),
                               ("TOPPADDING", (0, 0), (-1, -1), 2), ("BOTTOMPADDING", (0, 0), (-1, -1), 2)]))
        bloc.append(t)
        el.append(KeepTogether(bloc[:1] + [t]) if len(rows) < 25 else bloc[0])
        if len(rows) >= 25:
            el.append(t)

    def pied(canvas, _doc):
        canvas.saveState()
        canvas.setStrokeColor(or_)
        canvas.setLineWidth(1.2)
        canvas.line(1.5 * cm, A4[1] - 1.0 * cm, A4[0] - 1.5 * cm, A4[1] - 1.0 * cm)
        canvas.setFont("Helvetica", 7.5)
        canvas.setFillColor(gris)
        canvas.drawString(1.5 * cm, 0.8 * cm, _txt(f"Compte rendu - {emp.get('name', '')} - {periode}").replace("&amp;", "&"))
        canvas.drawRightString(A4[0] - 1.5 * cm, 0.8 * cm, f"Page {_doc.page}")
        canvas.restoreState()

    doc.build(el, onFirstPage=pied, onLaterPages=pied)
    return buf.getvalue()
