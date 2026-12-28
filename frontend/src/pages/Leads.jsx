import { useEffect, useMemo, useRef, useState } from "react";
import NomPrenomChamps, { NOM_PRENOM_VIDE, erreurNomPrenom, formaterNom, formaterPrenom, nomComplet, separerNom } from "@/components/NomPrenomChamps";
import MetaFormAnswers from "@/components/MetaFormAnswers";
import SessionInscrit from "@/components/SessionInscrit";
import ScheduleCallbackDialog from "@/components/ScheduleCallbackDialog";
import { TraiteParCell } from "@/components/SuiviProspect";
import SuiviEquipe from "@/components/SuiviEquipe";
import { useAuth } from "@/contexts/AuthContext";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLocation } from "react-router-dom";
import { api } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger
} from "@/components/ui/alert-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { formatDateFR, formatDateTimeFR } from "@/lib/dateFormat";
import {
  Plus, UploadSimple, FileXls, FileCode, MagnifyingGlass, Trash, Phone,
  EnvelopeSimple, PaperPlaneTilt, Warning, X, UsersThree, PencilSimple, GraduationCap,
  EnvelopeOpen, Eye, Megaphone, ArrowsClockwise, CalendarPlus, NotePencil, CreditCard, PhoneOutgoing, DownloadSimple,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { erreurTelephone } from "@/lib/telephone";
import { telechargerCsv, toutesLesPages } from "@/lib/exportCsv";
import BookAppointmentDialog from "@/components/BookAppointmentDialog";
import SendPaymentLinkDialog from "@/components/SendPaymentLinkDialog";
import SmsCampaignDialog from "@/components/SmsCampaignDialog";
import { canonicalizeInterest } from "@/lib/leadInterest";
import NotesLiees from "@/components/NotesLiees";
import TraiteParSelect from "@/components/TraiteParSelect";


// ─── Statuts ──────────────────────────────────────────────────────────────────
// Qualification unifiée (champ `statut`, voir services.lead_migration côté
// backend) — même vocabulaire et mêmes couleurs que Marketing.jsx (onglets
// Cosmosia/Meta, META_LEAD_QUALIF_COLORS), pour que le même prospect
// qualifié depuis n'importe laquelle des 3 pages s'affiche identiquement
// partout (demande du 2026-10-21 : avant ça, Leads.jsx lisait/écrivait un
// champ `status` legacy complètement déconnecté des deux autres pages).
const QUALIF_COLOR = {
  a_contacter: "bg-gray-100 text-gray-600",
  non_qualifie: "bg-gray-200 text-gray-500",
  en_cours_inscription: "bg-teal-100 text-teal-800",
  rdv_pris: "bg-indigo-100 text-indigo-700",
  pas_de_reponse: "bg-amber-100 text-amber-700",
  a_relancer: "bg-blue-100 text-blue-700",
  a_relancer_1_an: "bg-purple-100 text-purple-700",
  plus_interesse: "bg-red-100 text-red-700",
  inscrit: "bg-green-600 text-white",
  paye: "bg-emerald-700 text-white",
};

// ─── URLs TDL ─────────────────────────────────────────────────────────────────
const TDL_PHONE   = "01 80 90 72 49";
const TDL_SITE    = "https://tdl-formation.fr";
const TDL_CONTACT = "https://tdl-formation.fr/contact/";
const TDL_VTC     = "https://tdl-formation.fr/formation-continue-vtc/";
const TDL_CACES   = "https://tdl-formation.fr/formation-caces";
const TDL_LANDING_FIDELITE = "https://tdl-admindashboard.vercel.app/offre-fidelite";

// ─── Briques HTML emails ──────────────────────────────────────────────────────
const EMAIL_HEADER = `
<table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;padding:32px 0;font-family:Helvetica,Arial,sans-serif;">
  <tr><td align="center">
    <table width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;background-color:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.07);">
      <tr>
        <td align="center" style="background-color:#0a0a0a;padding:28px 24px;">
          <img src="https://www.tdl-formation.fr/logo-tdl.png" alt="TDL Formation" width="60" height="60" style="display:block;border-radius:8px;margin:0 auto 12px;" />
          <p style="margin:0;color:#d4af37;font-size:13px;letter-spacing:2px;text-transform:uppercase;font-weight:bold;">TDL Formation</p>
          <p style="margin:6px 0 0 0;color:#ffffff;font-size:12px;">TOP DRIVE LEARNING</p>
        </td>
      </tr>
      <tr><td style="height:4px;background-color:#d4af37;font-size:0;line-height:0;">&nbsp;</td></tr>
      <tr><td style="padding:36px 36px 8px 36px;">`;

const EMAIL_CTA = (label, url = TDL_SITE) => `
      </td></tr>
      <tr>
        <td align="center" style="padding:8px 36px 36px 36px;">
          <table cellpadding="0" cellspacing="0"><tr>
            <td style="border-radius:6px;background-color:#d4af37;">
              <a href="${url}" target="_blank"
                 style="display:inline-block;padding:15px 36px;font-size:15px;font-weight:bold;color:#0a0a0a;text-decoration:none;border-radius:6px;letter-spacing:0.3px;">
                ${label}
              </a>
            </td>
          </tr></table>
        </td>
      </tr>`;

const EMAIL_CONTACT_BAR = `
      <tr>
        <td style="padding:0 36px 32px 36px;">
          <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f8f8f8;border-radius:6px;border-left:3px solid #d4af37;">
            <tr><td style="padding:14px 18px;">
              <p style="margin:0;font-size:13px;color:#555555;">Vous préférez nous appeler directement ?</p>
              <p style="margin:4px 0 0 0;font-size:16px;font-weight:bold;color:#0a0a0a;">${TDL_PHONE}</p>
              <p style="margin:2px 0 0 0;font-size:11px;color:#999999;">Du lundi au vendredi, 9h – 18h</p>
            </td></tr>
          </table>
        </td>
      </tr>`;

const EMAIL_FOOTER = `
      <tr><td style="padding:0 36px;"><hr style="border:none;border-top:1px solid #eeeeee;" /></td></tr>
      <tr>
        <td style="padding:20px 36px 28px 36px;">
          <p style="margin:0;font-size:14px;color:#333333;">Cordialement,</p>
          <p style="margin:4px 0 0 0;font-size:14px;font-weight:bold;color:#0a0a0a;">L'équipe TDL Formation</p>
        </td>
      </tr>
      <tr>
        <td align="center" style="background-color:#0a0a0a;padding:20px 24px;">
          <p style="margin:0;font-size:11px;color:#888888;">TOP DRIVE LEARNING · 59 avenue Joffre, 93800 Épinay-sur-Seine</p>
          <p style="margin:6px 0 2px 0;font-size:11px;color:#888888;">${TDL_PHONE}</p>
          <p style="margin:0;font-size:11px;"><a href="${TDL_SITE}" style="color:#d4af37;text-decoration:none;">tdl-formation.fr</a></p>
        </td>
      </tr>
    </table>
  </td></tr>
</table>`;

const makeEmail = (body, ctaLabel, ctaUrl = TDL_SITE) =>
  EMAIL_HEADER + body + EMAIL_CTA(ctaLabel, ctaUrl) + EMAIL_CONTACT_BAR + EMAIL_FOOTER;

// Construit l'email de marque à partir d'un bouton optionnel (message personnalisé) —
// contrairement à makeEmail(), le bouton n'est ajouté que si texte + URL sont renseignés.
const makeCustomEmail = (bodyHtml, ctaLabel, ctaUrl) =>
  EMAIL_HEADER + bodyHtml + (ctaLabel?.trim() && ctaUrl?.trim() ? EMAIL_CTA(ctaLabel.trim(), ctaUrl.trim()) : "\n      </td></tr>") + EMAIL_CONTACT_BAR + EMAIL_FOOTER;

const escapeHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Même logique que services/email_template.py côté backend : un employé tape du texte
// simple (pas de balises), chaque ligne vide sépare un paragraphe.
const plainTextToHtml = (text) => {
  const paragraphs = (text || "").trim().split(/\n\s*\n/).filter((p) => p.trim());
  return paragraphs
    .map((p) => `<p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">${escapeHtml(p.trim()).replace(/\n/g, "<br>")}</p>`)
    .join("");
};

// ─── Templates de relance ─────────────────────────────────────────────────────
const TEMPLATES = {
  vtc_renouvellement: {
    label: "🚗 Renouvellement carte VTC",
    subject: "Renouvelez votre carte professionnelle VTC avec TDL Formation",
    body: makeEmail(
      `<p style="margin:0 0 18px 0;font-size:16px;color:#0a0a0a;">Bonjour <b>{{name}}</b>,</p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         Votre carte professionnelle <b>VTC</b> arrive bientôt à échéance. Sans renouvellement,
         vous ne pourrez plus exercer votre activité.
       </p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         TDL Formation vous propose une <b>formation de renouvellement rapide</b>, disponible
         en journée ou en soirée, dans nos centres d'Épinay-sur-Seine et Montataire.
       </p>
       <p style="margin:0 0 8px 0;font-size:15px;line-height:1.7;color:#333333;">
         Contactez-nous dès maintenant pour réserver votre place :
       </p>`,
      "Réserver ma formation VTC →",
      TDL_VTC
    ),
  },

  vtc_complet: {
    label: "🚗 Formation VTC complète",
    subject: "Obtenez votre carte VTC — Formation complète avec TDL Formation",
    body: makeEmail(
      `<p style="margin:0 0 18px 0;font-size:16px;color:#0a0a0a;">Bonjour <b>{{name}}</b>,</p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         Vous souhaitez devenir <b>chauffeur VTC</b> et exercer en toute légalité ?
         TDL Formation vous prépare à l'examen d'accès à la profession de conducteur
         de voiture de transport avec chauffeur.
       </p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         Notre programme couvre les <b>7 modules théoriques</b> (réglementation, gestion,
         sécurité routière, anglais…) et l'<b>épreuve pratique</b>, en cours du soir
         ou en journée selon votre disponibilité.
       </p>
       <p style="margin:0 0 8px 0;font-size:15px;line-height:1.7;color:#333333;">
         Intéressé(e) ? Consultez nos prochaines dates :
       </p>`,
      "Démarrer ma formation VTC →",
      TDL_VTC
    ),
  },

  passerelle_taxi: {
    label: "🚕 Formation Passerelle TAXI",
    subject: "Devenez chauffeur de taxi — Formation Passerelle avec TDL Formation",
    body: makeEmail(
      `<p style="margin:0 0 18px 0;font-size:16px;color:#0a0a0a;">Bonjour <b>{{name}}</b>,</p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         Vous êtes déjà titulaire d'une carte VTC et souhaitez élargir votre activité au
         transport de taxi ? La <b>formation Passerelle TAXI</b> est faite pour vous.
       </p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         En quelques jours de formation intensive, TDL Formation vous prépare efficacement
         aux épreuves théoriques et pratiques pour obtenir votre carte de chauffeur de taxi.
       </p>
       <p style="margin:0 0 8px 0;font-size:15px;line-height:1.7;color:#333333;">
         Nos sessions démarrent régulièrement — renseignez-vous vite :
       </p>`,
      "Voir les prochaines sessions →",
      TDL_CONTACT
    ),
  },

  taxi: {
    label: "🚕 Formation TAXI complète",
    subject: "Devenez chauffeur de taxi — Prochaines sessions disponibles",
    body: makeEmail(
      `<p style="margin:0 0 18px 0;font-size:16px;color:#0a0a0a;">Bonjour <b>{{name}}</b>,</p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         Vous souhaitez obtenir votre <b>carte professionnelle de chauffeur de taxi</b> ?
         TDL Formation vous accompagne de A à Z avec une préparation complète aux 7 modules
         théoriques et à l'épreuve pratique.
       </p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         Cours disponibles en <b>journée ou en soirée</b>, dans nos centres agréés
         d'Épinay-sur-Seine et Montataire.
       </p>
       <p style="margin:0 0 8px 0;font-size:15px;line-height:1.7;color:#333333;">
         Places limitées — réservez dès aujourd'hui :
       </p>`,
      "Découvrir la formation TAXI →",
      TDL_CONTACT
    ),
  },

  rattrapage_points: {
    label: "🔵 Stage récupération de points permis",
    subject: "Votre dernier stage date d'il y'a plus d'un an ?",
    body: makeEmail(
      `<p style="margin:0 0 18px 0;font-size:16px;color:#0a0a0a;">Bonjour <b>{{name}}</b>,</p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         Votre dernier stage de récupération de points date déjà de plus d'un an ?
       </p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         Si votre solde de points a diminué depuis, c'est le bon moment pour agir —
         avant d'attendre le prochain courrier, la prochaine infraction ou le risque d'invalidation.
       </p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         Bonne nouvelle : vous pouvez récupérer <b>jusqu'à 4 points</b> grâce à notre stage de
         sensibilisation à la sécurité routière, agréé par le Ministère de l'Intérieur.
       </p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         Et parce que vous nous avez déjà fait confiance, vous bénéficiez aujourd'hui de notre
         <b>tarif fidélité à 189&nbsp;€</b>.
       </p>
       <p style="margin:0 0 8px 0;font-size:15px;line-height:1.7;color:#333333;">
         La démarche est simple :
       </p>
       <table cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 20px 0;">
         <tr><td style="padding:4px 0;font-size:15px;color:#333333;">1. Vous choisissez une date disponible.</td></tr>
         <tr><td style="padding:4px 0;font-size:15px;color:#333333;">2. Vous réservez votre place en ligne.</td></tr>
         <tr><td style="padding:4px 0;font-size:15px;color:#333333;">3. Vous venez au stage pendant 2 jours.</td></tr>
       </table>
       <p style="margin:0 0 8px 0;font-size:15px;line-height:1.7;color:#333333;">
         Et vos points sont récupérés simplement, selon votre situation.
       </p>
       <p style="margin:0 0 8px 0;font-size:15px;line-height:1.7;color:#333333;">
         Ne laissez pas votre permis se fragiliser davantage — contactez-nous pour réserver un stage.
       </p>`,
      "Réserver mon stage à 189 € →",
      TDL_LANDING_FIDELITE
    ),
  },

  vtc_recuperation_points: {
    label: "🚗🔵 VTC — Récupération de points (fidélité)",
    subject: "Chauffeur professionnel : préservez votre permis",
    body: makeEmail(
      `<p style="margin:0 0 18px 0;font-size:16px;color:#0a0a0a;">Bonjour <b>{{name}}</b>,</p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         Vous avez déjà suivi votre formation chez TDL. Aujourd'hui, nous reprenons contact avec vous car,
         en tant que chauffeur professionnel, votre permis est bien plus qu'un simple document : c'est votre
         principal outil de travail.
       </p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         Parce que vous passez une grande partie de votre journée sur la route, préserver votre capital de
         points est essentiel pour continuer à exercer votre activité sereinement.
       </p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         Si votre solde de points a diminué, vous pouvez peut-être récupérer <b>jusqu'à 4 points</b> grâce à
         notre stage de sensibilisation à la sécurité routière, agréé par le Ministère de l'Intérieur.
       </p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         Et parce que vous avez déjà fait confiance à TDL, nous avons le plaisir de vous faire bénéficier de
         notre <b>tarif fidélité de 189&nbsp;€</b> pour votre prochain stage de récupération de points.
       </p>
       <p style="margin:0 0 8px 0;font-size:15px;line-height:1.7;color:#333333;">
         La démarche est simple :
       </p>
       <table cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 20px 0;">
         <tr><td style="padding:4px 0;font-size:15px;color:#333333;">✅ Choisissez une date disponible</td></tr>
         <tr><td style="padding:4px 0;font-size:15px;color:#333333;">✅ Demandez à être rappelé par notre équipe</td></tr>
         <tr><td style="padding:4px 0;font-size:15px;color:#333333;">✅ Effectuez votre stage en seulement 2 jours</td></tr>
         <tr><td style="padding:4px 0;font-size:15px;color:#333333;">✅ Récupérez jusqu'à 4 points, selon votre situation</td></tr>
       </table>
       <p style="margin:0 0 8px 0;font-size:15px;line-height:1.7;color:#333333;">
         Nos prochaines sessions sont disponibles à Épinay-sur-Seine tout au long de l'été.
       </p>`,
      "Découvrir les prochaines dates à 189 € →",
      TDL_LANDING_FIDELITE
    ),
  },

  // Modèles CACES (demande du 2026-11-26) : CACES R489 chariots, catégories
  // 1B, 3 et 5, sessions de 3 jours (examen le dernier jour), à Épinay.
  caces_r489: {
    label: "🏗️ Formation CACES R489 (chariots élévateurs)",
    subject: "Obtenez votre CACES® R489 chariots élévateurs en 3 jours",
    body: makeEmail(
      `<p style="margin:0 0 18px 0;font-size:16px;color:#0a0a0a;">Bonjour <b>{{name}}</b>,</p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         Vous souhaitez conduire un <b>chariot élévateur</b> en entreprise, en entrepôt ou sur une
         plateforme logistique ? Le <b>CACES® R489</b> est le certificat attendu par les employeurs.
       </p>
       <p style="margin:0 0 8px 0;font-size:15px;line-height:1.7;color:#333333;">
         TDL Formation vous prépare aux catégories suivantes :
       </p>
       <table cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 20px 0;">
         <tr><td style="padding:4px 0;font-size:15px;color:#333333;">✅ <b>Catégorie 1B</b> — transpalettes et gerbeurs à conducteur porté</td></tr>
         <tr><td style="padding:4px 0;font-size:15px;color:#333333;">✅ <b>Catégorie 3</b> — chariots élévateurs frontaux en porte-à-faux</td></tr>
         <tr><td style="padding:4px 0;font-size:15px;color:#333333;">✅ <b>Catégorie 5</b> — chariots élévateurs à mât rétractable</td></tr>
       </table>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         La session dure <b>3 jours</b> : théorie, pratique sur engins, puis examen passé
         le dernier jour, dans notre centre d'<b>Épinay-sur-Seine (93)</b>.
       </p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         <b>1 catégorie au choix : 790 €</b>. Ou <b>les 3 catégories (1B + 3 + 5) : 1 190 €</b>
         au lieu de 2 370 €, soit <b>1 180 € d'économie</b>. Avec les 3, vous pouvez conduire
         les chariots les plus utilisés en entrepôt : plus d'offres d'emploi accessibles.
       </p>
       <p style="margin:0 0 8px 0;font-size:15px;line-height:1.7;color:#333333;">
         Plusieurs financements sont possibles selon votre situation : employeur, OPCO,
         France Travail ou financement personnel. Réservez votre place :
       </p>`,
      "Découvrir la formation CACES →",
      TDL_CACES
    ),
  },

  caces_relance: {
    label: "🏗️ CACES — Relance prospect",
    subject: "Votre CACES® R489 : il reste des places sur nos prochaines sessions",
    body: makeEmail(
      `<p style="margin:0 0 18px 0;font-size:16px;color:#0a0a0a;">Bonjour <b>{{name}}</b>,</p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         Vous vous êtes intéressé(e) à notre formation <b>CACES® R489</b> et nous n'avons pas
         encore pu finaliser votre inscription.
       </p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         Nos sessions de 3 jours se remplissent vite : les groupes sont volontairement réduits
         pour que chacun ait le temps de pratiquer sur les engins avant l'examen.
       </p>
       <p style="margin:0 0 8px 0;font-size:15px;line-height:1.7;color:#333333;">
         Pour réserver, il suffit de nous indiquer :
       </p>
       <table cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 20px 0;">
         <tr><td style="padding:4px 0;font-size:15px;color:#333333;">1. La ou les catégories souhaitées (1B, 3 ou 5).</td></tr>
         <tr><td style="padding:4px 0;font-size:15px;color:#333333;">2. Vos dates de disponibilité.</td></tr>
         <tr><td style="padding:4px 0;font-size:15px;color:#333333;">3. Votre mode de financement (employeur, OPCO, France Travail ou personnel).</td></tr>
       </table>
       <p style="margin:0 0 8px 0;font-size:15px;line-height:1.7;color:#333333;">
         Répondez simplement à cet email ou appelez-nous, nous nous occupons du reste.
       </p>`,
      "Réserver ma session CACES →",
      TDL_CACES
    ),
  },

  caces_recyclage: {
    label: "🏗️ CACES — Recyclage (renouvellement 5 ans)",
    subject: "Votre CACES® arrive à échéance ? Pensez au recyclage",
    body: makeEmail(
      `<p style="margin:0 0 18px 0;font-size:16px;color:#0a0a0a;">Bonjour <b>{{name}}</b>,</p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         Le <b>CACES® R489</b> est valable <b>5 ans</b>. Une fois cette date passée, votre
         employeur ne peut plus vous autoriser à conduire les chariots concernés.
       </p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         TDL Formation organise des sessions de recyclage pour les catégories <b>1B, 3 et 5</b>,
         dans notre centre d'<b>Épinay-sur-Seine (93)</b>, avec l'examen le dernier jour de la session.
       </p>
       <p style="margin:0 0 8px 0;font-size:15px;line-height:1.7;color:#333333;">
         Anticipez l'échéance pour continuer à travailler sans interruption :
       </p>`,
      "Renouveler mon CACES →",
      TDL_CACES
    ),
  },

  ecsr: {
    label: "🎓 Formation ECSR (Moniteur auto-école)",
    subject: "Devenez moniteur d'auto-école — Titre Pro ECSR avec TDL Formation",
    body: makeEmail(
      `<p style="margin:0 0 18px 0;font-size:16px;color:#0a0a0a;">Bonjour <b>{{name}}</b>,</p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         Vous souhaitez enseigner la conduite et vous reconvertir dans l'enseignement
         de la sécurité routière ? TDL Formation propose la préparation au
         <b>Titre Professionnel ECSR</b> (Enseignant de la Conduite et de la Sécurité Routière).
       </p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         Une formation complète de <b>1 190 heures</b>, certifiée Qualiopi, qui vous ouvre
         les portes des auto-écoles, de l'entrepreneuriat ou de la formation professionnelle.
       </p>
       <p style="margin:0 0 8px 0;font-size:15px;line-height:1.7;color:#333333;">
         Renseignez-vous sur les prochaines sessions d'entrée :
       </p>`,
      "Être recontacté →",
      TDL_CONTACT
    ),
  },

  conseiller_vente: {
    label: "🏪 Titre Pro Conseiller de Vente",
    subject: "Obtenez votre Titre Professionnel Conseiller de Vente (Niveau 4)",
    body: makeEmail(
      `<p style="margin:0 0 18px 0;font-size:16px;color:#0a0a0a;">Bonjour <b>{{name}}</b>,</p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         TDL Formation propose la préparation au <b>Titre Professionnel Conseiller de Vente
         (RNCP37098 — Niveau 4)</b>, idéal pour valider vos compétences commerciales ou
         vous reconvertir dans la vente en magasin et en omnicanal.
       </p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         Formation disponible par <b>apprentissage</b>, finançable via votre CPF.
         Prochaine rentrée disponible — places limitées.
       </p>
       <p style="margin:0 0 8px 0;font-size:15px;line-height:1.7;color:#333333;">
         Contactez-nous pour vérifier votre éligibilité et réserver votre place :
       </p>`,
      "En savoir plus sur la formation →",
      TDL_CONTACT
    ),
  },

  relance_generique: {
    label: "📩 Relance générique (toutes formations)",
    subject: "TDL Formation — Des formations adaptées à votre projet",
    body: makeEmail(
      `<p style="margin:0 0 18px 0;font-size:16px;color:#0a0a0a;">Bonjour <b>{{name}}</b>,</p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         Nous vous contactons suite à votre intérêt pour nos formations.
         TDL Formation vous propose un large catalogue pour votre projet professionnel :
       </p>
       <table cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 20px 0;">
         <tr><td style="padding:6px 0;font-size:14px;color:#333333;">🚗 &nbsp;<b>Formation VTC</b> — journée ou soirée</td></tr>
         <tr><td style="padding:6px 0;font-size:14px;color:#333333;">🚕 &nbsp;<b>Formation TAXI</b> et Passerelle VTC → TAXI</td></tr>
         <tr><td style="padding:6px 0;font-size:14px;color:#333333;">🔵 &nbsp;<b>Stage récupération de points</b> permis (jusqu'à 4 pts)</td></tr>
         <tr><td style="padding:6px 0;font-size:14px;color:#333333;">🏗️ &nbsp;<b>CACES® R489</b> — chariots élévateurs (cat. 1B, 3, 5)</td></tr>
         <tr><td style="padding:6px 0;font-size:14px;color:#333333;">🎓 &nbsp;<b>Titre Pro ECSR</b> — Moniteur auto-école</td></tr>
         <tr><td style="padding:6px 0;font-size:14px;color:#333333;">🏪 &nbsp;<b>Titre Pro Conseiller de Vente</b> (Niveau 4, CPF)</td></tr>
       </table>
       <p style="margin:0 0 8px 0;font-size:15px;line-height:1.7;color:#333333;">
         Consultez notre site ou appelez-nous pour trouver la formation qui vous correspond :
       </p>`,
      "Voir toutes nos formations →",
      TDL_SITE
    ),
  },

  avis_google: {
    label: "⭐ Demande d'avis Google",
    subject: "Votre avis compte pour nous 🙏",
    // Le lien du bouton (TDL_SITE ci-dessous) est un simple repli tant que le vrai
    // lien "Laisser un avis Google" n'est pas encore chargé — voir l'effet
    // recalculant googleReviewUrl juste après le montage du composant, qui
    // régénère ce corps avec la vraie URL dès qu'elle est disponible.
    body: makeEmail(
      `<p style="margin:0 0 18px 0;font-size:16px;color:#0a0a0a;">Bonjour <b>{{name}}</b>,</p>
       <p style="margin:0 0 14px 0;font-size:15px;line-height:1.7;color:#333333;">
         Vous avez suivi une formation chez TDL Formation et nous vous en remercions !
         Votre expérience compte énormément pour nous, et pour les futurs stagiaires qui
         hésitent encore à nous faire confiance.
       </p>
       <p style="margin:0 0 8px 0;font-size:15px;line-height:1.7;color:#333333;">
         Auriez-vous 2 minutes pour laisser un avis Google sur votre expérience avec TDL Formation ?
       </p>`,
      "Laisser un avis Google ★★★★★",
      TDL_SITE
    ),
  },

  custom: {
    label: "✏️ Message personnalisé",
    subject: "",
    body: makeEmail(
      `<p style="margin:0 0 18px 0;font-size:16px;color:#0a0a0a;">Bonjour <b>{{name}}</b>,</p>
       <p style="margin:0 0 28px 0;font-size:15px;line-height:1.7;color:#333333;">[Votre message ici]</p>`,
      "Nous contacter →",
      TDL_CONTACT
    ),
  },
};

// ─── Formulaire vide ──────────────────────────────────────────────────────────
const RDV_TYPES = { physique: "au centre", appel: "appel", visio: "visio" };
const RDV_STATUTS = { fait: "fait", absent: "absent", annule: "annulé" };

// « RDV mar. 30/12 à 11:00 · au centre · avec Bouchra » sous les notes.
function ApercuRdv({ rdv, testid }) {
  const d = rdv.scheduled_at ? new Date(rdv.scheduled_at) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  const jour = d.toLocaleDateString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "Europe/Paris" });
  const heure = d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
  const passe = rdv.status !== "planifie" || d < new Date();
  const details = [RDV_TYPES[rdv.kind] || rdv.kind, rdv.location, rdv.commercial_name && `avec ${rdv.commercial_name}`,
    RDV_STATUTS[rdv.status]].filter(Boolean).join(" · ");
  return (
    <span className={`inline-flex items-center gap-1 w-fit font-medium ${passe ? "text-gray-400" : "text-indigo-700"}`}
      title={`Rendez-vous le ${jour} à ${heure}${details ? ` — ${details}` : ""}${rdv.formation_titre ? ` (${rdv.formation_titre})` : ""}`}
      data-testid={testid}>
      <CalendarPlus size={11} /> RDV {jour} à {heure}
      {details && <span className="font-normal text-gray-500 truncate max-w-[140px]"> · {details}</span>}
    </span>
  );
}

