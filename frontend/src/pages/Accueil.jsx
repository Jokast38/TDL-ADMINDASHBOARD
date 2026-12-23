// Page d'accueil au design d'Ayoub (maquette accueil-tdl-formation.html du
// 22/12/2026), montée avec les composants des fiches formations : bandeau,
// en-tête, carte des centres, réservation et pied de page. Deux écarts voulus
// (Jokast, 23/12) : le logo Qualiopi officiel, mis au nouveau style, et
// l'ancien diaporama du hero à la place de la seule photo du chauffeur dans
// « Pourquoi choisir TDL Formation ? ». L'ancien accueil reste dans Landing.jsx.
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "@/lib/api";
import { setPageMeta, setJsonLd } from "@/lib/seo";
import { trackLead, newEventId, getFbCookies } from "@/lib/metaPixel";
import ChatWidget from "@/components/ChatWidget";
import HeroSlideshow from "@/components/HeroSlideshow";
import FicheBandeau from "@/components/fiche/FicheBandeau";
import FicheHeader from "@/components/fiche/FicheHeader";
import FicheFooter from "@/components/fiche/FicheFooter";
import FicheReseau from "@/components/fiche/FicheReseau";
import FicheCarte from "@/components/fiche/FicheCarte";
import FicheReservation from "@/components/fiche/FicheReservation";
import FicheIcone from "@/components/fiche/FicheIcone";
import { TEL, TEL_HREF } from "@/components/fiche/ficheConfig";
import { HOME_HERO_SLIDES, heroForCategory } from "@/constants/formationAssets";
import { DESSINS, VOITURE_JAUNE, VOITURE_NOIRE } from "@/components/accueil/accueilDessins";
import "@/styles/fiche-formation.css";
import "@/styles/accueil-tdl.css";

const SITE = "https://www.tdl-formation.fr";
const EMAIL = "contact@tdl-formation.fr";
const TITRE = "TDL Formation : VTC, Taxi, CACES, SSIAP, ECSR à Épinay et Creil";
const DESCRIPTION = "Centre certifié Qualiopi à Épinay-sur-Seine (93) et Creil (60) : VTC, Taxi, CACES, SSIAP, ECSR et récupération de points. Financement CPF, France Travail.";
const PHONE_RE = /^(0[1-9]\d{8}|\+33[1-9]\d{8})$/;
const IMG = "/tdl-image";

const Dessin = ({ nom, tint, className = "", style }) => (
  <span className={`hp-scene ${className}`} style={{ "--tint": tint, ...style }} dangerouslySetInnerHTML={{ __html: DESSINS[nom] }} />
);
const Fleche = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
);
const Chaussee = ({ sombre }) => (
  <div className={`hp-road${sombre ? " hp-road--dark" : ""}`} aria-hidden="true" dangerouslySetInnerHTML={{ __html: sombre ? VOITURE_NOIRE : VOITURE_JAUNE }} />
);

const SPECIALITES = [
  { nom: "vtc", tint: "#DCEBF7", href: "/formations/formation-vtc", titre: "VTC / Taxi", texte: "Examen, carte professionnelle et passerelles" },
  { nom: "caces", tint: "#FFE9B8", href: "/formations/caces-r489-cat-3-chariot-elevateur", titre: "CACES", texte: "Chariots élévateurs R489 et engins de chantier R482" },
  { nom: "points", tint: "#DDF0E2", href: "/formations/recuperation-points-de-permis", titre: "Récupération de points", texte: "Stage agréé de 2 jours" },
  { nom: "ssiap", tint: "#FBDDD3", href: "/formations/ssiap-1-agent-de-securite-incendie", titre: "SSIAP 1, 2 et 3", texte: "Agent, chef d'équipe et chef de service incendie" },
  { nom: "ecsr", tint: "#E4DEF6", href: "/formations/ecsr-enseignant-de-la-conduite-et-de-la-securite-routiere", titre: "ECSR", texte: "Devenir moniteur d'auto-école" },
  { nom: "auto", tint: "#D6EFEF", href: "/contact", titre: "Auto-école", texte: "Permis B, avec suivi du dossier ANTS" },
  { nom: "vente", tint: "#FBE0EA", href: "/formations/titre-professionnel-conseiller-de-vente", titre: "Conseiller de vente", texte: "Titre professionnel en alternance" },
];

