// Page contact au design d'Ayoub (maquette contact.html du 18/12/2026,
// reprise le 21/12). Le formulaire garde le même envoi qu'avant
// (POST /callback-requests, source « contact_page », catégorie d'intérêt
// pour router la demande vers le bon commercial), comme demandé dans la
// maquette.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "@/lib/api";
import { setPageMeta, setJsonLd } from "@/lib/seo";
import { trackLead, newEventId, getFbCookies } from "@/lib/metaPixel";
import ChatWidget from "@/components/ChatWidget";
import FicheHeader from "@/components/fiche/FicheHeader";
import FicheFooter from "@/components/fiche/FicheFooter";
import FicheIcone, { Coche } from "@/components/fiche/FicheIcone";
import { TEL, TEL_HREF } from "@/components/fiche/ficheConfig";
import "@/styles/fiche-formation.css";

const SITE = "https://www.tdl-formation.fr";
const EMAIL = "contact@tdl-formation.fr";
const TITRE = "Contact TDL Formation : Épinay-sur-Seine (93) et Creil (60) | TDL Formation";
const DESCRIPTION = "Contactez TDL Formation au 01 80 90 72 49 ou par e-mail : formations VTC, Taxi, CACES, SSIAP, ECSR et récupération de points à Épinay-sur-Seine et Creil. Réponse sous 24 h.";