const emptyLead = { name: "", email: "", phone: "", interest: "", notes: "", tags: [] };

// ─── Composant principal ──────────────────────────────────────────────────────
// Onglet « Suivi de l'équipe » réservé aux responsables (demande du
// 2026-11-24) : classement des traitements de prospects par jour et
// rapprochement Meta / inscriptions sur place. La liste reste montée quand
// on change d'onglet (filtres conservés).
const ROLES_SUIVI_EQUIPE = ["admin", "responsable_commercial", "responsable_admission"];

export default function Leads() {
  const { user } = useAuth();
  // Retour depuis la page d'activité d'un employé : on revient sur le suivi.
  const retourSuivi = useLocation().state?.onglet === "suivi";
  const [onglet, setOnglet] = useState(retourSuivi ? "suivi" : "prospects");
  const [suiviVu, setSuiviVu] = useState(retourSuivi);
  if (!ROLES_SUIVI_EQUIPE.includes(user?.role)) return <LeadsList />;
  return (
    <div className="space-y-4">
      <Tabs value={onglet} onValueChange={(v) => { setOnglet(v); if (v === "suivi") setSuiviVu(true); }}>
        <TabsList>
          <TabsTrigger value="prospects" data-testid="leads-tab-prospects">Prospects</TabsTrigger>
          <TabsTrigger value="suivi" data-testid="leads-tab-suivi">Suivi de l'équipe</TabsTrigger>
        </TabsList>
      </Tabs>
      <div className={onglet === "prospects" ? "" : "hidden"}><LeadsList /></div>
      {suiviVu && <div className={onglet === "suivi" ? "" : "hidden"}><SuiviEquipe /></div>}
    </div>
  );
}