// Le prix affiché suit la base quand la formation y a un prix unique.
const CARTES = [
  { slug: "formation-vtc", tag: "VTC / Taxi", titre: "Formation VTC", texte: "50 heures pour préparer l'examen et obtenir votre carte professionnelle VTC.", prix: "1 650 €", img: `${IMG}/formation-conduite-taxi-vtc-tdl-Grande.jpeg` },
  { slug: "formation-taxi-initiale", tag: "VTC / Taxi", titre: "Formation Taxi initiale", texte: "66 heures de préparation à l'examen de conducteur de taxi, théorie et pratique.", prix: "1 490 €", img: `${IMG}/formation-taxi-paris-circulation-tdl-Grande.jpeg` },
  { slug: "caces-r489-cat-3-chariot-elevateur", tag: "CACES", titre: "CACES R489", texte: "Chariots élévateurs : une catégorie à 790 €, ou le pack 1B + 3 + 5 à 1 190 €.", prix: "dès 790 €", fixe: true, img: heroForCategory("CACES") },
  { slug: "ssiap-1-agent-de-securite-incendie", tag: "SSIAP", titre: "SSIAP 1 – Agent de sécurité incendie", texte: "Formation initiale de 67 heures, suivie de l'examen.", prix: "980 €", img: heroForCategory("SSIAP") },
  { slug: "ecsr-enseignant-de-la-conduite-et-de-la-securite-routiere", tag: "ECSR", titre: "ECSR – Moniteur auto-école", texte: "Titre professionnel de niveau 5 (Bac+2) : 910 h en centre et 280 h de stage.", prix: "6 990 €", img: heroForCategory("ECSR") },
  { slug: "recuperation-points-de-permis", tag: "Permis", titre: "Récupération de points", texte: "Stage agréé de 2 jours pour récupérer jusqu'à 4 points.", prix: "200 €", img: heroForCategory("PERMIS") },
];

const TARIFS = [
  { slug: "formation-vtc", ton: "dark", nom: "Formation VTC", sous: "Théorie + pratique", duree: "50 h", format: "Présentiel", cpf: "Éligible", qui: "Futurs chauffeurs VTC", prix: "1 650 €" },
  { slug: "formation-vtc-en-ligne", ton: "stone", nom: "VTC en ligne", sous: "Silver, Gold ou Platinum", duree: "50 h", format: "En ligne", cpf: "Éligible", qui: "À votre rythme", prix: "dès 199 €" },
  { slug: "formation-taxi-initiale", ton: "gold", nom: "Taxi initiale", sous: "Théorie + pratique", duree: "66 h", format: "Présentiel", cpf: "Éligible", qui: "Futurs chauffeurs de taxi", prix: "1 490 €" },
  { slug: "formation-passerelle-vtc-vers-taxi", ton: "stone", nom: "Passerelle", sous: "VTC → Taxi", duree: "14 h", format: "Présentiel", cpf: "—", qui: "Titulaires de la carte VTC", prix: "790 €" },
  { slug: "formation-continue-vtc", ton: "dark", nom: "Formation continue", sous: "VTC ou Taxi", duree: "14 h", format: "Présentiel", cpf: "—", qui: "Tous les 5 ans", prix: "200 €" },
  { slug: "caces-r489-cat-3-chariot-elevateur", ton: "gold", nom: "Pack CACES R489", sous: "1B + 3 + 5 · au lieu de 2 370 €", duree: "21 h", format: "Présentiel", cpf: "Éligible", qui: "Caristes", prix: "1 190 €" },
  { slug: "caces-r482-engins-de-chantier", ton: "stone", nom: "CACES R482", sous: "Engins de chantier", duree: "35 h", format: "Présentiel", cpf: "Éligible", qui: "BTP et travaux publics", prix: "850 €" },
  { slug: "ssiap-1-agent-de-securite-incendie", ton: "dark", nom: "SSIAP 1", sous: "Agent de sécurité incendie", duree: "67 h", format: "Présentiel", cpf: "Éligible", qui: "Sécurité en ERP et IGH", prix: "980 €" },
  { slug: "ecsr-enseignant-de-la-conduite-et-de-la-securite-routiere", ton: "gold", nom: "Titre ECSR", sous: "Moniteur auto-école", duree: "1 190 h", format: "Centre + stage", cpf: "Éligible", qui: "Futurs moniteurs", prix: "6 990 €" },
  { slug: "recuperation-points-de-permis", ton: "stone", nom: "Récupération de points", sous: "Stage volontaire ou 48N", duree: "2 jours", format: "Présentiel", cpf: "—", qui: "Tous permis", prix: "200 €" },
];
const COLONNES = [["duree", "Durée"], ["format", "Format"], ["cpf", "CPF"], ["qui", "Pour qui"]];

const STATS = [
  { v: 97, tint: "#DCEBF7", texte: "Réussite à l'examen VTC" },
  { v: 92, tint: "#FFE9B8", texte: "Réussite à l'examen Taxi" },
  { v: 95, tint: "#FBDDD3", texte: "Réussite à l'examen SSIAP" },
  { v: 98, tint: "#DDF0E2", texte: "Stagiaires satisfaits" },
];