const PHONE_RE = /^(0[1-9]\d{8}|\+33[1-9]\d{8})$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Mêmes codes que backend/services/staff_notify.py::CATEGORY_LABELS (routage
// de la demande vers le bon commercial / chargé d'admission).
const INTERETS = [
  { value: "VTC_TAXI", label: "Formation VTC / Taxi" },
  { value: "CACES", label: "CACES" },
  { value: "PERMIS", label: "Récupération de points" },
  { value: "AUTO_ECOLE", label: "Auto-école" },
  { value: "SSIAP", label: "SSIAP" },
  { value: "ECSR", label: "ECSR" },
  { value: "VENTE", label: "Conseiller de Vente" },
];

const FORMATIONS = [
  ["formation-vtc", "Formation VTC", "50 heures, 1 650 € TTC frais d'examen inclus, éligible au CPF."],
  ["formation-vtc-en-ligne", "Formation VTC en ligne", "100 % à distance, formule Gold à 790 € TTC."],
  ["formation-taxi-initiale", "Formation Taxi initiale", "66 heures, 1 490 € TTC, éligible au CPF."],
  ["formation-continue-vtc", "Formation continue VTC", "14 heures, 200 € TTC, tous les 5 ans pour renouveler la carte."],
  ["formation-continue-taxi", "Formation continue Taxi", "14 heures, 200 € TTC, tous les 5 ans."],
  ["formation-mobilite-taxi-banlieue-60-75-92-93-95", "Formation mobilité Taxi", "pour exercer dans un autre département, 390 € TTC."],
  ["formation-passerelle-taxi-vtc", "Passerelle Taxi vers VTC", "790 € TTC, éligible au CPF."],
  ["formation-passerelle-vtc-vers-taxi", "Passerelle VTC vers Taxi", "14 heures, 790 € TTC."],
  ["caces-r489-cat-3-chariot-elevateur", "CACES R489 chariots élévateurs", "pack 1B + 3 + 5 à 1 190 € TTC au lieu de 2 370 €, ou 790 € pour une catégorie."],
  ["caces-r482-engins-de-chantier", "CACES R482 engins de chantier", "35 heures, 850 € TTC, éligible au CPF."],
  ["ssiap-1-agent-de-securite-incendie", "SSIAP 1 agent de sécurité incendie", "67 heures, 980 € TTC, éligible au CPF."],
  ["ssiap-2-chef-dequipe-securite-incendie", "SSIAP 2 chef d'équipe", "70 heures, sur devis."],
  ["ssiap-3-chef-de-service-securite-incendie", "SSIAP 3 chef de service", "216 heures, sur devis."],
  ["ecsr-enseignant-de-la-conduite-et-de-la-securite-routiere", "ECSR moniteur auto-école", "1 190 heures dont 280 heures de stage, 6 990 € TTC."],
  ["recuperation-points-de-permis", "Stage de récupération de points", "jusqu'à 4 points en 2 jours, 200 € TTC."],
  ["titre-professionnel-conseiller-de-vente", "Titre professionnel Conseiller de vente", "en alternance, 400 heures, niveau 4."],
];

const FAQ = [
  ["Comment contacter TDL Formation ?", `Vous pouvez appeler TDL Formation au ${TEL}, écrire à ${EMAIL} ou remplir le formulaire de cette page. Un conseiller vous répond sous 24 heures ouvrées.`],
  ["Quels sont les horaires de TDL Formation ?", "L'équipe vous répond du lundi au vendredi de 9h à 18h et le samedi de 10h à 17h."],
  ["Où se trouve le centre TDL Formation ?", "Le centre principal est au 59 avenue Joffre, 93800 Épinay-sur-Seine, en Seine-Saint-Denis (93). TDL Formation organise aussi des sessions à Creil, dans l'Oise (60), au 27 Place Saint-Médard, 60100 Creil."],
  ["Sous quel délai recevez-vous une réponse ?", "Une demande envoyée par le formulaire ou par e-mail reçoit une réponse sous 24 heures ouvrées. Pour une réponse immédiate, le plus simple est d'appeler pendant les horaires d'ouverture."],
  ["Peut-on financer sa formation avec le CPF ?", "Oui pour plusieurs formations, dont la formation VTC, la formation Taxi initiale, les CACES R482, le SSIAP 1 et les passerelles. Un conseiller vérifie avec vous la meilleure solution : CPF, France Travail, employeur ou OPCO, ou financement personnel."],
  ["Peut-on réserver sa formation en ligne ?", "Oui. Chaque page formation propose une réservation en ligne avec le choix du centre et de la session. Si vous hésitez entre deux formations, contactez-nous d'abord : un conseiller vous oriente."],
];

const SOMMAIRE = [
  ["coordonnees", "Nos coordonnées"], ["centres", "Nos centres"], ["formulaire", "Envoyer un message"],
  ["formations", "Nos formations"], ["preparer", "Préparer votre appel"], ["faq", "Questions fréquentes"],
];

const JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "ContactPage", name: "Contact TDL Formation", url: `${SITE}/contact`, description: DESCRIPTION },
    {
      "@type": "EducationalOrganization", name: "TDL Formation", url: SITE, telephone: TEL_HREF, email: EMAIL,
      address: { "@type": "PostalAddress", streetAddress: "59 avenue Joffre", postalCode: "93800", addressLocality: "Épinay-sur-Seine", addressCountry: "FR" },
      location: [
        { "@type": "Place", name: "TDL Formation Épinay-sur-Seine", address: { "@type": "PostalAddress", streetAddress: "59 avenue Joffre", postalCode: "93800", addressLocality: "Épinay-sur-Seine", addressCountry: "FR" } },
        { "@type": "Place", name: "TDL Formation Creil", address: { "@type": "PostalAddress", streetAddress: "27 Place Saint-Médard", postalCode: "60100", addressLocality: "Creil", addressCountry: "FR" } },
      ],
      openingHoursSpecification: [
        { "@type": "OpeningHoursSpecification", dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], opens: "09:00", closes: "18:00" },
        { "@type": "OpeningHoursSpecification", dayOfWeek: "Saturday", opens: "10:00", closes: "17:00" },
      ],
      contactPoint: { "@type": "ContactPoint", telephone: TEL_HREF, email: EMAIL, contactType: "customer service", availableLanguage: "French" },
    },
    {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Accueil", item: `${SITE}/` },
        { "@type": "ListItem", position: 2, name: "Contact", item: `${SITE}/contact` },
      ],
    },
    { "@type": "FAQPage", mainEntity: FAQ.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
  ],
};

const VIDE = { prenom: "", nom: "", telephone: "", email: "", interet: "", message: "", consent: false };

function Liste({ items }) {
  return <ul className="tdl-fp__checks">{items.map((x, i) => <li key={i}><Coche />{x}</li>)}</ul>;
}