function LeadsList() {
  const location = useLocation();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);

  // Redirection depuis le bilan détaillé d'un employé (EmployeeAudit.jsx) —
  // pré-remplit la recherche avec l'email/nom du lead concerné.
  const [q, setQ] = useState(location.state?.prefillSearch || new URLSearchParams(location.search).get("q") || "");
  const [contactedFilter, setContactedFilter] = useState("all");
  const [callOnlyFilter, setCallOnlyFilter] = useState(false);
  const [interestFilter, setInterestFilter] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  // Autocomplétion : suggestions issues de TOUTE la base (pas seulement la
  // page affichée), indépendante de la recherche/pagination principale.
  const [suggestions, setSuggestions] = useState([]);
  const [searchFocused, setSearchFocused] = useState(false);

  const [selected, setSelected] = useState(new Set());

  // Lien réel "Laisser un avis Google" (construit côté backend à partir du Place ID
  // — voir routers/reviews.py), utilisé par le modèle "Demande d'avis Google".
  const [googleReviewUrl, setGoogleReviewUrl] = useState("");
  useEffect(() => {
    api.get("/reviews/google").then(({ data }) => setGoogleReviewUrl(data.write_review_url || data.url || "")).catch(() => {});
  }, []);

  const [addOpen, setAddOpen] = useState(false);
  const [newLead, setNewLead] = useState(emptyLead);
  const [tagInput, setTagInput] = useState("");

  const [importOpen, setImportOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [jsonText, setJsonText] = useState('[\n  { "name": "Jean Dupont", "email": "jean@mail.com", "phone": "0601020304" }\n]');

  const [relanceOpen, setRelanceOpen] = useState(false);
  const [templateKey, setTemplateKey] = useState("vtc_renouvellement");
  const [relanceSubject, setRelanceSubject] = useState(TEMPLATES.vtc_renouvellement.subject);
  const [relanceBody, setRelanceBody] = useState(TEMPLATES.vtc_renouvellement.body);
  const [customMessage, setCustomMessage] = useState("");
  const [customButtonText, setCustomButtonText] = useState("");
  const [customButtonUrl, setCustomButtonUrl] = useState("");
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState(null);
  const resetProgress = () => setProgress(null);

  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  // ── Campagne (broadcast) : envoi par catégorie d'intérêt, sur toute la base ──
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [broadcastAll, setBroadcastAll] = useState(false);
  const [broadcastInterests, setBroadcastInterests] = useState(new Set());
  const [broadcastTemplateKey, setBroadcastTemplateKey] = useState("relance_generique");
  const [broadcastSubject, setBroadcastSubject] = useState(TEMPLATES.relance_generique.subject);
  const [broadcastBody, setBroadcastBody] = useState(TEMPLATES.relance_generique.body);
  const [broadcastCustomMessage, setBroadcastCustomMessage] = useState("");
  const [broadcastCustomButtonText, setBroadcastCustomButtonText] = useState("");
  const [broadcastCustomButtonUrl, setBroadcastCustomButtonUrl] = useState("");

  // ── Relances automatiques (règles récurrentes) ────────────────────────────
  const [automationsOpen, setAutomationsOpen] = useState(false);
  const [automations, setAutomations] = useState([]);
  const [automationsLoading, setAutomationsLoading] = useState(false);
  const [automationFormOpen, setAutomationFormOpen] = useState(false);
  const [autoName, setAutoName] = useState("");
  const [autoTargetType, setAutoTargetType] = useState("interest");
  const [autoInterests, setAutoInterests] = useState(new Set());
  const [autoFrequencyDays, setAutoFrequencyDays] = useState(7);
  const [autoTemplateKey, setAutoTemplateKey] = useState("relance_generique");
  const [autoSubject, setAutoSubject] = useState(TEMPLATES.relance_generique.subject);
  const [autoBody, setAutoBody] = useState(TEMPLATES.relance_generique.body);
  const [autoCustomMessage, setAutoCustomMessage] = useState("");
  const [autoCustomButtonText, setAutoCustomButtonText] = useState("");
  const [autoCustomButtonUrl, setAutoCustomButtonUrl] = useState("");
  const [autoPreviewCount, setAutoPreviewCount] = useState(null);
  const [autoSaving, setAutoSaving] = useState(false);
  const [autoRunningId, setAutoRunningId] = useState(null);
  const [broadcastCount, setBroadcastCount] = useState(null);
  const [broadcastCountLoading, setBroadcastCountLoading] = useState(false);
  const [broadcasting, setBroadcasting] = useState(false);
  const [broadcastResult, setBroadcastResult] = useState(null);
  const [broadcastProgress, setBroadcastProgress] = useState(null);
  // Campagne mise en file côté serveur (backend services/email_campaigns.py) :
  // envoi étalé dans le plafond horaire, suivi ici tant que la fenêtre est ouverte.
  const [broadcastCampaign, setBroadcastCampaign] = useState(null);

  const [editOpen, setEditOpen] = useState(false);
  const [editLead, setEditLead] = useState(null);
  const [editForm, setEditForm] = useState(emptyLead);
  const [savingEdit, setSavingEdit] = useState(false);

  const [formations, setFormations] = useState([]);
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [enrollLead, setEnrollLead] = useState(null);
  const [enrollForm, setEnrollForm] = useState({ formation_id: "", ...NOM_PRENOM_VIDE, email: "", phone: "", notes: "" });
  const [enrolling, setEnrolling] = useState(false);
  const [bookTarget, setBookTarget] = useState(null);
  const [callbackTarget, setCallbackTarget] = useState(null);
  const [paymentLinkTarget, setPaymentLinkTarget] = useState(null);

  const [emailsOpen, setEmailsOpen] = useState(false);
  const [emailsLead, setEmailsLead] = useState(null);
  const [emailsList, setEmailsList] = useState([]);
  const [emailsLoading, setEmailsLoading] = useState(false);

  // Pagination serveur — la base compte plusieurs milliers de leads, tout
  // charger d'un coup rendait la page très lente. `total`/`pages` viennent
  // de la réponse paginée du backend.
  const PAGE_SIZE = 50;
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);

  // Intérêts distincts sur TOUTE la base (indépendant de la page affichée),
  // via un endpoint léger dédié plutôt que de déduire du seul lot chargé.
  const [allInterests, setAllInterests] = useState([]);
  const [villeOptions, setVilleOptions] = useState([]);
  const [villeFilter, setVilleFilter] = useState("all");
  // Vocabulaire de qualification unifié (voir QUALIF_COLOR) — mêmes options
  // que les onglets Cosmosia/Meta de Marketing.jsx.
  const [qualifOptions, setQualifOptions] = useState({});

  // Onglets par origine (Pub Meta / Cosmosia / Site public / Sur place /
  // Excel...) — réutilise le même regroupement serveur que CentreAppel.jsx
  // (GET /leads/origins + core.config.canonicalize_lead_origin), car il
  // existe des dizaines de valeurs brutes différentes de `source` (chaque
  // import Excel crée une valeur par onglet mensuel).
  const [origins, setOrigins] = useState([]);
  const [originFilter, setOriginFilter] = useState("all");
  // Réponse aux SMS de qualification (backend/services/sms_qualification.py).
  const [smsQualifFilter, setSmsQualifFilter] = useState("all");
  // Dernière personne qui a traité le prospect (colonne « Traité par »),
  // ou « aucun » = jamais traité — GET /leads/traitants (2026-12-16).
  const [traiteParFilter, setTraiteParFilter] = useState("all");
  const loadOrigins = () => api.get("/leads/origins").then(({ data }) => setOrigins(data || [])).catch(() => {});

  // Cartes KPI + CA potentiel (maquette fournie par l'équipe) — rechargées
  // à chaque changement du filtre ville, comme le reste du tableau.
  const [stats, setStats] = useState(null);
  useEffect(() => {
    const params = villeFilter !== "all" ? { ville: villeFilter } : {};
    api.get("/leads/stats", { params }).then(({ data }) => setStats(data)).catch(() => {});
  }, [villeFilter]);

  // Filtre qualification (cartes KPI + menu déroulant + raccourci "À
  // relancer") — sur le champ unifié `statut` (voir services.lead_migration
  // côté backend), la SEULE source de vérité partagée avec l'onglet
  // Cosmosia et l'onglet Meta depuis le 2026-10-21 (avant ça, Leads.jsx
  // filtrait sur un champ `status` legacy disjoint des deux autres pages).
  const [statutQuickFilter, setStatutQuickFilter] = useState("");
  // Menu « Qualification » : la qualification AFFICHÉE (rdv_pris,
  // pas_de_reponse...), traduite côté serveur (paramètre `qualification`,
  // voir services/lead_migration.filtre_qualification). Distinct des cartes
  // KPI, qui filtrent sur le statut unifié (2026-12-17).
  const [qualifFilter, setQualifFilter] = useState("all");

  // Rappel visuel des leads "à relancer" — popup animée à l'ouverture de la
  // page (une fois par session, pas à chaque re-render) plutôt qu'une
  // relance automatique envoyée toute seule (demande explicite : juste un
  // rappel visuel, pas d'automatisation d'envoi).
  const [relanceDueCount, setRelanceDueCount] = useState(0);
  const [showRelancePopup, setShowRelancePopup] = useState(false);

  // Numéro de séquence de requête — une réponse qui arrive après qu'une
  // requête plus récente a déjà été lancée (filtre changé, page changée) est
  // ignorée, même si le réseau la fait arriver en dernier ("race condition").
  const requestSeq = useRef(0);
  // Filtres en cours, partagés par la liste et l'export CSV.
  const filterParams = () => {
    const params = {};
    if (q) params.q = q;
    if (statutQuickFilter) params.statut = statutQuickFilter;
    if (qualifFilter !== "all") params.qualification = qualifFilter;
    if (contactedFilter !== "all") params.contacted = contactedFilter === "yes";
    if (callOnlyFilter) params.has_email = false;
    if (dateFrom) params.date_from = dateFrom;
    if (dateTo) params.date_to = dateTo;
    if (villeFilter !== "all") params.ville = villeFilter;
    if (originFilter !== "all") params.origin = originFilter;
    if (smsQualifFilter !== "all") params.sms_qualif = smsQualifFilter;
    if (traiteParFilter !== "all") params.traite_par = traiteParFilter;
    if (interestFilter !== "all") {
      // Le regroupement (VTC, Taxi, ...) est calculé côté client via
      // canonicalizeInterest() ; on envoie au backend les valeurs brutes
      // correspondantes pour filtrer sur TOUTE la base, pas juste la page.
      const rawValues = allInterests.filter((raw) => canonicalizeInterest(raw) === interestFilter);
      params.interest_in = (rawValues.length ? rawValues : [interestFilter]).join("|");
    }
    return params;
  };
  const [exporting, setExporting] = useState(false);
  const exportCsv = async () => {
    setExporting(true);
    try {
      const rows = await toutesLesPages("/leads", filterParams());
      telechargerCsv("prospects", rows, ["name", "email", "phone", "ville", "interest", "statut", "qualification", "source", "campaign", "contacted", "relance_count", "created_at"]);
      toast.success(`${rows.length} prospect(s) exporté(s)`);
    } catch {
      toast.error("Export impossible, réessayez");
    } finally {
      setExporting(false);
    }
  };
  const load = async (pageOverride) => {
    const myRequestId = ++requestSeq.current;
    setLoading(true);
    try {
      const params = { ...filterParams(), page: pageOverride ?? page, page_size: PAGE_SIZE };
      const { data } = await api.get("/leads", { params });
      if (myRequestId !== requestSeq.current) return; // réponse obsolète, une requête plus récente est déjà en cours
      setItems(data.items);
      setTotal(data.total);
      setPages(data.pages);
    } catch {
      if (myRequestId === requestSeq.current) toast.error("Erreur de chargement des leads");
    } finally {
      if (myRequestId === requestSeq.current) setLoading(false);
    }
  };

  useEffect(() => { load(); }, [page]); // eslint-disable-line react-hooks/exhaustive-deps
  // Un changement de filtre (statut/contacté/à appeler/intérêt/date) doit
  // revenir à la page 1 — un seul chemin de rechargement selon que la page
  // est déjà 1 ou non, pour ne jamais lancer deux requêtes concurrentes
  // (page actuelle + page 1) qui pouvaient se doubler et, selon l'ordre
  // d'arrivée des réponses réseau, laisser la pagination affichée figée sur
  // un total/nombre de pages obsolète (voir demande du 2026-10-19).
  const isFirstFilterRun = useRef(true);
  useEffect(() => {
    if (isFirstFilterRun.current) { isFirstFilterRun.current = false; return; }
    if (page === 1) load(1); else setPage(1);
  }, [statutQuickFilter, qualifFilter, contactedFilter, callOnlyFilter, interestFilter, villeFilter, originFilter, smsQualifFilter, traiteParFilter, dateFrom, dateTo]); // eslint-disable-line react-hooks/exhaustive-deps
  // Recherche texte : debounce, et retour à la page 1 (sinon "page 3" pourrait
  // se retrouver vide après une nouvelle recherche plus étroite).
  useEffect(() => {
    const t = setTimeout(() => { page === 1 ? load() : setPage(1); }, 350);
    return () => clearTimeout(t);
  }, [q]);
  // Autocomplétion : requête légère (8 résultats) sur toute la base, séparée
  // de la recherche principale — ne touche ni `items` ni la pagination.
  useEffect(() => {
    const needle = q.trim();
    if (needle.length < 2) { setSuggestions([]); return; }
    const t = setTimeout(() => {
      api.get("/leads", { params: { q: needle, page: 1, page_size: 8 } })
        .then(({ data }) => setSuggestions(data.items))
        .catch(() => {});
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    api.get("/leads/interests").then(({ data }) => setAllInterests(data)).catch(() => {});
    api.get("/leads/villes").then(({ data }) => setVilleOptions(data)).catch(() => {});
    api.get("/meta-lead-import/qualification-options").then(({ data }) => setQualifOptions(data)).catch(() => {});
    loadOrigins();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    api.get("/leads", { params: { statut: "a_relancer", page: 1, page_size: 1 } })
      .then(({ data }) => {
        setRelanceDueCount(data.total || 0);
        // Une seule popup par jour/session (sessionStorage) — sinon elle
        // réapparaîtrait à chaque navigation vers la page, ce qui userait
        // vite l'attention plutôt que de la capter.
        const alreadyShownToday = sessionStorage.getItem("leads_relance_popup_shown");
        if ((data.total || 0) > 0 && !alreadyShownToday) {
          setShowRelancePopup(true);
          sessionStorage.setItem("leads_relance_popup_shown", "1");
        }
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    api.get("/formations", { params: { active_only: true } })
      .then(({ data }) => setFormations(data))
      .catch(() => {});
  }, []);

  // Calculé sur TOUTE la base (via /leads/interests), pas seulement la page
  // affichée, pour que le menu de filtre reste complet quelle que soit la page.
  const uniqueInterests = useMemo(() => {
    const s = new Set(allInterests.map(canonicalizeInterest));
    const sorted = Array.from(s).filter((v) => v !== "Inconnus").sort();
    return s.has("Inconnus") ? [...sorted, "Inconnus"] : sorted;
  }, [allInterests]);

  // Le filtre par intérêt est désormais appliqué côté serveur (voir load(),
  // paramètre interest_in) pour porter sur toute la base et pas seulement la
  // page chargée. La recherche texte, elle, filtre en plus instantanément la
  // page déjà chargée (pas d'attente réseau), en parallèle de la recherche
  // serveur (debounced, sur toute la base) qui remplace `items` une fois
  // arrivée — les deux se combinent sans se marcher dessus.
  const filteredItems = useMemo(() => {
    let result = items;
    if (q.trim()) {
      const needle = q.trim().toLowerCase();
      result = result.filter((i) =>
        (i.name || "").toLowerCase().includes(needle) ||
        (i.email || "").toLowerCase().includes(needle) ||
        (i.phone || "").toLowerCase().includes(needle)
      );
    }
    return result;
  }, [items, interestFilter, q]);

  const toggleSelect = (id) =>
    setSelected((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const toggleSelectAll = () =>
    setSelected((prev) =>
      prev.size === filteredItems.length ? new Set() : new Set(filteredItems.map((i) => i.id))
    );

  const createLead = async () => {
    if (!newLead.name) return toast.error("Le nom est requis");
    try {
      await api.post("/leads", newLead);
      toast.success("Lead ajouté");
      setAddOpen(false);
      setNewLead(emptyLead);
      load();
    } catch (e) { toast.error(e.response?.data?.detail || "Erreur"); }
  };

  const addTagToNewLead = () => {
    if (!tagInput.trim()) return;
    setNewLead((p) => ({ ...p, tags: [...new Set([...p.tags, tagInput.trim()])] }));
    setTagInput("");
  };

  const updateLead = async (id, patch) => {
    try { await api.put(`/leads/${id}`, patch); load(); }
    catch (e) { toast.error(e.response?.data?.detail || "Erreur"); }
  };

  const removeTag = (lead, tag) =>
    updateLead(lead.id, { tags: (lead.tags || []).filter((t) => t !== tag) });

  const addTag = (lead) => {
    const tag = window.prompt("Nom du tag :");
    if (!tag) return;
    updateLead(lead.id, { tags: [...new Set([...(lead.tags || []), tag.trim()])] });
  };

  const deleteLead = async (id) => {
    try { await api.delete(`/leads/${id}`); toast.success("Lead supprimé"); load(); }
    catch { toast.error("Erreur"); }
  };

  const openEdit = (lead) => {
    setEditLead(lead);
    setEditForm({
      // `notes` n'est plus prérempli avec le texte existant : ce champ sert
      // désormais à SAISIR une nouvelle note (voir notes_history ci-dessous),
      // pas à réécrire l'historique complet à chaque sauvegarde.
      name: lead.name || "", email: lead.email || "", phone: lead.phone || "",
      interest: lead.interest || "", notes: "", tags: lead.tags || [],
    });
    setEditOpen(true);
  };

  const saveEdit = async () => {
    if (!editLead) return;
    if (!editForm.name.trim()) return toast.error("Le nom est requis");
    setSavingEdit(true);
    try {
      const payload = {
        name: editForm.name, email: editForm.email || null, phone: editForm.phone || null,
        interest: editForm.interest,
      };
      // N'envoyer `notes` que si une nouvelle note a été tapée — sinon le
      // backend la compare à l'ancienne valeur et considère (à tort) qu'une
      // note vide "change" le lead, poussant une entrée vide dans
      // notes_history à chaque simple modification de nom/email/téléphone.
      if (editForm.notes.trim()) payload.notes = editForm.notes.trim();
      await api.put(`/leads/${editLead.id}`, payload);
      toast.success("Lead mis à jour");
      setEditOpen(false);
      load();
    } catch (e) { toast.error(e.response?.data?.detail || "Erreur"); }
    finally { setSavingEdit(false); }
  };

  const openEnroll = (lead) => {
    setEnrollLead(lead);
    setEnrollForm({
      formation_id: formations[0]?.id || "",
      ...separerNom(lead.name, lead.prenom || lead.first_name, lead.nom || lead.last_name), email: lead.email || "", phone: lead.phone || "", notes: "",
    });
    setEnrollOpen(true);
  };

  const submitEnroll = async () => {
    if (!enrollForm.formation_id) return toast.error("Choisissez une formation");
    const errNomEnroll = erreurNomPrenom(enrollForm);
    if (errNomEnroll) return toast.error(errNomEnroll);
    if (!enrollForm.email.trim()) return toast.error("Un email est requis pour créer l'inscription");
    const errTel = erreurTelephone(enrollForm.phone);
    if (errTel) return toast.error(errTel);
    setEnrolling(true);
    try {
      await api.post("/inscriptions", {
        formation_id: enrollForm.formation_id,
        student_name: nomComplet(enrollForm),
        student_nom: formaterNom(enrollForm.nom),
        student_prenom: formaterPrenom(enrollForm.prenom),
        student_email: enrollForm.email,
        student_phone: enrollForm.phone || null,
        notes: enrollForm.notes,
      });
      toast.success("Inscription créée");
      if (enrollLead) updateLead(enrollLead.id, { status: "interesse" });
      setEnrollOpen(false);
    } catch (e) { toast.error(e.response?.data?.detail || "Erreur lors de l'inscription"); }
    finally { setEnrolling(false); }
  };

  const openEmailsHistory = async (lead) => {
    setEmailsLead(lead);
    setEmailsOpen(true);
    setEmailsLoading(true);
    try {
      const { data } = await api.get(`/leads/${lead.id}/emails`);
      setEmailsList(data);
    } catch {
      toast.error("Erreur de chargement de l'historique");
    } finally {
      setEmailsLoading(false);
    }
  };

  const bulkDelete = async () => {
    setBulkDeleting(true);
    try {
      const { data } = await api.post("/leads/bulk-delete", { lead_ids: Array.from(selected) });
      toast.success(`${data.deleted} lead(s) supprimé(s)`);
      setBulkDeleteOpen(false);
      setSelected(new Set());
      load();
    } catch (e) { toast.error(e.response?.data?.detail || "Erreur"); }
    finally { setBulkDeleting(false); }
  };

  const importXlsx = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    const fd = new FormData();
    fd.append("file", file);
    try {
      const { data } = await api.post("/leads/import/xlsx", fd, { headers: { "Content-Type": "multipart/form-data" } });
      toast.success(`${data.inserted} importé(s), ${data.skipped_duplicates} doublon(s) ignoré(s)`);
      setImportOpen(false);
      load();
    } catch (e) { toast.error(e.response?.data?.detail || "Erreur import Excel"); }
    finally { setImporting(false); e.target.value = ""; }
  };

  const importJson = async () => {
    let parsed;
    try { parsed = JSON.parse(jsonText); if (!Array.isArray(parsed)) throw new Error(); }
    catch { return toast.error("JSON invalide : doit être un tableau d'objets"); }
    setImporting(true);
    try {
      const { data } = await api.post("/leads/import/json", { leads: parsed });
      toast.success(`${data.inserted} importé(s), ${data.skipped_duplicates} doublon(s) ignoré(s)`);
      setImportOpen(false);
      load();
    } catch (e) { toast.error(e.response?.data?.detail || "Erreur import JSON"); }
    finally { setImporting(false); }
  };

  const importFromInscriptions = async () => {
    setImporting(true);
    try {
      const { data } = await api.post("/leads/import/from-inscriptions");
      toast.success(`${data.inserted} importé(s) depuis les inscriptions, ${data.skipped_duplicates} doublon(s)`);
      setImportOpen(false);
      load();
    } catch (e) { toast.error(e.response?.data?.detail || "Erreur"); }
    finally { setImporting(false); }
  };

  const applyTemplate = (key) => {
    setTemplateKey(key);
    if (key === "custom") {
      setRelanceSubject("");
      setCustomMessage("");
      setCustomButtonText("");
      setCustomButtonUrl("");
    } else {
      setRelanceSubject(TEMPLATES[key].subject);
      setRelanceBody(TEMPLATES[key].body);
    }
  };

  // Reconstruit le HTML de marque à la volée pendant que l'employé tape son
  // message personnalisé, pour que l'aperçu reste toujours à jour.
  useEffect(() => {
    if (templateKey !== "custom") return;
    setRelanceBody(makeCustomEmail(plainTextToHtml(customMessage), customButtonText, customButtonUrl));
  }, [templateKey, customMessage, customButtonText, customButtonUrl]);

  // Remplace le lien de repli (TDL_SITE) par le vrai lien "Laisser un avis Google"
  // dès qu'il est chargé, si ce modèle est sélectionné au moment où il arrive.
  useEffect(() => {
    if (templateKey !== "avis_google" || !googleReviewUrl) return;
    setRelanceBody((b) => b.replace(`href="${TDL_SITE}"`, `href="${googleReviewUrl}"`));
  }, [templateKey, googleReviewUrl]);

  const sendRelance = async () => {
    if (templateKey === "custom" && !customMessage.trim()) return toast.error("Le message est requis");
    if (!relanceSubject || !relanceBody) return toast.error("Sujet et message requis");
    const leadsToSend = filteredItems.filter((l) => selected.has(l.id));
    let sent = 0, skipped = 0, errors = 0;
    setSending(true);
    setProgress({ total: leadsToSend.length, sent: 0, skipped: 0, errors: 0, done: false });
    for (const lead of leadsToSend) {
      try {
        const { data } = await api.post("/leads/relance/single", {
          lead_id: lead.id, subject: relanceSubject, body: relanceBody,
          mark_contacted: true, add_tag: "relance_envoyee",
        });
        data.sent ? sent++ : skipped++;
      } catch { errors++; }
      setProgress({ total: leadsToSend.length, sent, skipped, errors, done: false });
    }
    setProgress({ total: leadsToSend.length, sent, skipped, errors, done: true });
    setSending(false);
    setSelected(new Set());
    load();
  };

  const selectedLeadsWithEmail = filteredItems.filter((l) => selected.has(l.id) && l.email);
  const selectedLeadsNoEmail   = filteredItems.filter((l) => selected.has(l.id) && !l.email);

  // ── Campagne (broadcast) ──────────────────────────────────────────────────
  const toggleBroadcastInterest = (label) =>
    setBroadcastInterests((prev) => {
      const n = new Set(prev);
      n.has(label) ? n.delete(label) : n.add(label);
      return n;
    });

  const applyBroadcastTemplate = (key) => {
    setBroadcastTemplateKey(key);
    if (key === "custom") {
      setBroadcastSubject("");
      setBroadcastCustomMessage("");
      setBroadcastCustomButtonText("");
      setBroadcastCustomButtonUrl("");
    } else {
      setBroadcastSubject(TEMPLATES[key].subject);
      setBroadcastBody(TEMPLATES[key].body);
    }
  };

  useEffect(() => {
    if (broadcastTemplateKey !== "custom") return;
    setBroadcastBody(makeCustomEmail(plainTextToHtml(broadcastCustomMessage), broadcastCustomButtonText, broadcastCustomButtonUrl));
  }, [broadcastTemplateKey, broadcastCustomMessage, broadcastCustomButtonText, broadcastCustomButtonUrl]);

  useEffect(() => {
    if (broadcastTemplateKey !== "avis_google" || !googleReviewUrl) return;
    setBroadcastBody((b) => b.replace(`href="${TDL_SITE}"`, `href="${googleReviewUrl}"`));
  }, [broadcastTemplateKey, googleReviewUrl]);

  // Valeurs brutes d'intérêt (regroupées côté serveur via "|") correspondant
  // aux catégories canoniques cochées — même logique que le filtre principal,
  // mais potentiellement sur plusieurs catégories à la fois.
  const broadcastInterestIn = useMemo(() => {
    if (broadcastAll || broadcastInterests.size === 0) return "";
    return allInterests.filter((raw) => broadcastInterests.has(canonicalizeInterest(raw))).join("|");
  }, [broadcastAll, broadcastInterests, allInterests]);

  useEffect(() => {
    if (!broadcastOpen) return;
    if (!broadcastAll && broadcastInterests.size === 0) { setBroadcastCount(0); return; }
    setBroadcastCountLoading(true);
    const params = { page_size: 1 };
    if (!broadcastAll && broadcastInterestIn) params.interest_in = broadcastInterestIn;
    api.get("/leads", { params })
      .then(({ data }) => setBroadcastCount(data.total))
      .catch(() => setBroadcastCount(null))
      .finally(() => setBroadcastCountLoading(false));
  }, [broadcastOpen, broadcastAll, broadcastInterestIn]);

  const resetBroadcast = () => {
    setBroadcastOpen(false);
    setBroadcastAll(false);
    setBroadcastInterests(new Set());
    setBroadcastResult(null);
    setBroadcastCount(null);
    setBroadcastProgress(null);
    setBroadcastCampaign(null);
  };

  // Campagne mise en file côté serveur (demande du 2026-11-12) : envoi étalé
  // en arrière-plan dans le plafond horaire du marketing, sans dépendre de
  // cet onglet (avant, la boucle tournait ici, email par email). La barre de
  // progression suit la campagne (effet ci-dessous).
  const sendBroadcast = async () => {
    if (broadcastTemplateKey === "custom" && !broadcastCustomMessage.trim()) return toast.error("Le message est requis");
    if (!broadcastSubject || !broadcastBody) return toast.error("Sujet et message requis");
    if (!broadcastAll && broadcastInterests.size === 0) return toast.error("Sélectionnez au moins un intérêt, ou \"Tous les leads\"");
    setBroadcasting(true);
    try {
      const { data } = await api.post("/leads/broadcast", {
        interest_in: broadcastAll ? undefined : broadcastInterestIn,
        subject: broadcastSubject, body: broadcastBody, mark_contacted: true, add_tag: "campagne_broadcast",
      });
      setBroadcastCampaign({ ...data.campaign, no_email: data.skipped_no_email, total_matched: data.total_matched });
      setBroadcastProgress({ total: data.campaign.total, sent: 0, skipped: 0, errors: 0, done: data.campaign.total === 0 });
      toast.success(`Campagne mise en file : ${data.campaign.total} email(s), envoyés progressivement en arrière-plan`);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors de l'envoi de la campagne");
    } finally {
      setBroadcasting(false);
    }
  };

  // Suivi de la campagne en file (rafraîchi toutes les 10 s).
  useEffect(() => {
    if (!broadcastCampaign?.id || broadcastProgress?.done) return;
    const t = setInterval(async () => {
      try {
        const { data: c } = await api.get(`/email/campagnes/${broadcastCampaign.id}`);
        const done = ["terminee", "annulee"].includes(c.status);
        setBroadcastProgress({ total: c.total, sent: c.sent, skipped: 0, errors: c.failed, done });
        if (done) {
          setBroadcastResult({ sent: c.sent, no_email: broadcastCampaign.no_email, send_failed: c.failed, total_matched: broadcastCampaign.total_matched });
          load();
        }
      } catch { /* nouvel essai au prochain tour */ }
    }, 10000);
    return () => clearInterval(t);
  }, [broadcastCampaign, broadcastProgress?.done]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Relances automatiques ──────────────────────────────────────────────────
  const loadAutomations = async () => {
    setAutomationsLoading(true);
    try {
      const { data } = await api.get("/leads/automations");
      setAutomations(data);
    } catch { toast.error("Erreur de chargement des relances automatiques"); }
    finally { setAutomationsLoading(false); }
  };

  const toggleAutoInterest = (label) =>
    setAutoInterests((prev) => { const n = new Set(prev); n.has(label) ? n.delete(label) : n.add(label); return n; });

  const applyAutoTemplate = (key) => {
    setAutoTemplateKey(key);
    if (key === "custom") {
      setAutoSubject("");
      setAutoCustomMessage("");
      setAutoCustomButtonText("");
      setAutoCustomButtonUrl("");
    } else {
      setAutoSubject(TEMPLATES[key].subject);
      setAutoBody(TEMPLATES[key].body);
    }
  };

  useEffect(() => {
    if (autoTemplateKey !== "custom") return;
    setAutoBody(makeCustomEmail(plainTextToHtml(autoCustomMessage), autoCustomButtonText, autoCustomButtonUrl));
  }, [autoTemplateKey, autoCustomMessage, autoCustomButtonText, autoCustomButtonUrl]);

  useEffect(() => {
    if (autoTemplateKey !== "avis_google" || !googleReviewUrl) return;
    setAutoBody((b) => b.replace(`href="${TDL_SITE}"`, `href="${googleReviewUrl}"`));
  }, [autoTemplateKey, googleReviewUrl]);

  // Valeurs brutes d'intérêt correspondant aux catégories cochées, même logique
  // que le filtre principal / la campagne — sur toute la base, pas la page affichée.
  const autoInterestIn = useMemo(() => {
    if (autoInterests.size === 0) return "";
    return allInterests.filter((raw) => autoInterests.has(canonicalizeInterest(raw))).join("|");
  }, [autoInterests, allInterests]);

  const autoSelectionIds = useMemo(() => Array.from(selected), [selected]);

  useEffect(() => {
    if (!automationFormOpen) return;
    const payload = autoTargetType === "selection"
      ? { target_type: "selection", lead_ids: autoSelectionIds }
      : { target_type: "interest", interest_in: autoInterestIn };
    api.post("/leads/automations/preview-count", payload)
      .then(({ data }) => setAutoPreviewCount(data))
      .catch(() => setAutoPreviewCount(null));
  }, [automationFormOpen, autoTargetType, autoInterestIn, autoSelectionIds]);

  const resetAutomationForm = () => {
    setAutomationFormOpen(false);
    setAutoName("");
    setAutoTargetType("interest");
    setAutoInterests(new Set());
    setAutoFrequencyDays(7);
    setAutoTemplateKey("relance_generique");
    setAutoSubject(TEMPLATES.relance_generique.subject);
    setAutoBody(TEMPLATES.relance_generique.body);
    setAutoCustomMessage("");
    setAutoCustomButtonText("");
    setAutoCustomButtonUrl("");
    setAutoPreviewCount(null);
  };

  const createAutomation = async () => {
    if (!autoName.trim()) return toast.error("Donnez un nom à cette règle");
    if (autoTargetType === "interest" && autoInterests.size === 0) return toast.error("Sélectionnez au moins un intérêt");
    if (autoTargetType === "selection" && autoSelectionIds.length === 0) return toast.error("Sélectionnez au moins un lead dans la liste avant de créer cette règle");
    if (autoTemplateKey === "custom" && !autoCustomMessage.trim()) return toast.error("Le message est requis");
    if (!autoSubject.trim() || !autoBody) return toast.error("Sujet et message requis");
    if (!autoFrequencyDays || autoFrequencyDays < 1) return toast.error("La fréquence doit être d'au moins 1 jour");
    setAutoSaving(true);
    try {
      await api.post("/leads/automations", {
        name: autoName.trim(),
        active: true,
        target_type: autoTargetType,
        interest_in: autoTargetType === "interest" ? autoInterestIn : null,
        lead_ids: autoTargetType === "selection" ? autoSelectionIds : null,
        frequency_days: Number(autoFrequencyDays),
        subject: autoSubject,
        body: autoBody,
        mark_contacted: true,
        add_tag: "relance_auto",
      });
      toast.success("Relance automatique créée");
      resetAutomationForm();
      loadAutomations();
    } catch (e) { toast.error(e.response?.data?.detail || "Erreur lors de la création"); }
    finally { setAutoSaving(false); }
  };

  const toggleAutomationActive = async (rule) => {
    try {
      await api.put(`/leads/automations/${rule.id}`, { active: !rule.active });
      loadAutomations();
    } catch { toast.error("Erreur"); }
  };

  const deleteAutomation = async (rule) => {
    if (!window.confirm(`Supprimer définitivement la règle "${rule.name}" ?`)) return;
    try {
      await api.delete(`/leads/automations/${rule.id}`);
      toast.success("Règle supprimée");
      loadAutomations();
    } catch { toast.error("Erreur"); }
  };

  const runAutomationNow = async (rule) => {
    setAutoRunningId(rule.id);
    try {
      const { data } = await api.post(`/leads/automations/${rule.id}/run-now`);
      toast.success(`${data.sent} email(s) envoyé(s) immédiatement`);
      loadAutomations();
    } catch (e) { toast.error(e.response?.data?.detail || "Erreur lors de l'envoi"); }
    finally { setAutoRunningId(null); }
  };

  return (
    <div className="space-y-6" data-testid="leads-page">

      {/* Rappel visuel — popup animée signalant des leads à relancer, à
          l'ouverture de la page (une fois/session). Purement informatif :
          aucune relance n'est envoyée automatiquement, c'est juste un
          rappel pour inciter l'agent à aller les traiter (onglet "À
          relancer" juste au-dessus du tableau). */}
      {showRelancePopup && (
        <div
          className="fixed bottom-6 right-6 z-50 w-80 bg-white border border-amber-300 shadow-xl rounded-lg p-4 animate-in slide-in-from-bottom-5 fade-in duration-300"
          data-testid="relance-popup"
        >
          <div className="flex items-start gap-3">
            <div className="h-9 w-9 rounded-full bg-amber-100 flex items-center justify-center shrink-0 animate-bounce">
              <Phone size={16} className="text-amber-600" />
            </div>
            <div className="flex-1">
              <p className="font-semibold text-sm">
                {relanceDueCount} lead{relanceDueCount > 1 ? "s" : ""} à relancer
              </p>
              <p className="text-xs text-gray-500 mt-0.5">
                Ces prospects attendent un nouveau contact — un petit coup de fil peut faire la différence.
              </p>
              <div className="flex gap-2 mt-3">
                <Button
                  size="sm"
                  className="h-7 text-xs bg-amber-500 hover:bg-amber-600 text-white"
                  onClick={() => { setStatutQuickFilter("a_relancer"); setQualifFilter("all"); setShowRelancePopup(false); }}
                >
                  Voir la liste
                </Button>
                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setShowRelancePopup(false)}>
                  Plus tard
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── En-tête ── */}
      <div className="flex items-end justify-between flex-wrap gap-4">
        <div>
          <p className="overline flex items-center gap-2"><UsersThree size={12} /> Prospection commerciale</p>
          <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight mt-1">Leads</h1>
          <p className="text-gray-500 mt-2">
            {filteredItems.length} lead(s) affiché(s) — page {page}/{pages} ({total} au total)
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={exportCsv} disabled={exporting || !total} data-testid="leads-export-csv">
            <DownloadSimple size={16} className="mr-1" /> {exporting ? "Export…" : `Exporter en CSV (${total})`}
          </Button>

          {/* Importer */}
          <Dialog open={importOpen} onOpenChange={setImportOpen}>
            <DialogTrigger asChild>
              <Button variant="outline"><UploadSimple size={16} className="mr-1" /> Importer</Button>
            </DialogTrigger>
            <DialogContent className="max-w-lg">
              <DialogHeader><DialogTitle>Importer des leads</DialogTitle></DialogHeader>
              <div className="space-y-5 mt-2">
                <div>
                  <p className="text-sm font-medium mb-1 flex items-center gap-1"><FileXls size={14} /> Fichier Excel (.xlsx)</p>
                  <p className="text-xs text-gray-500 mb-2">
                    Compatible avec les plannings TDL (MÉTIER / RESPONSABLE / PRÉNOM / NOM / @ / TEL)
                    et tout export générique (colonnes reconnues automatiquement).
                  </p>
                  <label className="inline-flex items-center gap-2 text-sm cursor-pointer px-4 py-2 border border-gray-300 rounded-md hover:bg-gray-50">
                    <UploadSimple size={14} /> Choisir un fichier .xlsx
                    <input type="file" accept=".xlsx,.xls" className="hidden" onChange={importXlsx} disabled={importing} />
                  </label>
                </div>
                <div>
                  <p className="text-sm font-medium mb-1 flex items-center gap-1"><FileCode size={14} /> JSON</p>
                  <Textarea rows={5} value={jsonText} onChange={(e) => setJsonText(e.target.value)} className="font-mono text-xs" />
                  <Button size="sm" onClick={importJson} disabled={importing} className="mt-2 bg-[#0a0a0a] text-white">
                    Importer ce JSON
                  </Button>
                </div>
                <div className="pt-3 border-t border-gray-200">
                  <p className="text-sm font-medium mb-1">Depuis les inscriptions existantes</p>
                  <p className="text-xs text-gray-500 mb-2">Importe les inscrits du dashboard comme leads, sans doublon.</p>
                  <Button size="sm" variant="outline" onClick={importFromInscriptions} disabled={importing}>
                    Importer depuis les inscriptions
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>

          {/* Nouveau lead */}
          <Dialog open={addOpen} onOpenChange={setAddOpen}>
            <DialogTrigger asChild>
              <Button className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white">
                <Plus size={16} className="mr-1" /> Nouveau lead
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader><DialogTitle>Nouveau lead</DialogTitle></DialogHeader>
              <div className="space-y-3 mt-2">
                <div>
                  <label className="text-sm font-medium">Nom</label>
                  <Input value={newLead.name} onChange={(e) => setNewLead({ ...newLead, name: e.target.value })} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-sm font-medium">Email</label>
                    <Input value={newLead.email} onChange={(e) => setNewLead({ ...newLead, email: e.target.value })} />
                  </div>
                  <div>
                    <label className="text-sm font-medium">Téléphone</label>
                    <Input value={newLead.phone} onChange={(e) => setNewLead({ ...newLead, phone: e.target.value })} />
                  </div>
                </div>
                <div>
                  <label className="text-sm font-medium">Intérêt / formation</label>
                  <Input value={newLead.interest} onChange={(e) => setNewLead({ ...newLead, interest: e.target.value })} placeholder="ex: VTC, TAXI, Stage récupération de points…" />
                </div>
                <div>
                  <label className="text-sm font-medium">Tags</label>
                  <div className="flex gap-2">
                    <Input
                      value={tagInput}
                      onChange={(e) => setTagInput(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addTagToNewLead())}
                      placeholder="Ajouter un tag puis Entrée"
                    />
                    <Button type="button" variant="outline" onClick={addTagToNewLead}>Ajouter</Button>
                  </div>
                  <div className="flex flex-wrap gap-1 mt-2">
                    {newLead.tags.map((t) => (
                      <Badge key={t} variant="outline" className="text-xs">
                        {t}
                        <button onClick={() => setNewLead((p) => ({ ...p, tags: p.tags.filter((x) => x !== t) }))} className="ml-1">
                          <X size={10} />
                        </button>
                      </Badge>
                    ))}
                  </div>
                </div>
              </div>
              <div className="flex justify-end gap-2 mt-4">
                <Button variant="outline" onClick={() => setAddOpen(false)}>Annuler</Button>
                <Button onClick={createLead} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white">Créer</Button>
              </div>
            </DialogContent>
          </Dialog>

          {/* Campagne (broadcast) par catégorie d'intérêt */}
          <Dialog open={broadcastOpen} onOpenChange={(v) => (v ? setBroadcastOpen(true) : resetBroadcast())}>
            <DialogTrigger asChild>
              <Button variant="outline" className="border-[#d4af37] text-[#d4af37] hover:bg-[#d4af37]/10 hover:text-[#d4af37]" data-testid="broadcast-btn">
                <Megaphone size={16} className="mr-1" /> Campagne
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-xl max-h-[85vh] overflow-y-auto" data-testid="broadcast-dialog">
              <DialogHeader><DialogTitle>Lancer une campagne par catégorie de leads</DialogTitle></DialogHeader>
              <div className="space-y-4 mt-2">
                {!broadcasting && !broadcastProgress?.done && (
                  <>
                    <div>
                      <label className="text-sm font-medium mb-2 block">Destinataires</label>
                      <label className="flex items-center gap-2 p-2.5 rounded-md border border-gray-200 hover:bg-gray-50 cursor-pointer mb-2">
                        <Checkbox checked={broadcastAll} onCheckedChange={(v) => setBroadcastAll(!!v)} data-testid="broadcast-all" />
                        <span className="text-sm font-medium">Tous les leads (aucun filtre d'intérêt)</span>
                      </label>
                      <div className={`grid grid-cols-2 sm:grid-cols-3 gap-2 ${broadcastAll ? "opacity-40 pointer-events-none" : ""}`}>
                        {uniqueInterests.map((label) => (
                          <label
                            key={label}
                            className="flex items-center gap-2 p-2 rounded-md border border-gray-200 hover:bg-gray-50 cursor-pointer text-sm"
                          >
                            <Checkbox
                              checked={broadcastInterests.has(label)}
                              onCheckedChange={() => toggleBroadcastInterest(label)}
                              data-testid={`broadcast-interest-${label}`}
                            />
                            {label}
                          </label>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 text-sm bg-gray-50 border border-gray-200 rounded-md p-3">
                      <UsersThree size={16} />
                      {broadcastCountLoading
                        ? "Calcul du nombre de destinataires..."
                        : broadcastCount === null
                          ? "—"
                          : `${broadcastCount} lead(s) correspondant(s)`}
                    </div>

                    <div>
                      <label className="text-sm font-medium">Modèle</label>
                      <Select value={broadcastTemplateKey} onValueChange={applyBroadcastTemplate}>
                        <SelectTrigger data-testid="broadcast-template"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {Object.entries(TEMPLATES).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <label className="text-sm font-medium">Sujet</label>
                      <Input value={broadcastSubject} onChange={(e) => setBroadcastSubject(e.target.value)} data-testid="broadcast-subject" placeholder="Objet de l'email" />
                    </div>

                    {broadcastTemplateKey === "custom" ? (
                      <>
                        <div>
                          <label className="text-sm font-medium">
                            Message — <code className="font-mono bg-gray-100 px-1 text-xs">{"{{name}}"}</code> sera remplacé par le nom du lead
                          </label>
                          <Textarea
                            rows={6}
                            value={broadcastCustomMessage}
                            onChange={(e) => setBroadcastCustomMessage(e.target.value)}
                            placeholder="Écrivez votre message ici, comme dans un email normal..."
                            data-testid="broadcast-body"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="text-sm font-medium">Bouton de redirection (optionnel)</label>
                            <Input value={broadcastCustomButtonText} onChange={(e) => setBroadcastCustomButtonText(e.target.value)} placeholder="Texte du bouton" />
                          </div>
                          <div>
                            <label className="text-sm font-medium invisible">URL</label>
                            <Input value={broadcastCustomButtonUrl} onChange={(e) => setBroadcastCustomButtonUrl(e.target.value)} placeholder="https://..." />
                          </div>
                        </div>
                      </>
                    ) : null}

                    <div>
                      <label className="text-sm font-medium mb-1 flex items-center gap-1"><Eye size={14} /> Aperçu de l'email</label>
                      <iframe
                        title="Aperçu de l'email de campagne"
                        srcDoc={broadcastBody.replaceAll("{{name}}", "Jean Dupont")}
                        sandbox=""
                        className="w-full h-72 border border-gray-200 rounded-md bg-white"
                      />
                    </div>
                  </>
                )}

                {/* Barre de progression pendant l'envoi */}
                {broadcastProgress && (
                  <div className="space-y-2" data-testid="broadcast-progress">
                    <div className="flex items-center justify-between text-xs text-gray-500">
                      <span>
                        {broadcastProgress.done
                          ? `Terminé — ${broadcastProgress.sent} envoyé(s)${broadcastProgress.skipped ? `, ${broadcastProgress.skipped} sans email` : ""}${broadcastProgress.errors ? `, ${broadcastProgress.errors} erreur(s)` : ""}`
                          : `Envoi progressif en arrière-plan… ${broadcastProgress.sent + broadcastProgress.skipped + broadcastProgress.errors} / ${broadcastProgress.total} (vous pouvez fermer cette fenêtre — suivi dans Paramètres → Email)`}
                      </span>
                      <span className="font-mono">
                        {Math.round(((broadcastProgress.sent + broadcastProgress.skipped + broadcastProgress.errors) / Math.max(broadcastProgress.total, 1)) * 100)}%
                      </span>
                    </div>
                    <div className="w-full bg-gray-100 rounded-full h-2.5 overflow-hidden">
                      <div
                        className="h-2.5 rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.round(((broadcastProgress.sent + broadcastProgress.skipped + broadcastProgress.errors) / Math.max(broadcastProgress.total, 1)) * 100)}%`,
                          backgroundColor: broadcastProgress.done ? (broadcastProgress.errors > 0 ? "#f59e0b" : "#16a34a") : "#d4af37",
                        }}
                      />
                    </div>
                    <div className="flex gap-4 text-xs">
                      <span className="text-green-700">✓ {broadcastProgress.sent} envoyé(s)</span>
                      {broadcastProgress.skipped > 0 && <span className="text-gray-500">↷ {broadcastProgress.skipped} ignoré(s)</span>}
                      {broadcastProgress.errors > 0 && <span className="text-red-600">✗ {broadcastProgress.errors} erreur(s)</span>}
                    </div>
                  </div>
                )}

                {broadcastResult && broadcastProgress?.done && (
                  <div className={`border rounded-md p-3 text-sm ${broadcastResult.sent > 0 ? "bg-green-50 border-green-200 text-green-900" : "bg-red-50 border-red-200 text-red-900"}`}>
                    {broadcastResult.sent > 0 ? "✓" : "✗"} {broadcastResult.sent} email(s) envoyé(s)
                    {broadcastResult.no_email > 0 && ` · ${broadcastResult.no_email} sans adresse email`}
                    {broadcastResult.send_failed > 0 && ` · ${broadcastResult.send_failed} échec(s) d'envoi`}
                    {" "}sur {broadcastResult.total_matched} lead(s) correspondant(s).
                    {broadcastResult.send_failed > 0 && (
                      <p className="mt-1 text-xs">
                        Des échecs d'envoi signalent souvent un problème SMTP/Resend (voir Paramètres &gt; Email) plutôt que des leads invalides.
                      </p>
                    )}
                  </div>
                )}
              </div>
              <div className="flex justify-end gap-2 mt-4">
                {broadcastProgress?.done ? (
                  <Button onClick={resetBroadcast} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white">Fermer</Button>
                ) : (
                  <>
                    <Button variant="outline" onClick={resetBroadcast} disabled={broadcasting}>Annuler</Button>
                    <Button
                      onClick={sendBroadcast}
                      disabled={broadcasting || !broadcastCount}
                      className="bg-[#d4af37] text-black hover:bg-[#b8941f]"
                      data-testid="broadcast-send"
                    >
                      {broadcasting ? "Envoi en cours…" : `Lancer la campagne (${broadcastCount ?? 0})`}
                    </Button>
                  </>
                )}
              </div>
            </DialogContent>
          </Dialog>

          {/* Relances automatiques (règles récurrentes) */}
          <Dialog open={automationsOpen} onOpenChange={(v) => { setAutomationsOpen(v); if (v) loadAutomations(); else resetAutomationForm(); }}>
            <DialogTrigger asChild>
              <Button variant="outline" className="border-[#0052CC] text-[#0052CC] hover:bg-[#0052CC]/10 hover:text-[#0052CC]" data-testid="automations-btn">
                <ArrowsClockwise size={16} className="mr-1" /> Relances automatiques
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-xl max-h-[85vh] overflow-y-auto" data-testid="automations-dialog">
              <DialogHeader><DialogTitle>Relances automatiques</DialogTitle></DialogHeader>

              {!automationFormOpen ? (
                <div className="space-y-3 mt-2">
                  <p className="text-sm text-gray-500">
                    Une règle relance automatiquement les leads ciblés tous les N jours depuis leur dernier contact,
                    jusqu'à ce qu'ils passent au statut "Intéressé" / "Pas intéressé" ou que vous désactiviez la règle.
                  </p>

                  <Button size="sm" onClick={() => setAutomationFormOpen(true)} className="bg-[#0a0a0a] text-white">
                    <Plus size={14} className="mr-1" /> Nouvelle règle
                  </Button>

                  {automationsLoading ? (
                    <p className="text-sm text-gray-400 py-6 text-center">Chargement...</p>
                  ) : automations.length === 0 ? (
                    <p className="text-sm text-gray-400 py-6 text-center">Aucune règle de relance automatique pour le moment.</p>
                  ) : (
                    <div className="space-y-2">
                      {automations.map((rule) => (
                        <Card key={rule.id} className="p-3 border border-gray-200 rounded-md shadow-none">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <p className="font-medium text-sm truncate">{rule.name}</p>
                                <Badge className={rule.active ? "bg-green-100 text-green-700 hover:bg-green-100" : "bg-gray-100 text-gray-500 hover:bg-gray-100"}>
                                  {rule.active ? "Active" : "En pause"}
                                </Badge>
                              </div>
                              <p className="text-xs text-gray-500 mt-1">
                                {rule.target_type === "selection"
                                  ? `${(rule.lead_ids || []).length} lead(s) sélectionné(s)`
                                  : (rule.interest_in ? rule.interest_in.split("|").join(", ") : "Tous intérêts")}
                                {" · "}Tous les {rule.frequency_days} jour(s)
                              </p>
                              <p className="text-[11px] text-gray-400 mt-0.5">
                                {rule.last_run_at
                                  ? `Dernier passage : ${formatDateTimeFR(rule.last_run_at)} — ${rule.last_run_sent || 0} envoyé(s)`
                                  : "Jamais encore exécutée"}
                              </p>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <label className="flex items-center gap-1 text-xs mr-1 cursor-pointer" title="Activer / mettre en pause">
                                <Checkbox checked={rule.active} onCheckedChange={() => toggleAutomationActive(rule)} />
                              </label>
                              <Button
                                size="icon" variant="ghost" title="Exécuter maintenant"
                                disabled={autoRunningId === rule.id}
                                onClick={() => runAutomationNow(rule)}
                              >
                                <PaperPlaneTilt size={14} />
                              </Button>
                              <Button size="icon" variant="ghost" title="Supprimer" onClick={() => deleteAutomation(rule)}>
                                <Trash size={14} className="text-red-600" />
                              </Button>
                            </div>
                          </div>
                        </Card>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3 mt-2">
                  <div>
                    <label className="text-sm font-medium">Nom de la règle</label>
                    <Input value={autoName} onChange={(e) => setAutoName(e.target.value)} placeholder="ex: Relance VTC non contactés" />
                  </div>

                  <div>
                    <label className="text-sm font-medium mb-1 block">Cible</label>
                    <div className="flex gap-2">
                      <Button
                        type="button" size="sm"
                        variant={autoTargetType === "interest" ? "default" : "outline"}
                        className={autoTargetType === "interest" ? "bg-[#0a0a0a] text-white" : ""}
                        onClick={() => setAutoTargetType("interest")}
                      >
                        Par intérêt
                      </Button>
                      <Button
                        type="button" size="sm"
                        variant={autoTargetType === "selection" ? "default" : "outline"}
                        className={autoTargetType === "selection" ? "bg-[#0a0a0a] text-white" : ""}
                        onClick={() => setAutoTargetType("selection")}
                      >
                        Sélection actuelle ({autoSelectionIds.length})
                      </Button>
                    </div>

                    {autoTargetType === "interest" ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mt-2">
                        {uniqueInterests.map((label) => (
                          <label key={label} className="flex items-center gap-2 p-2 rounded-md border border-gray-200 hover:bg-gray-50 cursor-pointer text-sm">
                            <Checkbox checked={autoInterests.has(label)} onCheckedChange={() => toggleAutoInterest(label)} />
                            {label}
                          </label>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-gray-500 mt-2">
                        Utilisera les {autoSelectionIds.length} lead(s) actuellement cochés dans la liste — figé au
                        moment de la création (ne suit pas les futures sélections).
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 text-sm bg-gray-50 border border-gray-200 rounded-md p-3">
                    <UsersThree size={16} />
                    {autoPreviewCount === null ? "—" : `${autoPreviewCount.with_email} / ${autoPreviewCount.total} lead(s) concerné(s) ont un email`}
                  </div>

                  <div>
                    <label className="text-sm font-medium mb-1 block">Fréquence de relance</label>
                    <div className="flex items-center gap-2">
                      <Input
                        type="number" min={1} value={autoFrequencyDays}
                        onChange={(e) => setAutoFrequencyDays(e.target.value)}
                        className="w-24"
                      />
                      <span className="text-sm text-gray-500">jour(s) depuis le dernier contact</span>
                    </div>
                    <div className="flex gap-1 mt-1.5">
                      {[3, 7, 15, 30].map((d) => (
                        <Button key={d} type="button" size="sm" variant="outline" className="text-xs h-7 px-2" onClick={() => setAutoFrequencyDays(d)}>
                          {d} j
                        </Button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="text-sm font-medium">Modèle</label>
                    <Select value={autoTemplateKey} onValueChange={applyAutoTemplate}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {Object.entries(TEMPLATES).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <label className="text-sm font-medium">Sujet</label>
                    <Input value={autoSubject} onChange={(e) => setAutoSubject(e.target.value)} placeholder="Objet de l'email" />
                  </div>

                  {autoTemplateKey === "custom" ? (
                    <>
                      <div>
                        <label className="text-sm font-medium">
                          Message — <code className="font-mono bg-gray-100 px-1 text-xs">{"{{name}}"}</code> sera remplacé par le nom du lead
                        </label>
                        <Textarea
                          rows={5}
                          value={autoCustomMessage}
                          onChange={(e) => setAutoCustomMessage(e.target.value)}
                          placeholder="Écrivez votre message ici, comme dans un email normal..."
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="text-sm font-medium">Bouton (optionnel)</label>
                          <Input value={autoCustomButtonText} onChange={(e) => setAutoCustomButtonText(e.target.value)} placeholder="Texte du bouton" />
                        </div>
                        <div>
                          <label className="text-sm font-medium invisible">URL</label>
                          <Input value={autoCustomButtonUrl} onChange={(e) => setAutoCustomButtonUrl(e.target.value)} placeholder="https://..." />
                        </div>
                      </div>
                    </>
                  ) : null}

                  <div>
                    <label className="text-sm font-medium mb-1 flex items-center gap-1"><Eye size={14} /> Aperçu de l'email</label>
                    <iframe
                      title="Aperçu de la relance automatique"
                      srcDoc={autoBody.replaceAll("{{name}}", "Jean Dupont")}
                      sandbox=""
                      className="w-full h-64 border border-gray-200 rounded-md bg-white"
                    />
                  </div>

                  <div className="flex justify-end gap-2 pt-2">
                    <Button variant="outline" onClick={resetAutomationForm} disabled={autoSaving}>Annuler</Button>
                    <Button onClick={createAutomation} disabled={autoSaving} className="bg-[#d4af37] text-black hover:bg-[#b8941f]">
                      {autoSaving ? "Création..." : "Créer la règle"}
                    </Button>
                  </div>
                </div>
              )}
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {/* ── Onglets d'origine (Pub Meta / Cosmosia / Site public / Sur
          place / Excel...) — même regroupement serveur que
          CentreAppel.jsx. ── */}
      <div className="flex items-center gap-1.5 flex-wrap" data-testid="leads-origin-tabs">
        <button
          onClick={() => setOriginFilter("all")}
          className={`px-3 py-1.5 rounded-full text-xs font-medium border ${originFilter === "all" ? "bg-[#0a0a0a] text-white border-[#0a0a0a]" : "bg-white text-gray-600 border-gray-200 hover:border-gray-400"}`}
        >
          Toutes origines
        </button>
        {origins.map((o) => (
          <button
            key={o.key}
            onClick={() => setOriginFilter(o.key)}
            className={`px-3 py-1.5 rounded-full text-xs font-medium border ${originFilter === o.key ? "bg-[#0a0a0a] text-white border-[#0a0a0a]" : "bg-white text-gray-600 border-gray-200 hover:border-gray-400"}`}
            data-testid={`leads-origin-${o.key}`}
          >
            {o.label} <span className="opacity-60">({o.count})</span>
          </button>
        ))}
        <TraiteParSelect value={traiteParFilter} onChange={setTraiteParFilter} className="h-8 w-auto ml-auto text-xs" testId="leads-traite-par" />
        <Select value={smsQualifFilter} onValueChange={setSmsQualifFilter}>
          <SelectTrigger className="h-8 w-auto text-xs" data-testid="leads-sms-qualif"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Réponse SMS : toutes</SelectItem>
            <SelectItem value="qualifie">Qualifiés par SMS — à rappeler</SelectItem>
            <SelectItem value="a_rappeler">Réponse libre — à rappeler</SelectItem>
            <SelectItem value="pas_interesse">Plus intéressés (SMS)</SelectItem>
            <SelectItem value="repondu">Ont répondu</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* ── Cartes KPI + CA potentiel ── */}
      {stats && (
        <div data-testid="leads-stats">
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            {stats.buckets.map((b) => (
              <Card
                key={b.statut}
                className={`p-4 cursor-pointer hover:border-gray-300 transition-colors ${statutQuickFilter === b.statut ? "border-gray-400 ring-1 ring-gray-300" : ""}`}
                onClick={() => { setQualifFilter("all"); setStatutQuickFilter((cur) => (cur === b.statut ? "" : b.statut)); }}
              >
                <p className="text-sm text-gray-500 flex items-center gap-1.5">
                  <span
                    className="h-2 w-2 rounded-full inline-block"
                    style={{
                      backgroundColor: { a_contacter: "#9ca3af", a_relancer: "#3b82f6", rendez_vous: "#f59e0b", en_cours_inscription: "#0f766e", inscrit: "#22c55e", paye: "#047857" }[b.statut],
                    }}
                  />
                  {b.label}
                </p>
                <p className="font-display text-2xl font-bold mt-1">{b.montant.toLocaleString("fr-FR")} €</p>
                <p className="text-xs text-gray-400 mt-0.5">
                  {b.count} {b.statut === "inscrit" ? (b.count > 1 ? "inscrits" : "inscrit") : b.statut === "paye" ? (b.count > 1 ? "clients payés" : "client payé") : (b.count > 1 ? "prospects" : "prospect")}
                </p>
              </Card>
            ))}
          </div>
          {stats.ca_potentiel > 0 && (
            <div className="mt-3 rounded-md bg-blue-50 border border-blue-100 px-4 py-2.5 flex items-center justify-between flex-wrap gap-2 text-sm">
              <p>
                <span className="font-semibold">{stats.ca_potentiel.toLocaleString("fr-FR")} €</span> de CA potentiel à travailler sur les leads non inscrits
              </p>
              {stats.grille_permis?.length > 0 && (
                <p className="text-gray-500">
                  {stats.grille_permis.map((g) => `${g.ville} : ${g.prix} €`).join(" · ")}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── Filtres ── */}
      <div className="flex flex-wrap gap-2 items-center">
        <div className="relative w-64">
          <MagnifyingGlass size={16} className="absolute left-3 top-3 text-gray-400" />
          <Input
            placeholder="Rechercher nom, email, tél..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onFocus={() => setSearchFocused(true)}
            onBlur={() => setTimeout(() => setSearchFocused(false), 150)}
            className="pl-9"
          />
          {searchFocused && q.trim().length >= 2 && suggestions.length > 0 && (
            <div className="absolute z-20 top-full mt-1 w-80 bg-white border border-gray-200 rounded-md shadow-lg overflow-hidden">
              <p className="text-[10px] uppercase tracking-wide text-gray-400 px-3 pt-2 pb-1">Dans toute la base</p>
              {suggestions.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onMouseDown={() => { setQ(s.email || s.phone || s.name); setSearchFocused(false); }}
                  className="w-full text-left px-3 py-2 hover:bg-gray-50 text-sm border-t border-gray-100 first:border-t-0"
                >
                  <p className="font-medium">{s.name}</p>
                  <p className="text-xs text-gray-500">{s.email || s.phone || "—"}</p>
                </button>
              ))}
            </div>
          )}
        </div>

        <Select value={qualifFilter} onValueChange={(v) => { setQualifFilter(v); if (v !== "all") setStatutQuickFilter(""); }}>
          <SelectTrigger className="w-44" data-testid="leads-qualif-filter"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Toutes qualifications</SelectItem>
            {Object.entries(qualifOptions).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
          </SelectContent>
        </Select>

        <Select value={contactedFilter} onValueChange={setContactedFilter}>
          <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Contacté ou non</SelectItem>
            <SelectItem value="yes">Déjà contacté</SelectItem>
            <SelectItem value="no">Pas encore contacté</SelectItem>
          </SelectContent>
        </Select>

        <Select value={interestFilter} onValueChange={setInterestFilter}>
          <SelectTrigger className="w-48"><SelectValue placeholder="Tous les intérêts" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tous les intérêts</SelectItem>
            {uniqueInterests.map((i) => <SelectItem key={i} value={i}>{i}</SelectItem>)}
          </SelectContent>
        </Select>

        <Select value={villeFilter} onValueChange={setVilleFilter}>
          <SelectTrigger className="w-44" data-testid="filter-ville"><SelectValue placeholder="Toutes les villes" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Toutes les villes</SelectItem>
            {villeOptions.map((v) => <SelectItem key={v} value={v}>{v}</SelectItem>)}
          </SelectContent>
        </Select>

        <button
          onClick={() => setCallOnlyFilter((v) => !v)}
          className={`text-xs px-3 py-2 rounded-md border inline-flex items-center gap-1 transition-colors
            ${callOnlyFilter ? "bg-amber-100 border-amber-300 text-amber-800" : "border-gray-300 hover:bg-gray-50"}`}
        >
          <Phone size={12} /> À appeler (sans email)
        </button>

        <div className="flex items-center gap-1.5">
          <Input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="w-36 text-xs"
            title="Créés à partir du"
            data-testid="lead-date-from"
          />
          <span className="text-gray-400 text-xs">→</span>
          <Input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="w-36 text-xs"
            title="Créés jusqu'au"
            data-testid="lead-date-to"
          />
          {(dateFrom || dateTo) && (
            <button
              onClick={() => { setDateFrom(""); setDateTo(""); }}
              className="text-xs text-gray-400 hover:text-gray-700"
              title="Réinitialiser les dates"
            >
              ✕
            </button>
          )}
        </div>

        {/* Actions groupées */}
        {selected.size > 0 && (
          <div className="ml-auto flex items-center gap-2">
            <Badge variant="outline">{selected.size} sélectionné(s)</Badge>

            {/* Suppression en masse */}
            <AlertDialog open={bulkDeleteOpen} onOpenChange={setBulkDeleteOpen}>
              <AlertDialogTrigger asChild>
                <Button size="sm" variant="outline" className="border-red-300 text-red-600 hover:bg-red-50">
                  <Trash size={14} className="mr-1" /> Supprimer
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Supprimer {selected.size} lead(s) ?</AlertDialogTitle>
                  <AlertDialogDescription>Cette action est irréversible.</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Annuler</AlertDialogCancel>
                  <AlertDialogAction onClick={bulkDelete} disabled={bulkDeleting} className="bg-red-600 hover:bg-red-700 text-white">
                    {bulkDeleting ? "Suppression..." : "Supprimer"}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>

            {/* Campagne SMS (passerelle personnelle, gratuite) */}
            <SmsCampaignDialog leadIds={Array.from(selected)} />

            {/* Relance */}
            <Dialog open={relanceOpen} onOpenChange={setRelanceOpen}>
              <DialogTrigger asChild>
                <Button size="sm" className="bg-[#d4af37] text-black hover:bg-[#b8941f]">
                  <PaperPlaneTilt size={14} className="mr-1" /> Envoyer une relance
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-xl max-h-[85vh] overflow-y-auto">
                <DialogHeader><DialogTitle>Envoyer un email de relance</DialogTitle></DialogHeader>
                <div className="space-y-3 mt-2">
                  <div className="flex items-center gap-2 text-sm bg-gray-50 border border-gray-200 rounded-md p-3">
                    <EnvelopeSimple size={16} /> {selectedLeadsWithEmail.length} destinataire(s) avec email
                    {selectedLeadsNoEmail.length > 0 && (
                      <span className="text-amber-700 flex items-center gap-1 ml-3">
                        <Warning size={14} weight="fill" /> {selectedLeadsNoEmail.length} ignoré(s) (sans email)
                      </span>
                    )}
                  </div>

                  {/* Barre de progression */}
                  {progress && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs text-gray-500">
                        <span>
                          {progress.done
                            ? `Terminé — ${progress.sent} envoyé(s)${progress.skipped ? `, ${progress.skipped} sans email` : ""}${progress.errors ? `, ${progress.errors} erreur(s)` : ""}`
                            : `Envoi en cours… ${progress.sent + progress.skipped + progress.errors} / ${progress.total}`}
                        </span>
                        <span className="font-mono">
                          {Math.round(((progress.sent + progress.skipped + progress.errors) / Math.max(progress.total, 1)) * 100)}%
                        </span>
                      </div>
                      <div className="w-full bg-gray-100 rounded-full h-2.5 overflow-hidden">
                        <div
                          className="h-2.5 rounded-full transition-all duration-300"
                          style={{
                            width: `${Math.round(((progress.sent + progress.skipped + progress.errors) / Math.max(progress.total, 1)) * 100)}%`,
                            backgroundColor: progress.done ? (progress.errors > 0 ? "#f59e0b" : "#16a34a") : "#d4af37",
                          }}
                        />
                      </div>
                      <div className="flex gap-4 text-xs">
                        <span className="text-green-700">✓ {progress.sent} envoyé(s)</span>
                        {progress.skipped > 0 && <span className="text-gray-500">↷ {progress.skipped} ignoré(s)</span>}
                        {progress.errors > 0 && <span className="text-red-600">✗ {progress.errors} erreur(s)</span>}
                      </div>
                    </div>
                  )}

                  {/* Formulaire masqué pendant l'envoi */}
                  {!sending && !progress?.done && (
                    <>
                      <div>
                        <label className="text-sm font-medium">Modèle</label>
                        <Select value={templateKey} onValueChange={applyTemplate}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {Object.entries(TEMPLATES).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      <div>
                        <label className="text-sm font-medium">Sujet</label>
                        <Input value={relanceSubject} onChange={(e) => setRelanceSubject(e.target.value)} placeholder="Objet de l'email" />
                      </div>

                      {templateKey === "custom" ? (
                        <>
                          <div>
                            <label className="text-sm font-medium">
                              Message — <code className="font-mono bg-gray-100 px-1 text-xs">{"{{name}}"}</code> sera remplacé par le nom du lead
                            </label>
                            <Textarea
                              rows={6}
                              value={customMessage}
                              onChange={(e) => setCustomMessage(e.target.value)}
                              placeholder="Écrivez votre message ici, comme dans un email normal..."
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="text-sm font-medium">Bouton de redirection (optionnel)</label>
                              <Input value={customButtonText} onChange={(e) => setCustomButtonText(e.target.value)} placeholder="Texte du bouton" />
                            </div>
                            <div>
                              <label className="text-sm font-medium invisible">URL</label>
                              <Input value={customButtonUrl} onChange={(e) => setCustomButtonUrl(e.target.value)} placeholder="https://..." />
                            </div>
                          </div>
                        </>
                      ) : null}

                      <div>
                        <label className="text-sm font-medium mb-1 flex items-center gap-1"><Eye size={14} /> Aperçu de l'email</label>
                        <iframe
                          title="Aperçu de l'email de relance"
                          srcDoc={relanceBody.replaceAll("{{name}}", selectedLeadsWithEmail[0]?.name || "Jean Dupont")}
                          sandbox=""
                          className="w-full h-72 border border-gray-200 rounded-md bg-white"
                        />
                      </div>
                    </>
                  )}
                </div>
                <div className="flex justify-end gap-2 mt-4">
                  {progress?.done ? (
                    <Button onClick={() => { setRelanceOpen(false); resetProgress(); }} className="bg-[#0a0a0a] text-white">Fermer</Button>
                  ) : (
                    <>
                      <Button variant="outline" onClick={() => { setRelanceOpen(false); resetProgress(); }} disabled={sending}>Annuler</Button>
                      <Button onClick={sendRelance} disabled={sending || selectedLeadsWithEmail.length === 0} className="bg-[#d4af37] text-black hover:bg-[#b8941f]">
                        {sending ? "Envoi en cours…" : `Envoyer (${selectedLeadsWithEmail.length})`}
                      </Button>
                    </>
                  )}
                </div>
              </DialogContent>
            </Dialog>
          </div>
        )}
      </div>

      {/* Onglets par formation d'intérêt — raccourci visuel au-dessus du
          tableau, en plus du menu déroulant déjà présent dans les filtres
          (les deux pilotent le même état `interestFilter`). */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1" data-testid="leads-interest-tabs">
        <button
          onClick={() => { setQualifFilter("all"); setStatutQuickFilter((cur) => (cur === "a_relancer" ? "" : "a_relancer")); }}
          className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors inline-flex items-center gap-1.5 ${statutQuickFilter === "a_relancer" ? "bg-amber-500 text-white" : "bg-amber-50 text-amber-700 hover:bg-amber-100"}`}
          data-testid="leads-tab-relance"
        >
          <Phone size={12} /> À relancer{relanceDueCount > 0 ? ` (${relanceDueCount})` : ""}
        </button>
        <div className="w-px h-5 bg-gray-200 mx-0.5" />
        <button
          onClick={() => setInterestFilter("all")}
          className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${interestFilter === "all" ? "bg-[#0a0a0a] text-white" : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}
        >
          Toutes formations
        </button>
        {uniqueInterests.map((i) => (
          <button
            key={i}
            onClick={() => setInterestFilter(i)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${interestFilter === i ? "bg-[#0a0a0a] text-white" : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}
            data-testid={`leads-interest-tab-${i}`}
          >
            {i}
          </button>
        ))}
      </div>

      {/* ── Tableau ── */}
      <Card className="overflow-hidden border border-gray-200 rounded-md shadow-none">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left border-b border-gray-200">
              <tr>
                <th className="py-3 px-4">
                  <input type="checkbox"
                    checked={filteredItems.length > 0 && selected.size === filteredItems.length}
                    onChange={toggleSelectAll} />
                </th>
                <th className="py-3 px-4 overline">Nom</th>
                <th className="py-3 px-4 overline">Contact</th>
                <th className="py-3 px-4 overline">Intérêt</th>
                <th className="py-3 px-4 overline">Réponses formulaire</th>
                <th className="py-3 px-4 overline">Tags</th>
                <th className="py-3 px-4 overline">Statut</th>
                <th className="py-3 px-4 overline">Traité par</th>
                <th className="py-3 px-4 overline">Suivi</th>
                <th className="py-3 px-4 overline">Date</th>
                <th className="py-3 px-4 overline text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredItems.map((l) => (
                <tr key={l.id} className="border-b border-gray-100 hover:bg-gray-50">
                  <td className="py-3 px-4">
                    <input type="checkbox" checked={selected.has(l.id)} onChange={() => toggleSelect(l.id)} />
                  </td>
                  <td className="py-3 px-4 font-medium">{l.name}</td>
                  <td className="py-3 px-4 text-xs">
                    {l.email && <p className="flex items-center gap-1"><EnvelopeSimple size={12} /> {l.email}</p>}
                    {l.phone && <p className="flex items-center gap-1 text-gray-500"><Phone size={12} /> {l.phone}</p>}
                  </td>
                  <td className="py-3 px-4 text-xs text-gray-600">
                    {l.interest || "—"}
                    {l.interest && (
                      <span className="block text-[10px] text-gray-400">{canonicalizeInterest(l.interest)}</span>
                    )}
                    {l.from_meta_ads && (
                      <Badge variant="outline" className="text-[10px] mt-1 bg-indigo-50 text-indigo-700 border-indigo-200">
                        Pub Meta
                      </Badge>
                    )}
                    {l.nouvel_interet && (
                      <Badge variant="outline" className="text-[10px] mt-1 ml-1 bg-amber-50 text-amber-800 border-amber-300"
                        title={(l.notes || "").split("\n")[0] || "Déjà venu(e) pour une autre campagne"}>
                        Nouvel intérêt
                      </Badge>
                    )}
                  </td>
                  <td className="py-3 px-4 align-top">
                    <MetaFormAnswers lead={l} compact />
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex flex-wrap gap-1 max-w-[180px]">
                      {(l.tags || []).map((t) => (
                        <Badge
                          key={t}
                          variant="outline"
                          onClick={() => removeTag(l, t)}
                          title="Cliquer pour retirer"
                          className={`text-[10px] cursor-pointer ${t === "a_appeler" ? "border-amber-400 text-amber-700 bg-amber-50" : ""}`}
                        >
                          {t === "a_appeler" && <Phone size={9} className="mr-1" />}{t} <X size={9} className="ml-1" />
                        </Badge>
                      ))}
                      <button onClick={() => addTag(l)} className="text-[10px] text-gray-400 hover:text-gray-700">+ tag</button>
                    </div>
                  </td>
                  <td className="py-3 px-4">
                    <Select value={l.qualification || "a_contacter"} onValueChange={(v) => updateLead(l.id, { qualification: v })}>
                      <SelectTrigger className={`h-7 text-xs w-32 border-0 ${QUALIF_COLOR[l.qualification] || ""}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(qualifOptions).map(([k, v]) => <SelectItem key={k} value={k} disabled={k === "inscrit"}>{k === "inscrit" ? `${v} (automatique)` : v}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <SessionInscrit qualification={l.qualification} session={l.session_inscription} testid={`lead-session-${l.id}`} />
                  </td>
                  <td className="py-3 px-4">
                    <TraiteParCell lead={l} fallbackName={l.qualified_by_name} />
                  </td>
                  <td className="py-3 px-4 text-xs">
                    <div className="flex flex-col gap-1">
                      <span
                        className="inline-flex items-center gap-1 text-gray-600 w-fit"
                        title={l.last_contacted_at ? `Dernière relance : ${formatDateTimeFR(l.last_contacted_at)}` : "Jamais relancé"}
                      >
                        <Phone size={11} className={l.relance_count ? "text-[#0052CC]" : "text-gray-300"} />
                        {l.relance_count || 0} relance{l.relance_count > 1 ? "s" : ""}
                      </span>
                      {l.notes && (
                        <span
                          className="inline-flex items-center gap-1 text-gray-400 truncate max-w-[140px]"
                          title={`${l.notes}${l.notes_updated_at ? ` — modifié le ${formatDateTimeFR(l.notes_updated_at)}${l.notes_updated_by_name ? ` par ${l.notes_updated_by_name}` : ""}` : ""}`}
                        >
                          <NotePencil size={11} /> {l.notes_updated_at ? formatDateTimeFR(l.notes_updated_at) : "note"}
                        </span>
                      )}
                      {/* Aperçu du rendez-vous quand la qualification est « RDV pris » (2026-12-28). */}
                      {l.rdv && (l.qualification === "rdv_pris" || l.statut === "rendez_vous") && <ApercuRdv rdv={l.rdv} testid={`lead-rdv-${l.id}`} />}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-xs text-gray-500 whitespace-nowrap">
                    {l.created_at ? formatDateFR(l.created_at) : "—"}
                  </td>
                  <td className="py-3 px-4 text-right">
                    <div className="flex justify-end items-center gap-1">
                      {l.email && (
                        <button
                          onClick={() => openEmailsHistory(l)}
                          className="p-1.5 text-gray-600 hover:bg-gray-100 rounded"
                          title="Historique des emails envoyés"
                        >
                          <EnvelopeOpen size={14} />
                        </button>
                      )}
                      <button
                        onClick={() => openEnroll(l)}
                        className="p-1.5 text-[#0a0a0a] hover:bg-gray-100 rounded"
                        title="Inscrire à une formation"
                      >
                        <GraduationCap size={14} />
                      </button>
                      <button
                        onClick={() => setBookTarget(l)}
                        className="p-1.5 text-[#0a0a0a] hover:bg-gray-100 rounded"
                        title="Prendre un rendez-vous"
                        data-testid={`book-appointment-${l.id}`}
                      >
                        <CalendarPlus size={14} />
                      </button>
                      <button
                        onClick={() => setCallbackTarget(l)}
                        className="p-1.5 text-[#0052CC] hover:bg-blue-50 rounded"
                        title="Planifier un rappel téléphonique"
                        data-testid={`schedule-callback-${l.id}`}
                      >
                        <PhoneOutgoing size={14} />
                      </button>
                      <button
                        onClick={() => setPaymentLinkTarget(l)}
                        className="p-1.5 text-[#0a0a0a] hover:bg-gray-100 rounded disabled:opacity-30"
                        disabled={!l.email}
                        title={l.email ? "Envoyer un lien de paiement" : "Email requis pour envoyer un lien de paiement"}
                        data-testid={`send-payment-link-${l.id}`}
                      >
                        <CreditCard size={14} />
                      </button>
                      <button
                        onClick={() => openEdit(l)}
                        className="p-1.5 text-gray-600 hover:bg-gray-100 rounded"
                        title="Modifier"
                      >
                        <PencilSimple size={14} />
                      </button>
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <button className="p-1.5 text-red-600 hover:bg-red-50 rounded" title="Supprimer">
                          <Trash size={14} />
                        </button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Supprimer ce lead ?</AlertDialogTitle>
                          <AlertDialogDescription>
                            <span className="font-semibold">{l.name}</span> sera définitivement supprimé.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Annuler</AlertDialogCancel>
                          <AlertDialogAction onClick={() => deleteLead(l.id)} className="bg-red-600 hover:bg-red-700 text-white">
                            Supprimer
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                    </div>
                  </td>
                </tr>
              ))}
              {!filteredItems.length && !loading && (
                <tr>
                  <td colSpan="11" className="py-12 text-center text-gray-400">
                    Aucun lead. Importez un fichier ou ajoutez-en un manuellement.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-gray-200">
            <Button
              variant="outline" size="sm"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Précédent
            </Button>
            <span className="text-sm text-gray-500">Page {page} / {pages}</span>
            <Button
              variant="outline" size="sm"
              disabled={page >= pages || loading}
              onClick={() => setPage((p) => Math.min(pages, p + 1))}
            >
              Suivant
            </Button>
          </div>
        )}
      </Card>

      {/* ── Modifier un lead ── */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Modifier le lead</DialogTitle></DialogHeader>
          <div className="space-y-3 mt-2">
            <div>
              <label className="text-sm font-medium">Nom</label>
              <Input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-sm font-medium">Email</label>
                <Input value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} />
              </div>
              <div>
                <label className="text-sm font-medium">Téléphone</label>
                <Input value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} />
              </div>
            </div>
            <div>
              <label className="text-sm font-medium">Intérêt / formation</label>
              <Input value={editForm.interest} onChange={(e) => setEditForm({ ...editForm, interest: e.target.value })} placeholder="ex: VTC, TAXI, Stage récupération de points…" />
            </div>
            <div>
              <label className="text-sm font-medium">Ajouter une note</label>
              <Textarea
                rows={2} value={editForm.notes}
                onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                placeholder="Écrire une nouvelle note — les précédentes restent visibles ci-dessous, rien n'est écrasé"
                data-testid="lead-edit-note-input"
              />
              {/* Toutes les notes de la personne (prospect, anciennes notes,
                  rendez-vous, inscriptions, rappels), la plus récente en
                  premier — components/NotesLiees.jsx (2026-12-16). */}
              {editLead?.id && (
                <NotesLiees url={`/leads/${editLead.id}/notes-liees`} refreshKey={editLead.updated_at} className="mt-2" />
              )}
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-4">
            <Button variant="outline" onClick={() => setEditOpen(false)} disabled={savingEdit}>Annuler</Button>
            <Button onClick={saveEdit} disabled={savingEdit} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white">
              {savingEdit ? "Enregistrement..." : "Enregistrer"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ── Inscrire à une formation ── */}
      <Dialog open={enrollOpen} onOpenChange={setEnrollOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Inscrire {enrollLead?.name} à une formation</DialogTitle></DialogHeader>
          <div className="space-y-3 mt-2">
            <div>
              <label className="text-sm font-medium">Formation</label>
              <Select value={enrollForm.formation_id} onValueChange={(v) => setEnrollForm({ ...enrollForm, formation_id: v })}>
                <SelectTrigger><SelectValue placeholder="Choisir une formation" /></SelectTrigger>
                <SelectContent>
                  {formations.map((f) => (
                    <SelectItem key={f.id} value={f.id}>{f.title}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <NomPrenomChamps form={enrollForm} onChange={(v) => setEnrollForm({ ...enrollForm, ...v })} testid="lead-enroll" />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-sm font-medium">Email <span className="text-red-500">*</span></label>
                <Input value={enrollForm.email} onChange={(e) => setEnrollForm({ ...enrollForm, email: e.target.value })} />
                <p className="text-xs text-gray-400 mt-1">Requis pour créer l'inscription et envoyer la confirmation.</p>
              </div>
              <div>
                <label className="text-sm font-medium">Téléphone <span className="text-red-500">*</span></label>
                <Input value={enrollForm.phone} onChange={(e) => setEnrollForm({ ...enrollForm, phone: e.target.value })} />
              </div>
            </div>
            <div>
              <label className="text-sm font-medium">Notes</label>
              <Textarea rows={2} value={enrollForm.notes} onChange={(e) => setEnrollForm({ ...enrollForm, notes: e.target.value })} />
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-4">
            <Button variant="outline" onClick={() => setEnrollOpen(false)} disabled={enrolling}>Annuler</Button>
            <Button onClick={submitEnroll} disabled={enrolling} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white">
              {enrolling ? "Inscription..." : "Inscrire"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ── Historique des emails envoyés (avec statut d'ouverture) ── */}
      <Dialog open={emailsOpen} onOpenChange={setEmailsOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Emails envoyés à {emailsLead?.name}</DialogTitle></DialogHeader>
          <div className="space-y-2 mt-2 max-h-96 overflow-y-auto">
            {emailsLoading && <p className="text-sm text-gray-400">Chargement...</p>}
            {!emailsLoading && emailsList.length === 0 && (
              <p className="text-sm text-gray-400">Aucun email envoyé à ce lead pour l'instant.</p>
            )}
            {emailsList.map((e) => (
              <div key={e.id} className="border border-gray-200 rounded-md p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{e.subject}</p>
                    <p className="text-xs text-gray-500">{formatDateTimeFR(e.created_at)}</p>
                  </div>
                  {e.opened ? (
                    <Badge className="bg-[#0B7238]/10 text-[#0B7238] hover:bg-[#0B7238]/10 shrink-0 flex items-center gap-1">
                      <Eye size={11} /> Ouvert{e.open_count > 1 ? ` (${e.open_count}x)` : ""}
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="text-gray-500 shrink-0">Non ouvert</Badge>
                  )}
                </div>
                {e.opened && e.opened_at && (
                  <p className="text-[11px] text-gray-400 mt-1">
                    Première ouverture : {formatDateTimeFR(e.opened_at)}
                  </p>
                )}
                {e.status !== "sent" && e.status !== "mocked" && (
                  <p className="text-[11px] text-red-500 mt-1">Échec d'envoi : {e.status}</p>
                )}
              </div>
            ))}
          </div>
          <p className="text-[11px] text-gray-400 pt-2 border-t border-gray-100">
            Le suivi d'ouverture repose sur un pixel invisible : certains clients mail (Gmail proxy, Apple Mail
            Privacy Protection, images bloquées par défaut...) peuvent fausser ce signal. À prendre comme indicateur,
            pas comme preuve absolue.
          </p>
          <div className="flex justify-end mt-2">
            <Button variant="outline" onClick={() => setEmailsOpen(false)}>Fermer</Button>
          </div>
        </DialogContent>
      </Dialog>

      <BookAppointmentDialog
        open={!!bookTarget}
        onOpenChange={(v) => !v && setBookTarget(null)}
        lead={bookTarget}
        onCreated={() => load()}
      />

      <ScheduleCallbackDialog
        open={!!callbackTarget}
        onOpenChange={(v) => !v && setCallbackTarget(null)}
        lead={callbackTarget}
        onCreated={() => load()}
      />

      <SendPaymentLinkDialog
        open={!!paymentLinkTarget}
        onOpenChange={(v) => !v && setPaymentLinkTarget(null)}
        lead={paymentLinkTarget}
      />
    </div>
  );
}