const ETAPES = [
  { nom: "choisir", tint: "#DCEBF7", court: "Choisir", sous: "La bonne formation", titre: "Choisir sa formation", texte: `Parcourez les formations en ligne ou appelez un conseiller au ${TEL} : il vous oriente vers la formation adaptée à votre projet et vérifie les conditions d'accès avec vous.` },
  { nom: "inscrire", tint: "#FBE0EA", court: "S'inscrire", sous: "Dossier et financement", titre: "S'inscrire en ligne", texte: "Remplissez la demande en ligne. Nous montons votre dossier de financement (CPF, France Travail, employeur ou OPCO) et vous inscrivons à une session." },
  { nom: "former", tint: "#DDF0E2", court: "Se former", sous: "Épinay ou Creil", titre: "Se former", texte: "Vous suivez votre formation à Épinay-sur-Seine ou à Creil, avec des formateurs agréés et expérimentés, en théorie comme en pratique." },
  { nom: "examen", tint: "#FFE9B8", court: "Passer l'examen", sous: "Jusqu'à la carte pro", titre: "Passer l'examen", texte: "Nous vous préparons aux épreuves. Pour le VTC et le Taxi, nous suivons aussi votre dossier ANTS jusqu'à l'obtention de la carte professionnelle." },
];

const POURQUOI = [
  { nom: "qualiopi", tint: "#DCEBF7", titre: "Centre certifié Qualiopi", texte: "Des programmes conçus par des professionnels du transport et de la sécurité." },
  { nom: "formateurs", tint: "#DDF0E2", titre: "Formateurs agréés", texte: "Agréés par la Préfecture, avec une vraie expérience du terrain." },
  { nom: "suivi", tint: "#FBE0EA", titre: "Suivi personnalisé", texte: "Un conseiller vous accompagne de l'inscription à l'examen." },
  { nom: "ants", tint: "#E4DEF6", titre: "Dossier ANTS suivi", texte: "De A à Z, jusqu'à votre carte professionnelle VTC ou Taxi." },
];

const FINANCEMENTS = [
  { nom: "cpf", tint: "#FFE9B8", titre: "CPF", texte: "La plupart de nos formations sont éligibles au Compte personnel de formation." },
  { nom: "franceTravail", tint: "#DCEBF7", titre: "France Travail", texte: "Prise en charge possible si vous êtes demandeur d'emploi." },
  { nom: "employeur", tint: "#DDF0E2", titre: "Employeur / OPCO", texte: "Financement par votre entreprise ou votre OPCO." },
  { nom: "plusieursFois", tint: "#E4DEF6", titre: "Paiement en plusieurs fois", texte: "Par carte, en une fois ou en plusieurs fois avec Klarna." },
];

const AVIS = [
  { titre: "Excellent centre de formation, sérieux et efficace !", texte: "Très professionnelles, à l'écoute et toujours disponibles. Une très bonne expérience, je recommande à 100 % !", auteur: "Said Elaoumari" },
  { titre: "Très bon stage de récupération de points.", texte: "Le contenu permet vraiment de réfléchir à sa façon de conduire et de prendre davantage conscience des risques sur la route.", auteur: "Abdessamed Bensafa" },
  { titre: "Les formatrices sont très pédagogues et à l'écoute.", texte: "Expérience enrichissante à ma grande surprise et je les en remercie.", auteur: "Amelle Guendouze" },
];
const AVIS_GOOGLE = "https://search.google.com/local/reviews?placeid=ChIJVVWVnJdo5kcRWCOPpFWOGPY";
const ECRIRE_AVIS = "https://search.google.com/local/writereview?placeid=ChIJVVWVnJdo5kcRWCOPpFWOGPY";

const FAQ = [
  ["Quelles formations sont finançables par le CPF ?", "Les formations VTC, Taxi initiale, CACES, SSIAP 1 et ECSR sont éligibles au CPF. Le stage de récupération de points ne l'est pas. Un conseiller vérifie votre situation et monte le dossier avec vous."],
  ["Quand ont lieu les prochaines sessions ?", `Pour la formation VTC, les prochaines dates sont proposées dans le formulaire de réservation. Pour les autres formations, un conseiller vous donne les dates au ${TEL}.`],
  ["Où se trouve votre centre d'Épinay-sur-Seine ?", "Notre centre principal est au 59 avenue Joffre, 93800 Épinay-sur-Seine, à quelques minutes du RER C. Il est facile d'accès depuis Paris, Saint-Denis, Argenteuil et Villetaneuse."],
  ["Proposez-vous des formations à Creil, dans l'Oise ?", "Oui, nous avons un second centre à Creil (60), au 27 Place Saint-Médard, avec les mêmes formations qu'à Épinay-sur-Seine, sauf le CACES, qui se passe uniquement à Épinay-sur-Seine. Vous choisissez votre centre au moment de l'inscription."],
  ["Vos formations sont-elles accessibles depuis Paris ?", "Oui. Le centre d'Épinay-sur-Seine est à moins de 20 minutes du centre de Paris en RER C, ce qui est pratique pour Paris et les départements 92, 93 et 95."],
  ["Comment venir en transport en commun ou en voiture ?", "Le centre d'Épinay-sur-Seine est desservi par le RER C (gare d'Épinay-sur-Seine) et par les bus 154 et 239. Un stationnement est disponible sur place."],
  ["Vos formations sont-elles accessibles aux personnes en situation de handicap ?", `Oui, après étude de vos besoins. Contactez-nous avant l'inscription au ${TEL} ou à ${EMAIL} pour étudier les aménagements possibles.`],
];

