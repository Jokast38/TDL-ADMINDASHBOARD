"""Feuille de présence CACES® de toute la session (demande du 2026-12-23,
modèle « feuille-presence-caces.pdf ») : A4 paysage, une colonne par
demi-journée de CHAQUE jour de la session (matin / après-midi), noms et
prénoms des candidats pré-remplis, formateur(s) et testeur(s) séparés dans
l'en-tête et dans deux lignes de signature en bas.

Plus de 5 jours : les jours continuent sur la page suivante. Plus de
candidats que de lignes : une page de plus, avec les mêmes jours.

Feuille remplie (2026-12-30) : les cases reçoivent la signature manuscrite
de l'émargement en ligne (image), « Présent » pour un émargement d'avant les
signatures en image, « ABS » pour une absence ; lignes FORMATEUR / TESTEUR
avec la signature enregistrée de chacun sur les demi-journées concernées."""
import io
from datetime import date
from typing import List, Optional, Tuple

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import cm
from reportlab.platypus import Image, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from xml.sax.saxutils import escape

from services.caces_attestation_pdf import LOGO

JOURS = ["LUNDI", "MARDI", "MERCREDI", "JEUDI", "VENDREDI", "SAMEDI", "DIMANCHE"]
JOURS_PAR_PAGE = 5
LIGNES_PAR_PAGE = 8
LIGNES_MIN = 6
GRIS = colors.HexColor("#f2f3f5")
BEIGE = colors.HexColor("#faf3e0")
TRAIT = colors.HexColor("#9ca3af")

_S = {
    "titre": ParagraphStyle("t", fontName="Helvetica-Bold", fontSize=17, leading=20),
    "sous": ParagraphStyle("s", fontName="Helvetica", fontSize=8.5, leading=11, textColor=colors.HexColor("#6b7280")),
    "info": ParagraphStyle("i", fontName="Helvetica", fontSize=8.5, leading=11),
    "th": ParagraphStyle("th", fontName="Helvetica-Bold", fontSize=8, leading=10, alignment=1),
    "thl": ParagraphStyle("thl", fontName="Helvetica-Bold", fontSize=8, leading=10),
    "nom": ParagraphStyle("n", fontName="Helvetica-Bold", fontSize=9, leading=11),
    "prenom": ParagraphStyle("p", fontName="Helvetica", fontSize=9, leading=11),
    "sig": ParagraphStyle("sg", fontName="Helvetica-Bold", fontSize=8.5, leading=10.5),
    "note": ParagraphStyle("no", fontName="Helvetica", fontSize=7.5, leading=10, textColor=colors.HexColor("#6b7280")),
}


def _hm(v: Optional[str], defaut: int) -> int:
    try:
        h, m = map(int, (v or "").split(":"))
        return h * 60 + m
    except ValueError:
        return defaut


def _court(minutes: int) -> str:
    h, m = divmod(minutes, 60)
    return f"{h}h{m:02d}" if m else f"{h}h"


def creneaux(heure_debut: Optional[str], heure_fin: Optional[str]) -> List[Tuple[str, str]]:
    """Matin / après-midi avec la pause 12h-13h (CACES : 8h – 12h, 13h – 16h)."""
    d, f = _hm(heure_debut, 8 * 60), _hm(heure_fin, 16 * 60)
    if d < 12 * 60 < 13 * 60 < f:
        return [("Matin", f"{_court(d)} – 12h"), ("Après-midi", f"13h – {_court(f)}")]
    return [("Journée", f"{_court(d)} – {_court(f)}")]


def _jour_label(iso: str) -> str:
    try:
        d = date.fromisoformat(iso[:10])
    except ValueError:
        return iso
    return f"{JOURS[d.weekday()]} {d:%d/%m}"


def _fr(iso: Optional[str]) -> str:
    return f"{iso[8:10]}/{iso[5:7]}/{iso[:4]}" if iso and len(iso) >= 10 else "....../....../.........."


def _p(texte: str, style: str) -> Paragraph:
    return Paragraph(escape(texte or ""), _S[style])