function FormulaireContact() {
  const [champs, setChamps] = useState(VIDE);
  const [erreurs, setErreurs] = useState({});
  const [etat, setEtat] = useState("idle");
  const maj = (cle) => (e) => setChamps((c) => ({ ...c, [cle]: cle === "consent" ? e.target.checked : e.target.value }));

  const envoyer = async (e) => {
    e.preventDefault();
    const err = {};
    if (!champs.prenom.trim()) err.prenom = "Indiquez votre prénom.";
    if (!champs.nom.trim()) err.nom = "Indiquez votre nom.";
    if (!PHONE_RE.test(champs.telephone.replace(/[\s.-]/g, ""))) err.telephone = "Numéro invalide (ex. 06 12 34 56 78).";
    if (!EMAIL_RE.test(champs.email.trim())) err.email = "E-mail invalide.";
    if (!champs.interet) err.interet = "Choisissez la formation qui vous intéresse.";
    if (!champs.message.trim()) err.message = "Écrivez votre message.";
    if (!champs.consent) err.consent = "Merci d'accepter l'utilisation de vos données.";
    setErreurs(err);
    if (Object.keys(err).length) return;
    setEtat("sending");
    try {
      const eventId = newEventId();
      await api.post("/callback-requests", {
        prenom: champs.prenom.trim(), nom: champs.nom.trim(), telephone: champs.telephone.trim(),
        email: champs.email.trim(), message: champs.message.trim(), interest: champs.interet,
        source: "contact_page", page_url: window.location.href, event_id: eventId, ...getFbCookies(),
      });
      trackLead({ content_name: "contact_page" }, eventId);
      setEtat("sent");
    } catch {
      setEtat("error");
    }
  };

  if (etat === "sent") {
    return (
      <div className="tdl-resa__card">
        <div className="tdl-resa__done" role="status" data-testid="contact-sent">
          <div className="tdl-resa__check" aria-hidden="true">
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#0A0A0A" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
          </div>
          <h3>Message envoyé !</h3>
          <p>Un conseiller TDL Formation vous répond sous 24 heures ouvrées.</p>
          <button type="button" className="tdl-btn tdl-btn--outline" onClick={() => { setChamps(VIDE); setEtat("idle"); }}>Nouveau message</button>
        </div>
      </div>
    );
  }

  const Erreur = ({ k }) => (erreurs[k] ? <small className="tdl-error">{erreurs[k]}</small> : null);
  return (
    <div className="tdl-resa__card">
      <form className="tdl-resa__form tdl-contact__form" onSubmit={envoyer} noValidate data-testid="contact-form">
        <div className="tdl-grid tdl-grid--3">
          <label className="tdl-field">
            <span className="tdl-label">Prénom *</span>
            <input type="text" name="prenom" autoComplete="given-name" value={champs.prenom} onChange={maj("prenom")} aria-invalid={!!erreurs.prenom} />
            <Erreur k="prenom" />
          </label>
          <label className="tdl-field">
            <span className="tdl-label">Nom *</span>
            <input type="text" name="nom" autoComplete="family-name" value={champs.nom} onChange={maj("nom")} aria-invalid={!!erreurs.nom} />
            <Erreur k="nom" />
          </label>
          <label className="tdl-field">
            <span className="tdl-label">Téléphone *</span>
            <input type="tel" name="telephone" autoComplete="tel" placeholder="06 12 34 56 78" value={champs.telephone} onChange={maj("telephone")} aria-invalid={!!erreurs.telephone} />
            <Erreur k="telephone" />
          </label>
        </div>
        <div className="tdl-grid tdl-grid--3">
          <label className="tdl-field">
            <span className="tdl-label">E-mail *</span>
            <input type="email" name="email" autoComplete="email" placeholder="jean.dupont@email.fr" value={champs.email} onChange={maj("email")} aria-invalid={!!erreurs.email} />
            <Erreur k="email" />
          </label>
          <label className="tdl-field">
            <span className="tdl-label">Formation qui vous intéresse *</span>
            <select name="formation" value={champs.interet} onChange={maj("interet")} aria-invalid={!!erreurs.interet} data-testid="contact-interet">
              <option value="">Choisir une formation</option>
              {INTERETS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <Erreur k="interet" />
          </label>
        </div>
        <label className="tdl-field">
          <span className="tdl-label">Message *</span>
          <textarea name="message" rows={6} placeholder="Votre question, le centre souhaité, vos disponibilités…" value={champs.message} onChange={maj("message")} aria-invalid={!!erreurs.message} />
          <Erreur k="message" />
        </label>
        <label className="tdl-contact__consent">
          <input type="checkbox" name="consentement" checked={champs.consent} onChange={maj("consent")} />
          <span>J'accepte que TDL Formation utilise ces informations pour répondre à ma demande. <Link to="/politique-de-confidentialite">Politique de confidentialité</Link></span>
        </label>
        <Erreur k="consent" />
        {etat === "error" && (
          <p className="tdl-error" role="alert">Erreur lors de l'envoi. Réessayez ou appelez-nous au <a href={`tel:${TEL_HREF}`}>{TEL}</a>.</p>
        )}
        <button type="submit" className="tdl-btn tdl-btn--gold tdl-btn--lg" disabled={etat === "sending"} data-testid="contact-submit">
          {etat === "sending" ? "Envoi en cours…" : "Envoyer ma demande"}
        </button>
      </form>
    </div>
  );
}

export default function Contact() {
  useEffect(() => {
    setPageMeta({ title: TITRE, description: DESCRIPTION, path: "/contact" });
    setJsonLd("contact-jsonld", JSON_LD);
    window.scrollTo(0, 0);
    return () => setJsonLd("contact-jsonld", null);
  }, []);

  return (
    <div className="tdl tdl-fp" data-testid="contact-page">
      <div className="tdl-topbar">
        <div className="tdl-container tdl-topbar__in">
          <span>Lun–Ven 9h–18h · Sam 10h–17h · Épinay-sur-Seine (93) &amp; Creil (60)</span>
          <a href={`tel:${TEL_HREF}`}>{TEL}</a>
        </div>
      </div>
      <FicheHeader ancre="#formulaire" />

      <aside className="tdl-fp__rail" aria-label="Contact rapide">
        <a href="#centres" title="Nos centres"><FicheIcone name="pin" /><span>Nos centres</span></a>
        <Link to="/formations" title="Nos formations"><FicheIcone name="doc" /><span>Nos formations</span></Link>
        <a href="#formulaire" title="Nous écrire"><FicheIcone name="mail" /><span>Nous écrire</span></a>
        <a href={`tel:${TEL_HREF}`} title="Appeler"><FicheIcone name="phone" /><span>{TEL}</span></a>
      </aside>

      <nav className="tdl-fp__crumbs" aria-label="Fil d'Ariane">
        <ol className="tdl-container">
          <li><Link to="/">Accueil</Link><span aria-hidden="true" className="tdl-fp__sep">›</span></li>
          <li><span aria-current="page">Contact</span></li>
        </ol>
      </nav>

      <section className="tdl-fp__hero">
        {/* Image de fond comme sur les fiches formation (voile noir de la maquette). */}
        <div className="tdl-fp__hero-bg" aria-hidden="true">
          <img src="/tdl-image/reussite-examen-1er-coup-tdl-1024x700-1.webp" alt="" loading="eager" fetchPriority="high" />
        </div>
        <div className="tdl-container tdl-fp__hero-in">
          <div className="tdl-fp__hero-text">
            <span className="tdl-fp__badge">Contact</span>
            <h1 className="tdl-fp__h1">Contactez TDL Formation <span>à Épinay-sur-Seine et Creil</span></h1>
            <p className="tdl-fp__lead">
              Une question sur une formation VTC, Taxi, CACES, SSIAP, ECSR, récupération de points ou conseiller de vente ? Appelez le {TEL}, écrivez à {EMAIL} ou remplissez le formulaire : un conseiller vous répond sous 24 heures ouvrées.
            </p>
            <ul className="tdl-fp__facts">
              {[["phone", "Téléphone", TEL], ["clock", "Horaires", "Lun–Ven 9h–18h · Sam 10h–17h"], ["mail", "E-mail", EMAIL],
                ["check", "Réponse", "Sous 24 h ouvrées"], ["pin", "Centres", "Épinay-sur-Seine (93) · Creil (60)"]].map(([icone, label, valeur]) => (
                <li key={label}><FicheIcone name={icone} /><span><small>{label}</small><b>{valeur}</b></span></li>
              ))}
            </ul>
            <div className="tdl-actions">
              <a className="tdl-btn tdl-btn--gold tdl-btn--lg" href={`tel:${TEL_HREF}`}>Appeler le {TEL}</a>
              <a className="tdl-btn tdl-btn--ghost tdl-btn--lg" href="#formulaire">Envoyer un message</a>
            </div>
          </div>
          <div className="tdl-fp__callback" aria-label="Nous joindre">
            <p className="tdl-fp__callback-title">Nous joindre</p>
            <p className="tdl-fp__callback-date">{TEL}</p>
            <p className="tdl-fp__callback-where">Du lundi au vendredi de 9h à 18h, le samedi de 10h à 17h</p>
            <a className="tdl-btn tdl-btn--gold" href={`tel:${TEL_HREF}`}>Appeler maintenant</a>
            <a className="tdl-btn tdl-btn--outline" href={`mailto:${EMAIL}`}>Écrire à {EMAIL}</a>
            <small className="tdl-fp__callback-note">59 avenue Joffre, 93800 Épinay-sur-Seine<br />27 Place Saint-Médard, 60100 Creil</small>
          </div>
        </div>
      </section>

      <div className="tdl-container tdl-fp__body">
        <main className="tdl-fp__main">
          <section id="coordonnees" className="tdl-fp__sec">
            <h2>Nos coordonnées</h2>
            <p>En bref : pour contacter TDL Formation, appelez le {TEL} du lundi au vendredi de 9h à 18h ou le samedi de 10h à 17h, écrivez à {EMAIL}, ou envoyez votre demande avec le formulaire ci-dessous. Vous recevez une réponse sous 24 heures ouvrées.</p>
            <p>TDL Formation est un centre de formation certifié Qualiopi installé à Épinay-sur-Seine, en Seine-Saint-Denis. Nous préparons aux métiers du transport de personnes (VTC et Taxi), de la logistique (CACES), de la sécurité incendie (SSIAP), de l'enseignement de la conduite (ECSR) et de la vente, et nous organisons des stages de récupération de points.</p>
            <div className="tdl-fp__two">
              <div className="tdl-fp__box">
                <h3>Nous écrire ou nous appeler</h3>
                <Liste items={[
                  <>Téléphone : <a href={`tel:${TEL_HREF}`}>{TEL}</a></>,
                  <>E-mail : <a href={`mailto:${EMAIL}`}>{EMAIL}</a></>,
                  <>Formulaire de contact : <a href="#formulaire">envoyer un message</a></>,
                  "Réponse sous 24 heures ouvrées",
                ]} />
              </div>
              <div className="tdl-fp__box">
                <h3>Horaires d'accueil</h3>
                <Liste items={["Du lundi au vendredi : 9h à 18h", "Le samedi : 10h à 17h", "Le dimanche : fermé", "En dehors de ces horaires, laissez un message avec le formulaire"]} />
              </div>
            </div>
          </section>

          <section id="centres" className="tdl-fp__sec">
            <h2>Nos centres de formation</h2>
            <p>TDL Formation accueille ses stagiaires dans deux villes, au nord de Paris : Épinay-sur-Seine (93) et Creil (60). Le centre d'Épinay-sur-Seine accueille toutes nos formations en présentiel. Des sessions ont aussi lieu à Creil, dans l'Oise, notamment pour la formation VTC et les stages de récupération de points.</p>
            <div className="tdl-fp__two">
              <div className="tdl-fp__box">
                <h3>Épinay-sur-Seine (93)</h3>
                <Liste items={["59 avenue Joffre, 93800 Épinay-sur-Seine", "Centre principal et accueil", "Formations VTC, Taxi, CACES, SSIAP, ECSR, récupération de points et conseiller de vente"]} />
              </div>
              <div className="tdl-fp__box">
                <h3>Creil (60)</h3>
                <Liste items={["27 Place Saint-Médard, 60100 Creil", "Formation VTC et stages de récupération de points", `Dates : appelez le ${TEL} ou consultez les dates sur chaque page formation`]} />
              </div>
            </div>
            <p>Nos stagiaires viennent de toute l'Île-de-France et de l'Oise : Seine-Saint-Denis, Val-d'Oise, Hauts-de-Seine, Paris et Val-de-Marne. Pour la formation VTC, une formule 100 % en ligne permet aussi de se former à distance, à son rythme.</p>
          </section>

          <section id="formulaire" className="tdl-fp__sec">
            <h2>Envoyer un message</h2>
            <p>Indiquez la formation qui vous intéresse et posez votre question : un conseiller vous rappelle ou vous répond par e-mail sous 24 heures ouvrées. Les champs marqués d'un astérisque sont obligatoires.</p>
            <FormulaireContact />
          </section>

          <section id="formations" className="tdl-fp__sec">
            <h2>Quelle formation vous intéresse ?</h2>
            <p>Chaque page formation détaille le programme, l'examen, les prix et les prochaines dates. Si vous ne savez pas laquelle choisir, appelez-nous : un conseiller vous aide à trouver la formation adaptée à votre projet et à votre financement.</p>
            <Liste items={FORMATIONS.map(([slug, nom, detail]) => (
              <span><Link to={`/formations/${slug}`}><b>{nom}</b></Link> : {detail}</span>
            ))} />
          </section>

          <section id="preparer" className="tdl-fp__sec">
            <h2>Préparer votre appel</h2>
            <p>Pour qu'un conseiller vous réponde vite et précisément, ayez ces informations sous la main quand vous nous appelez ou nous écrivez.</p>
            <Liste items={[
              "La formation qui vous intéresse et le centre que vous préférez : Épinay-sur-Seine ou Creil",
              "Vos disponibilités : en journée, en cours du soir ou à distance pour la formation VTC en ligne",
              "Votre mode de financement : personnel, CPF, France Travail, employeur ou OPCO, ou à définir avec un conseiller",
              "Pour le VTC et le Taxi : l'année d'obtention de votre permis B",
              "Pour une formation continue ou une passerelle : la date de fin de validité de votre carte professionnelle",
            ]} />
          </section>

          <section id="faq" className="tdl-fp__sec">
            <h2>Questions fréquentes</h2>
            <div className="tdl-faq">
              {FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}
            </div>
          </section>
        </main>

        <aside className="tdl-fp__side">
          <div className="tdl-fp__price">
            <p className="tdl-fp__price-amount tdl-tnum tdl-contact__tel">{TEL}</p>
            <p className="tdl-fp__price-note">Lun–Ven 9h–18h · Sam 10h–17h</p>
            <ul>
              <li><FicheIcone name="mail" size={18} />E-mail : <b>{EMAIL}</b></li>
              <li><FicheIcone name="pin" size={18} />Épinay : <b>59 avenue Joffre, 93800 Épinay-sur-Seine</b></li>
              <li><FicheIcone name="pin" size={18} />Creil : <b>27 Place Saint-Médard, 60100 Creil</b></li>
              <li><FicheIcone name="check" size={18} />Réponse : <b>sous 24 h ouvrées</b></li>
            </ul>
            <a className="tdl-btn tdl-btn--gold tdl-fp__price-btn" href={`tel:${TEL_HREF}`}>Appeler</a>
            <a className="tdl-btn tdl-btn--outline tdl-fp__price-btn" href="#formulaire">Envoyer un message</a>
          </div>
          <nav className="tdl-fp__toc" aria-label="Sommaire">
            <p>Sur cette page</p>
            <ul>{SOMMAIRE.map(([id, label]) => <li key={id}><a href={`#${id}`}>{label}</a></li>)}</ul>
          </nav>
          <div className="tdl-fp__related">
            <p>Voir aussi</p>
            {[["/formations", "Toutes nos formations"], ["/formations/formation-vtc", "Formation VTC"], ["/formations/formation-taxi-initiale", "Formation Taxi initiale"],
              ["/formations/recuperation-points-de-permis", "Stage de récupération de points"], ["/blog", "Le blog TDL Formation"]].map(([href, label]) => (
              <Link key={href} to={href}>{label}<span aria-hidden="true">→</span></Link>
            ))}
          </div>
        </aside>
      </div>

      <section className="tdl-cta">
        <div className="tdl-container tdl-row-between">
          <div>
            <h2 className="tdl-h2">Une question ? Parlons de votre projet</h2>
            <p>59 avenue Joffre, 93800 Épinay-sur-Seine · 27 Place Saint-Médard, 60100 Creil</p>
          </div>
          <div className="tdl-actions">
            <a className="tdl-btn tdl-btn--dark tdl-btn--lg" href={`tel:${TEL_HREF}`}>{TEL}</a>
            <a className="tdl-btn tdl-btn--outline tdl-btn--lg" href="#formulaire">Envoyer un message</a>
          </div>
        </div>
      </section>

      <FicheFooter />
      <ChatWidget />
    </div>
  );
}