const PLATEFORMES = ["Uber", "Bolt", "FreeNow", "Heetch", "Marcel", "LeCab"];
const note = (n) => Number(n).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

// Apparition au défilement, cascade des cartes, compteurs, et dessins mis en
// pause hors de l'écran (comme le script de la maquette).
function useAnimations() {
  useEffect(() => {
    const racine = document.querySelector(".tdl-accueil");
    if (!racine) return undefined;
    racine.querySelectorAll(".hp-cards,.hp-stats,.hp-why__grid,.hp-fin,.tdl-reviews__list,.hp-faq .tdl-faq,.tdl-price__table,.tdl-map__list")
      .forEach((g) => { g.classList.add("hp-seq"); [...g.children].forEach((c, k) => c.style.setProperty("--n", k)); });
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return undefined;
    const compter = (n) => {
      const fin = Number(n.dataset.count); let t0 = null;
      const pas = (t) => { t0 = t0 || t; const p = Math.min(1, (t - t0) / 1500); n.textContent = Math.round(fin * (1 - (1 - p) ** 3)); if (p < 1) requestAnimationFrame(pas); };
      requestAnimationFrame(pas);
    };
    document.documentElement.classList.add("tdl-motion");
    const apparition = new IntersectionObserver((es) => es.forEach((e) => {
      if (!e.isIntersecting) return;
      e.target.classList.add("is-in");
      e.target.querySelectorAll("[data-count]").forEach(compter);
      apparition.unobserve(e.target);
    }), { threshold: 0.08, rootMargin: "0px 0px -60px 0px" });
    racine.querySelectorAll("[data-reveal]").forEach((n) => apparition.observe(n));
    const pause = new IntersectionObserver((es) => es.forEach((e) => e.target.classList.toggle("is-off", !e.isIntersecting)), { rootMargin: "100px" });
    racine.querySelectorAll(".hp-scene,.hp-road,.hp-track").forEach((n) => pause.observe(n));
    return () => { apparition.disconnect(); pause.disconnect(); document.documentElement.classList.remove("tdl-motion"); };
  }, []);
}

function DemandeRappel() {
  const [champs, setChamps] = useState({ name: "", phone: "" });
  const [etat, setEtat] = useState({ sent: false, sending: false, error: "" });

  const envoyer = async (e) => {
    e.preventDefault();
    if (champs.name.trim().length < 2 || !PHONE_RE.test(champs.phone.replace(/[\s.-]/g, ""))) {
      setEtat((s) => ({ ...s, error: "Indiquez votre nom et un numéro valide." }));
      return;
    }
    setEtat({ sent: false, sending: true, error: "" });
    const [prenom, ...reste] = champs.name.trim().split(/\s+/);
    try {
      const eventId = newEventId();
      trackLead({ content_name: "accueil_rappel" }, eventId);
      await api.post("/callback-requests", {
        prenom, nom: reste.join(" "), telephone: champs.phone.trim(),
        session: "Rappel — page d'accueil", message: "Demande de rappel depuis la page d'accueil",
        source: "accueil_rappel", page_url: window.location.href, event_id: eventId, ...getFbCookies(),
      });
      setEtat({ sent: true, sending: false, error: "" });
    } catch {
      setEtat({ sent: false, sending: false, error: `Envoi impossible. Appelez-nous au ${TEL}.` });
    }
  };

  return (
    <form className="tdl-fp__callback" onSubmit={envoyer} noValidate aria-label="Demande de rappel" data-testid="accueil-rappel">
      {etat.sent ? (
        <div className="tdl-fp__callback-done" role="status">
          <span className="tdl-fp__callback-check"><FicheIcone name="check" size={28} /></span>
          <p><b>C'est noté !</b><br />Un conseiller vous rappelle sous 24h ouvrées.</p>
        </div>
      ) : (
        <>
          <p className="tdl-fp__callback-title">Un conseiller vous rappelle</p>
          <p className="tdl-fp__callback-date">Dates et devis sur demande</p>
          <p className="tdl-fp__callback-where">Épinay-sur-Seine (93) · Creil (60)</p>
          <label htmlFor="cb-name">Nom et prénom</label>
          <input id="cb-name" type="text" autoComplete="name" value={champs.name} onChange={(e) => setChamps({ ...champs, name: e.target.value })} />
          <label htmlFor="cb-phone">Téléphone</label>
          <input id="cb-phone" type="tel" autoComplete="tel" value={champs.phone} onChange={(e) => setChamps({ ...champs, phone: e.target.value })} />
          {etat.error && <small className="tdl-error" role="alert">{etat.error}</small>}
          <button type="submit" className="tdl-btn tdl-btn--gold" disabled={etat.sending}>{etat.sending ? "Envoi…" : "Être rappelé gratuitement"}</button>
          <small className="tdl-fp__callback-note">Sans engagement · ou au <a href={`tel:${TEL_HREF}`}>{TEL}</a></small>
        </>
      )}
    </form>
  );
}