def _entete(info: dict) -> list:
    logo = Image(str(LOGO), width=1.5 * cm, height=1.5 * cm) if LOGO.exists() else ""
    titre = Table([[logo, [Paragraph("FEUILLE DE PRÉSENCE — FORMATION CACES®", _S["titre"]),
                           _p(f"TDL Formation · {info.get('telephone') or ''}".strip(" ·"), "sous")]]],
                  colWidths=[1.9 * cm, None])
    titre.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LEFTPADDING", (0, 0), (-1, -1), 0)]))
    recyclage = info.get("recyclage")
    coche = lambda oui: "<b>[X]</b>" if oui else "<b>[&nbsp;&nbsp;]</b>"  # noqa: E731
    b = lambda k, v: Paragraph(f"<b>{k} :</b> {escape(v) if v else '..............................'}", _S["info"])  # noqa: E731
    infos = Table([
        [Paragraph(f"<b>Formation :</b> CACES® R.489&nbsp;&nbsp;&nbsp;{coche(not recyclage)} Initial&nbsp;&nbsp;&nbsp;{coche(recyclage)} Recyclage", _S["info"]),
         b("Catégorie(s)", info.get("categories")), b("Lieu", info.get("lieu"))],
        [Paragraph(f"<b>Session du</b> {_fr(info.get('date_debut'))} <b>au</b> {_fr(info.get('date_fin'))}", _S["info"]),
         b("Formateur", ", ".join(info.get("formateurs") or [])), b("Testeur", ", ".join(info.get("testeurs") or []))],
    ], colWidths=[9.6 * cm, 8.4 * cm, None])
    infos.setStyle(TableStyle([("LEFTPADDING", (0, 0), (-1, -1), 0), ("VALIGN", (0, 0), (-1, -1), "TOP"),
                               ("BOTTOMPADDING", (0, 0), (-1, -1), 4)]))
    return [titre, Spacer(1, 0.3 * cm), infos, Spacer(1, 0.25 * cm)]


def _case(valeur, largeur: float, hauteur: float):
    """Contenu d'une case : image de signature (bytes), texte, ou vide."""
    if isinstance(valeur, (bytes, bytearray)) and valeur:
        try:
            return Image(io.BytesIO(bytes(valeur)), width=largeur - 0.25 * cm, height=hauteur - 0.2 * cm, kind="proportional")
        except Exception:
            return _p("Signé", "th")
    if isinstance(valeur, str) and valeur:
        style = ParagraphStyle("abs", parent=_S["th"], textColor=colors.HexColor("#b91c1c")) if valeur == "ABS" else _S["th"]
        return Paragraph(escape(valeur), style)
    return ""