const LienFormation = ({ slug, children, ...props }) => <Link to={`/formations/${slug}`} {...props}>{children}</Link>;

export default function Accueil() {
  const [formations, setFormations] = useState([]);
  const [google, setGoogle] = useState({ rating: 4.9, user_ratings_total: 781 });
  const [etape, setEtape] = useState(0);
  useAnimations();

  useEffect(() => {
    setPageMeta({ title: TITRE, description: DESCRIPTION, path: "/" });
    api.get("/formations", { params: { active_only: true } }).then((r) => setFormations(r.data || [])).catch(() => {});
    api.get("/reviews/google").then((r) => { if (r.data?.rating != null) setGoogle(r.data); }).catch(() => {});
  }, []);

  useEffect(() => {
    setJsonLd("ld-accueil", {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "EducationalOrganization", name: "TDL Formation", url: `${SITE}/`, logo: `${SITE}/logo-tdl.png`,
          telephone: TEL_HREF, email: EMAIL,
          address: { "@type": "PostalAddress", streetAddress: "59 avenue Joffre", postalCode: "93800", addressLocality: "Épinay-sur-Seine", addressCountry: "FR" },
          location: [
            { "@type": "Place", name: "TDL Formation Épinay-sur-Seine", address: { "@type": "PostalAddress", streetAddress: "59 avenue Joffre", postalCode: "93800", addressLocality: "Épinay-sur-Seine", addressCountry: "FR" } },
            { "@type": "Place", name: "TDL Formation Creil", address: { "@type": "PostalAddress", streetAddress: "27 Place Saint-Médard", postalCode: "60100", addressLocality: "Creil", addressCountry: "FR" } },
          ],
          sameAs: ["https://www.instagram.com/tdlformation_", "https://www.tiktok.com/@tdlformation", "https://www.facebook.com/tdlformationvtc93", "https://www.linkedin.com/company/tdlformation/", "https://youtube.com/@tdlformationtaxivtc6584"],
        },
        { "@type": "FAQPage", mainEntity: FAQ.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
      ],
    });
    return () => setJsonLd("ld-accueil", null);
  }, []);

  // Prix de la base quand la formation a un prix unique (sinon celui de la maquette).
  const prixBase = useMemo(() => {
    const parSlug = {};
    formations.forEach((f) => { if (f.slug && f.price > 0 && !(f.formules || []).length) parSlug[f.slug] = `${Number(f.price).toLocaleString("fr-FR")} €`; });
    return parSlug;
  }, [formations]);
  const prix = (x) => (!x.fixe && prixBase[x.slug]) || x.prix;

  const nbAvis = google.user_ratings_total || 781;

  return (
    <div className="tdl tdl-fp tdl-accueil" data-testid="accueil">
      <FicheBandeau />
      <FicheHeader />

      <aside className="tdl-fp__rail" aria-label="Contact rapide">
        <a href="#centres" title="Nos centres"><FicheIcone name="pin" /><span>Nos centres</span></a>
        <Link to="/formations" title="Nos formations"><FicheIcone name="doc" /><span>Nos formations</span></Link>
        <a href="#reservation" title="Nous écrire"><FicheIcone name="mail" /><span>Nous écrire</span></a>
        <a href={`tel:${TEL_HREF}`} title="Appeler"><FicheIcone name="phone" /><span>{TEL}</span></a>
      </aside>

      <main>
        <section className="tdl-fp__hero hp-hero">
          <div className="tdl-fp__hero-bg" aria-hidden="true">
            <img src={HOME_HERO_SLIDES[0].src} alt="" loading="eager" fetchPriority="high" />
          </div>
          <div className="tdl-container tdl-fp__hero-in">
            <div className="tdl-fp__hero-text">
              <span className="tdl-fp__badge">Organisme certifié Qualiopi</span>
              <h1 className="tdl-fp__h1">Formez-vous, lancez-vous dans votre nouveau métier <span>à Épinay-sur-Seine et Creil</span></h1>
              <p className="tdl-fp__lead">VTC, Taxi, CACES, SSIAP, ECSR et récupération de points. Inscription en ligne, dossier ANTS suivi de A à Z, financement CPF, France Travail ou employeur.</p>
              <ul className="tdl-fp__facts">
                <li><FicheIcone name="check" /><span><small>Certification</small><b>Qualiopi</b></span></li>
                <li><FicheIcone name="etoile" /><span><small>Avis Google</small><b>{note(google.rating)}/5 · {nbAvis} avis</b></span></li>
                <li><FicheIcone name="trophee" /><span><small>Réussite VTC</small><b>97 %</b></span></li>
                <li><FicheIcone name="pin" /><span><small>Centres</small><b>Épinay et Creil</b></span></li>
                <li><FicheIcone name="euro" /><span><small>Financement</small><b>CPF, France Travail</b></span></li>
              </ul>
              <div className="tdl-actions">
                <a className="tdl-btn tdl-btn--gold tdl-btn--lg" href="#reservation">Démarrer mon inscription</a>
                <a className="tdl-btn tdl-btn--ghost tdl-btn--lg" href="#formations">Voir les formations</a>
              </div>
            </div>
            <DemandeRappel />
          </div>
          <Chaussee />
        </section>

        {/* Logo Qualiopi officiel (avec la Marianne), présenté au style du nouveau site. */}
        <section className="hp-trust" aria-label="Certification et plateformes">
          <div className="tdl-container hp-trust__in">
            <a className="hp-qualiopi" href="/doc/certificat-qualiopi-tdl-formation.pdf" target="_blank" rel="noopener noreferrer" aria-label="Voir le certificat Qualiopi de TDL Formation">
              <img src="/Logo-Qualiopi-150dpi-Avec-Marianne-1.jpg.jpeg" alt="Qualiopi, processus certifié – République française" width="150" height="82" loading="lazy" />
            </a>
            <p>Certification délivrée au titre des <b>actions de formation</b>. <a href="/doc/certificat-qualiopi-tdl-formation.pdf" target="_blank" rel="noopener noreferrer">Voir le certificat</a></p>
            <div className="hp-trust__plat">
              <span className="tdl-partners__label">Nos stagiaires VTC roulent avec</span>
              <div className="tdl-marquee">
                <div className="tdl-marquee__track">
                  <ul>{PLATEFORMES.map((p) => <li key={p}>{p}</li>)}</ul>
                  <ul aria-hidden="true">{PLATEFORMES.map((p) => <li key={p}>{p}</li>)}</ul>
                </div>
              </div>
            </div>
          </div>
        </section>

        <FicheReseau
          kicker="Nos centres"
          title={<>2 centres de <span>formation agréés</span> au nord de Paris</>}
          primary={{ label: "Trouver un centre", href: "#centres" }}
          secondary={{ label: "Je m'inscris", href: "#reservation" }}
        >
          <p>
            <strong>TDL Formation</strong> est un centre agréé par la préfecture et certifié Qualiopi. Nous préparons aux métiers de la conduite et de la sécurité :{" "}
            <Link to="/formations/formation-vtc">formation VTC</Link>, <Link to="/formations/formation-taxi-initiale">formation Taxi</Link>,{" "}
            <Link to="/formations/caces-r489-cat-3-chariot-elevateur">CACES</Link>, <Link to="/formations/ssiap-1-agent-de-securite-incendie">SSIAP</Link> et{" "}
            <Link to="/formations/ecsr-enseignant-de-la-conduite-et-de-la-securite-routiere">ECSR</Link>.
          </p>
          <p>Nos deux centres, à <strong>Épinay-sur-Seine (93)</strong> et à <strong>Creil (60)</strong>, accueillent des stagiaires de Paris, de toute l'Île-de-France et de l'Oise.</p>
        </FicheReseau>

        <section className="tdl-section tdl-section--cream" id="specialites">
          <div className="tdl-container" data-reveal>
            <p className="tdl-eyebrow">Domaines</p>
            <h2 className="tdl-h2">Nos spécialités</h2>
            <div className="hp-specs">
              {SPECIALITES.map((s, i) => (
                <Link key={s.nom} className="hp-spec" to={s.href} style={{ "--n": i }}>
                  <Dessin nom={s.nom} tint={s.tint} />
                  <span className="hp-spec__txt"><b>{s.titre}</b><span>{s.texte}</span></span>
                  <i className="hp-go" aria-hidden="true"><Fleche /></i>
                </Link>
              ))}
              <Link className="hp-spec hp-spec--all" to="/formations" style={{ "--n": SPECIALITES.length }}>
                <span className="hp-scene"><span className="hp-orbit"><i /><i /><i /></span><em><Fleche /></em></span>
                <span className="hp-spec__txt"><b>Voir toutes les formations</b><span>Le catalogue complet, avec les programmes et les prix</span></span>
              </Link>
            </div>
          </div>
        </section>

        <section className="tdl-section" id="formations">
          <div className="tdl-container" data-reveal>
            <p className="tdl-eyebrow">Catalogue</p>
            <h2 className="tdl-h2">Les formations les plus demandées</h2>
            <div className="tdl-cards hp-cards">
              {CARTES.map((c) => (
                <article key={c.slug} className="tdl-card">
                  <LienFormation slug={c.slug} className="hp-photo" tabIndex={-1} aria-hidden="true">
                    <img src={c.img} alt="" width="748" height="418" loading="lazy" />
                  </LienFormation>
                  <div className="tdl-card__body">
                    <span className="tdl-tag">{c.tag}</span>
                    <h3>{c.titre}</h3>
                    <p>{c.texte}</p>
                    <div className="tdl-card__foot">
                      <strong className="tdl-tnum">{prix(c)}</strong>
                      <LienFormation slug={c.slug} className="tdl-btn tdl-btn--dark" aria-label={`En savoir plus : ${c.titre}`}>En savoir plus</LienFormation>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="tdl-section tdl-section--cream" id="tarifs">
          <div className="tdl-container" data-reveal>
            <div className="tdl-price">
              <div className="tdl-price__intro hp-price-intro">
                <div>
                  <h2>Nos formations <span>les prix</span></h2>
                  <p>Durée, format et tarif de chaque formation. Cliquez sur une ligne pour voir le programme complet.</p>
                </div>
                <a className="tdl-btn tdl-btn--gold" href="#reservation">Demander un devis gratuit</a>
              </div>
              <div className="tdl-price__table" role="table" aria-label="Tarifs des formations">
                <div className="tdl-price__head" role="row">
                  <span role="columnheader" className="tdl-price__corner">Formation</span>
                  {COLONNES.map(([, l]) => <span key={l} role="columnheader">{l}</span>)}
                  <span role="columnheader" className="tdl-price__corner">Prix</span>
                </div>
                {TARIFS.map((r) => (
                  <LienFormation key={r.nom} slug={r.slug} role="row" className={`tdl-price__row is-${r.ton}`}>
                    <span role="rowheader" className="tdl-price__name"><b>{r.nom}</b><small>{r.sous}</small></span>
                    {COLONNES.map(([k, l]) => <span key={k} role="cell" className="tdl-price__cell" data-label={l}>{r[k]}</span>)}
                    <span role="cell" className="tdl-price__amount tdl-tnum">{r.prix}</span>
                  </LienFormation>
                ))}
                <p className="tdl-price__note">Prix TTC. SSIAP 2, SSIAP 3, permis B et titre professionnel Conseiller de vente : tarif sur devis.</p>
              </div>
            </div>
          </div>
        </section>

        <section className="tdl-section" id="resultats">
          <div className="tdl-container" data-reveal>
            <p className="tdl-eyebrow">Nos résultats</p>
            <h2 className="tdl-h2">Des stagiaires qui réussissent</h2>
            <div className="hp-stats">
              {STATS.map((s) => (
                <div key={s.texte} style={{ "--v": s.v, "--tint": s.tint }}>
                  <strong className="tdl-tnum"><span data-count={s.v}>{s.v}</span> %</strong>
                  <span>{s.texte}</span>
                  <i className="hp-track" aria-hidden="true"><b dangerouslySetInnerHTML={{ __html: VOITURE_NOIRE }} /></i>
                </div>
              ))}
            </div>
            <p className="hp-stats__note"><b>Plus de 5 000</b> examens réussis · <b>15</b> formateurs qualifiés · <b>30 à 40</b> inscrits par mois. Indicateurs publiés dans le cadre de la certification Qualiopi.</p>
          </div>
        </section>

        <section className="tdl-section tdl-section--cream" id="parcours">
          <div className="tdl-container" data-reveal>
            <p className="tdl-eyebrow">Comment ça marche</p>
            <h2 className="tdl-h2">Votre parcours en 4 étapes</h2>
            <div className="tdl-fp__steps hp-steps" style={{ "--progress": etape / (ETAPES.length - 1) }}>
              <div className="tdl-fp__steps-line" aria-hidden="true"><span /></div>
              <ol>
                {ETAPES.map((s, i) => (
                  <li key={s.nom}>
                    <button type="button" className={`tdl-fp__step${i === etape ? " is-active" : ""}${i < etape ? " is-done" : ""}`} aria-pressed={i === etape} onClick={() => setEtape(i)}>
                      <span className="tdl-fp__step-n">{i + 1}</span>
                      <span className="tdl-fp__step-t">{s.court}</span>
                      <span className="tdl-fp__step-s">{s.sous}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </div>
            <div className="hp-step-panel">
              <div className="hp-step-art" aria-hidden="true">
                {ETAPES.map((s, i) => <Dessin key={s.nom} nom={s.nom} tint={s.tint} className={i === etape ? "is-on" : ""} />)}
              </div>
              <div className="tdl-fp__step-detail hp-step-detail" aria-live="polite">
                <b>Étape {etape + 1} · {ETAPES[etape].titre}</b>
                <p>{ETAPES[etape].texte}</p>
                <div className="tdl-fp__step-nav">
                  <button type="button" className="tdl-btn tdl-btn--outline" disabled={etape === 0} onClick={() => setEtape(etape - 1)}>Étape précédente</button>
                  <button type="button" className="tdl-btn tdl-btn--dark" disabled={etape === ETAPES.length - 1} onClick={() => setEtape(etape + 1)}>Étape suivante</button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* L'ancien diaporama du hero (5 photos : VTC, SSIAP, Taxi, points,
            réussite) à la place de la seule photo du chauffeur. */}
        <section className="tdl-section" id="pourquoi">
          <div className="tdl-container hp-why" data-reveal>
            <figure className="hp-portrait">
              <div className="hp-portrait__diapo">
                <HeroSlideshow slides={HOME_HERO_SLIDES} interval={4500} />
              </div>
              <figcaption><strong>97 %</strong> de réussite à l'examen VTC</figcaption>
            </figure>
            <div>
              <p className="tdl-eyebrow">Expérimenté et fiable</p>
              <h2 className="tdl-h2">Pourquoi choisir TDL Formation ?</h2>
              <div className="hp-why__grid">
                {POURQUOI.map((p) => (
                  <div key={p.nom} className="tdl-fp__box hp-tile">
                    <Dessin nom={p.nom} tint={p.tint} />
                    <h3>{p.titre}</h3>
                    <p>{p.texte}</p>
                  </div>
                ))}
              </div>
              <div className="tdl-actions">
                <a className="tdl-btn tdl-btn--gold" href="#reservation">Réserver ma formation</a>
                <a className="tdl-btn tdl-btn--outline" href="/doc/calendrier_examens_2026.pdf" target="_blank" rel="noopener noreferrer">Calendrier des examens 2026 (PDF)</a>
              </div>
            </div>
          </div>
        </section>

        <section className="tdl-section tdl-section--cream" id="financement">
          <div className="tdl-container" data-reveal>
            <p className="tdl-eyebrow">Financement</p>
            <h2 className="tdl-h2">Financer votre formation</h2>
            <div className="tdl-fp__fin hp-fin">
              {FINANCEMENTS.map((f) => (
                <div key={f.nom} className="tdl-fp__fin-item hp-tile">
                  <Dessin nom={f.nom} tint={f.tint} />
                  <b>{f.titre}</b>
                  <p>{f.texte}</p>
                </div>
              ))}
            </div>
            <p className="tdl-fp__fin-cta">Un conseiller étudie votre éligibilité et monte votre dossier : <a href={`tel:${TEL_HREF}`}>{TEL}</a></p>
          </div>
        </section>

        <section className="tdl-section" id="centres">
          <div className="tdl-container" data-reveal>
            <p className="tdl-eyebrow">Où nous trouver</p>
            <h2 className="tdl-h2">Nos 2 centres : Île-de-France et Oise</h2>
            <FicheCarte title="Nos centres sur la carte" />
          </div>
        </section>

        <section className="tdl-section tdl-section--cream" id="avis">
          <div className="tdl-container tdl-reviews" data-reveal>
            <div>
              <p className="tdl-eyebrow">Avis Google</p>
              <h2 className="tdl-h2">Ils nous font confiance</h2>
              <p className="tdl-reviews__score">{note(google.rating)}<span>/5</span></p>
              <p className="hp-reviews__n">{nbAvis} avis Google</p>
              <div className="tdl-actions">
                <a className="tdl-btn tdl-btn--dark" href={AVIS_GOOGLE} target="_blank" rel="noopener noreferrer">Voir tous les avis</a>
                <a className="tdl-btn tdl-btn--outline" href={ECRIRE_AVIS} target="_blank" rel="noopener noreferrer">Laisser un avis</a>
              </div>
            </div>
            <div className="tdl-reviews__list">
              {AVIS.map((a) => (
                <blockquote key={a.auteur}>
                  <p className="tdl-stars" role="img" aria-label="5 sur 5">{[0, 1, 2, 3, 4].map((i) => <i key={i} style={{ "--i": i }}>★</i>)}</p>
                  <h3>{a.titre}</h3>
                  <p>{a.texte}</p>
                  <footer>{a.auteur}</footer>
                </blockquote>
              ))}
              <p className="hp-reviews__note">Sélection d'extraits d'avis publiés sur Google.</p>
            </div>
          </div>
        </section>

        <section className="tdl-section" id="faq">
          <div className="tdl-container hp-faq" data-reveal>
            <div>
              <p className="tdl-eyebrow">FAQ</p>
              <h2 className="tdl-h2">Questions fréquentes</h2>
              <p className="tdl-lead">Une autre question ? Appelez-nous au <a href={`tel:${TEL_HREF}`}>{TEL}</a> ou écrivez à <a href={`mailto:${EMAIL}`}>{EMAIL}</a>.</p>
              <p><Link className="tdl-btn tdl-btn--outline" to="/contact">Nous contacter</Link></p>
            </div>
            <div className="tdl-faq">
              {FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}
            </div>
          </div>
        </section>

        <FicheReservation formations={formations} />

        <section className="tdl-cta">
          <div className="tdl-container tdl-row-between">
            <div>
              <h2 className="tdl-h2">Réservez votre place pour la prochaine session</h2>
              <p>59 avenue Joffre, 93800 Épinay-sur-Seine · 27 Place Saint-Médard, 60100 Creil</p>
            </div>
            <div className="tdl-actions">
              <a className="tdl-btn tdl-btn--dark tdl-btn--lg" href={`tel:${TEL_HREF}`}>{TEL}</a>
              <a className="tdl-btn tdl-btn--outline tdl-btn--lg" href="#reservation">Réserver ma place</a>
            </div>
          </div>
          <Chaussee sombre />
        </section>
      </main>

      <FicheFooter />
      <ChatWidget />
    </div>
  );
}