def _tableau(jours: List[str], slots: List[Tuple[str, str]], lignes: list, info: dict, largeur: float,
             cases: Optional[dict] = None, equipe: Optional[dict] = None) -> Table:
    n = len(slots)
    cases, equipe = cases or {}, equipe or {}
    col_nom, col_prenom = 4.0 * cm, 3.4 * cm
    col_slot = (largeur - col_nom - col_prenom) / (len(jours) * n)
    nb_lignes = len(lignes)
    haut_ligne = 1.35 * cm if nb_lignes <= 6 else 1.1 * cm
    haut_sig = 1.4 * cm
    h1 = [_p("NOM", "thl"), _p("PRÉNOM", "thl")]
    h2 = ["", ""]
    for j in jours:
        h1 += [_p(_jour_label(j), "th")] + [""] * (n - 1)
        h2 += [Paragraph(f"{escape(t)}<br/>{escape(h)}", _S["th"]) for t, h in slots]
    data = [h1, h2]
    for ligne in lignes:
        nom, prenom = ligne[0], ligne[1]
        cle = ligne[2] if len(ligne) > 2 else None
        data.append([_p(nom, "nom"), _p(prenom, "prenom")]
                    + [_case(cases.get((cle, j, k)) if cle else None, col_slot, haut_ligne) for j in jours for k in range(n)])

    def signataire(role: str, noms: List[str]) -> list:
        txt = f"<b>{role}</b><br/><font size=7 color='#6b7280'>{escape(', '.join(noms)) if noms else 'Nom, prénom et signature'}</font>"
        sigs = equipe.get(role) or {}
        return [Paragraph(txt, _S["sig"]), ""] + [_case(sigs.get((j, k)), col_slot, haut_sig) for j in jours for k in range(n)]

    data.append(signataire("FORMATEUR", info.get("formateurs") or []))
    data.append(signataire("TESTEUR", info.get("testeurs") or []))
    t = Table(data, colWidths=[col_nom, col_prenom] + [col_slot] * (len(jours) * n),
              rowHeights=[0.75 * cm, 0.85 * cm] + [haut_ligne] * nb_lignes + [haut_sig, haut_sig])
    fin = 2 + nb_lignes
    style = [
        ("GRID", (0, 0), (-1, -1), 0.5, TRAIT),
        ("BACKGROUND", (0, 0), (-1, 1), GRIS),
        ("BACKGROUND", (0, fin), (-1, fin + 1), BEIGE),
        ("SPAN", (0, 0), (0, 1)), ("SPAN", (1, 0), (1, 1)),
        ("SPAN", (0, fin), (1, fin)), ("SPAN", (0, fin + 1), (1, fin + 1)),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("ALIGN", (2, 2), (-1, -1), "CENTER"),
        ("LINEABOVE", (0, fin), (-1, fin), 1.4, colors.black),
        ("LINEAFTER", (1, 0), (1, -1), 1.4, colors.black),
    ]
    for i in range(len(jours)):
        c = 2 + i * n
        if n > 1:
            style.append(("SPAN", (c, 0), (c + n - 1, 0)))
        style.append(("LINEAFTER", (c + n - 1, 0), (c + n - 1, -1), 1.4, colors.black))
    t.setStyle(TableStyle(style))
    return t


def feuille_presence_pdf(info: dict, jours: List[str], candidats: list,
                         heure_debut: Optional[str], heure_fin: Optional[str],
                         cases: Optional[dict] = None, equipe: Optional[dict] = None) -> bytes:
    """info : telephone, recyclage, categories, lieu, date_debut, date_fin,
    formateurs [noms], testeurs [noms]. candidats : [(NOM, Prénom)] ou
    [(NOM, Prénom, clé)]. cases : {(clé, jour, n° de créneau): bytes PNG |
    "Présent" | "ABS"}. equipe : {"FORMATEUR"|"TESTEUR": {(jour, n°): bytes}}."""
    buf = io.BytesIO()
    page = landscape(A4)
    marge = 1.1 * cm
    doc = SimpleDocTemplate(buf, pagesize=page, leftMargin=marge, rightMargin=marge, topMargin=0.9 * cm, bottomMargin=0.8 * cm,
                            title="Feuille de présence CACES", author="TDL Formation")
    slots = creneaux(heure_debut, heure_fin)
    paquets_jours = [jours[i:i + JOURS_PAR_PAGE] for i in range(0, len(jours), JOURS_PAR_PAGE)] or [[]]
    lignes = list(candidats)
    if len(lignes) < LIGNES_MIN:
        lignes += [("", "", None)] * (LIGNES_MIN - len(lignes))
    paquets_lignes = [lignes[i:i + LIGNES_PAR_PAGE] for i in range(0, len(lignes), LIGNES_PAR_PAGE)]
    story = []
    for pj in paquets_jours:
        for pl in paquets_lignes:
            if story:
                story.append(PageBreak())
            story += _entete(info)
            story.append(_tableau(pj, slots, pl, info, page[0] - 2 * marge, cases, equipe))
            story.append(Spacer(1, 0.25 * cm))
            story.append(_p("Chaque candidat signe à chaque demi-journée de présence. En cas d'absence, le formateur indique « ABS » "
                            "dans la case. Le testeur signe les demi-journées où il fait passer les tests. Feuille à conserver avec "
                            "le dossier de la session.", "note"))
    doc.build(story)
    return buf.getvalue()
