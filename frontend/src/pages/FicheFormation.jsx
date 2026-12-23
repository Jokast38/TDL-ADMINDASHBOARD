// Fiche formation au design d'Ayoub (maquettes du 18/12/2026, reprises le
// 21/12). Le texte vient de GET /api/formations/fiche/<slug>
// (backend/data/fiches_formations/<slug>.json), le même que celui envoyé à
// Google par services/page_seo.py. Le prix suit la base, les dates viennent
// de l'agenda, les demandes vont dans le CRM.
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "@/lib/api";
import { setPageMeta } from "@/lib/seo";
import { trackLead, newEventId, getFbCookies } from "@/lib/metaPixel";
import { useUpcomingSessions } from "@/components/UpcomingSessions";
import ChatWidget from "@/components/ChatWidget";
import FicheBandeau from "@/components/fiche/FicheBandeau";
import FicheHeader from "@/components/fiche/FicheHeader";
import FicheFooter from "@/components/fiche/FicheFooter";
import FicheReseau from "@/components/fiche/FicheReseau";
import FicheDates from "@/components/fiche/FicheDates";
import FicheCarte from "@/components/fiche/FicheCarte";
import FicheReservation from "@/components/fiche/FicheReservation";
import FicheIcone, { Coche } from "@/components/fiche/FicheIcone";
import { heroForCategory } from "@/constants/formationAssets";
import { CENTRES, TEL, TEL_HREF, centreDeVille, centresDe, euros, sessionFiche } from "@/components/fiche/ficheConfig";
import "@/styles/fiche-formation.css";

const SITE = "https://www.tdl-formation.fr";
const PHONE_RE = /^(0[1-9]\d{8}|\+33[1-9]\d{8})$/;

const SOMMAIRE = [
  { id: "presentation", label: "Présentation" },
  { id: "parcours", label: "Votre parcours" },
  { id: "conditions", label: "Conditions et dossier" },
  { id: "programme", label: "Programme" },
  { id: "examen", label: "L'examen" },
  { id: "formules", label: "Les prix" },
  { id: "dates", label: "Dates et centres" },
  { id: "financement", label: "Financement" },
  { id: "avis", label: "Avis" },
  { id: "faq", label: "Questions fréquentes" },
];

// « Formation VTC » -> « formation VTC » (dans une phrase).
const minuscule = (t) => (/^[A-ZÀ-Ý][a-zà-ÿ]/.test(t || "") ? t.charAt(0).toLowerCase() + t.slice(1) : t || "");

// Apparition au défilement (classe .tdl-motion posée le temps de la page).
function useApparition() {
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return undefined;
    const racine = document.documentElement;
    racine.classList.add("tdl-motion");
    const obs = new IntersectionObserver((entrees) => entrees.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add("is-in"); obs.unobserve(e.target); }
    }), { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
    document.querySelectorAll(".tdl-fp [data-reveal]").forEach((n) => obs.observe(n));
    return () => { obs.disconnect(); racine.classList.remove("tdl-motion"); };
  }, []);
}

// Le prix et le diplôme de la base priment sur le texte de la fiche.
function avecDonneesBase(fiche, formation) {
  const prixUnique = formation.price > 0 && !(formation.formules || []).length;
  const tarif = prixUnique ? `${euros(formation.price)} TTC` : null;
  let facts = (fiche.facts || []).map((x) => (tarif && x.label === "Tarif" ? { ...x, value: tarif } : x));
  if (formation.diplome && !facts.some((x) => x.label === "Diplôme")) {
    facts = [...facts, { icon: "diplome", label: "Diplôme", value: formation.diplome }];
  }
  const price = prixUnique ? { ...fiche.price, amount: formation.price, label: euros(formation.price) } : fiche.price;
  return { ...fiche, facts, price };
}

function DemandeRappel({ prochaine, formation, centres = CENTRES }) {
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
      trackLead({ content_name: "fiche_formation_rappel" }, eventId);
      await api.post("/callback-requests", {
        prenom, nom: reste.join(" "), telephone: champs.phone.trim(),
        interest: formation.category, session: `Rappel — ${formation.title}`,
        message: "Demande de rappel depuis la fiche formation",
        source: "fiche_formation_rappel", page_url: window.location.href,
        event_id: eventId, ...getFbCookies(),
      });
      setEtat({ sent: true, sending: false, error: "" });
    } catch {
      setEtat({ sent: false, sending: false, error: `Envoi impossible. Appelez-nous au ${TEL}.` });
    }
  };

  return (
    <form className="tdl-fp__callback" onSubmit={envoyer} noValidate aria-label="Demande de rappel" data-testid="fiche-rappel">
      {etat.sent ? (
        <div className="tdl-fp__callback-done" role="status">
          <span className="tdl-fp__callback-check"><FicheIcone name="check" size={28} /></span>
          <p><b>C'est noté !</b><br />Un conseiller vous rappelle sous 24h ouvrées.</p>
        </div>
      ) : (
        <>
          <p className="tdl-fp__callback-title">{prochaine ? "Prochaine session" : "Un conseiller vous rappelle"}</p>
          <p className="tdl-fp__callback-date">{prochaine ? prochaine.label : "Dates et devis sur demande"}</p>
          <p className="tdl-fp__callback-where">
            {prochaine ? <>{prochaine.centre} · <a href="#dates">toutes les dates</a></> : centres.map((c) => c.label).join(" · ")}
          </p>
          <label htmlFor="cb-name">Nom et prénom</label>
          <input id="cb-name" type="text" autoComplete="name" value={champs.name} onChange={(e) => setChamps({ ...champs, name: e.target.value })} />
          <label htmlFor="cb-phone">Téléphone</label>
          <input id="cb-phone" type="tel" autoComplete="tel" value={champs.phone} onChange={(e) => setChamps({ ...champs, phone: e.target.value })} />
          {etat.error && <small className="tdl-error">{etat.error}</small>}
          <button type="submit" className="tdl-btn tdl-btn--gold" disabled={etat.sending}>
            {etat.sending ? "Envoi…" : "Être rappelé gratuitement"}
          </button>
          <small className="tdl-fp__callback-note">Sans engagement · ou au <a href={`tel:${TEL_HREF}`}>{TEL}</a></small>
        </>
      )}
    </form>
  );
}

export default function FicheFormation({ fiche: ficheBrute, formation, formations }) {
  const t = useMemo(() => avecDonneesBase(ficheBrute, formation), [ficheBrute, formation]);
  const [etape, setEtape] = useState(0);
  const [module, setModule] = useState(0);
  const [section, setSection] = useState(SOMMAIRE[0].id);
  const { sessions: brutes, loading } = useUpcomingSessions(formation.id);
  useApparition();

  const sessions = useMemo(() => {
    const parCentre = Object.fromEntries(CENTRES.map((c) => [c.id, []]));
    brutes.forEach((s) => { const c = centreDeVille(s.lieu_ville); if (c) parCentre[c.id].push(sessionFiche(s)); });
    return parCentre;
  }, [brutes]);

  const aujourdhui = new Date().toISOString().slice(0, 10);
  const prochaines = CENTRES.map((c) => {
    const s = (sessions[c.id] || []).find((x) => x.status !== "full" && x.startISO >= aujourdhui);
    return s ? { centre: c.city, label: `Du ${s.start} au ${s.end}${s.hours ? ` · ${s.hours}` : ""}` } : null;
  }).filter(Boolean);

  // Centres de la fiche : le CACES n'a lieu qu'à Épinay-sur-Seine (Ayoub, 22/12).
  const centresFiche = centresDe(t.centres);
  const unSeulCentre = centresFiche.length === 1;
  const creilAnnonce = t.centres ? centresFiche.some((c) => c.id === "creil") : /creil/i.test(`${t.h1Suffix || ""} ${t.seo?.title || ""}`);

  const sommaire = SOMMAIRE.filter((s) => (s.id !== "examen" || t.exam) && (s.id !== "formules" || t.pricing)
    && (s.id !== "avis" || (t.reviews || []).length));

  useEffect(() => {
    setPageMeta({ title: t.seo.title, description: t.seo.description, path: `/formations/${formation.slug}` });
  }, [t.seo.title, t.seo.description, formation.slug]);

  // Le formulaire de réservation s'ouvre sur cette formation.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("tdl:select-formation", { detail: { formId: t.formId, type: t.formType } }));
  }, [t.formId, t.formType]);

  useEffect(() => {
    if (!("IntersectionObserver" in window)) return undefined;
    const obs = new IntersectionObserver((entrees) => {
      const visibles = entrees.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (visibles[0]) setSection(visibles[0].target.id);
    }, { rootMargin: "-120px 0px -60% 0px" });
    sommaire.forEach((s) => { const n = document.getElementById(s.id); if (n) obs.observe(n); });
    return () => obs.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formation.slug]);

  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Course", name: t.h1, description: t.seo.description,
        provider: { "@type": "EducationalOrganization", name: "TDL Formation", sameAs: SITE },
        ...(t.price?.amount ? { offers: { "@type": "Offer", price: t.price.amount, priceCurrency: "EUR", category: "Paid" } } : {}),
        hasCourseInstance: [
          { "@type": "CourseInstance", courseMode: "Onsite",
            location: { "@type": "Place", name: "TDL Formation Épinay-sur-Seine", address: "59 Avenue Joffre, 93800 Épinay-sur-Seine" } },
          // Creil seulement pour les fiches qui l'annoncent (pas la VTC en ligne, ni le CACES).
          ...(creilAnnonce ? [{ "@type": "CourseInstance", courseMode: "Onsite",
            location: { "@type": "Place", name: "TDL Formation Creil", address: "27 Place Saint-Médard, 60100 Creil" } }] : []),
        ],
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: t.breadcrumb.map((b, i) => ({ "@type": "ListItem", position: i + 1, name: b.label, item: b.href ? `${SITE}${b.href}` : t.seo.canonical })),
      },
      {
        "@type": "FAQPage",
        mainEntity: t.faq.map((q) => ({ "@type": "Question", name: q.q, acceptedAnswer: { "@type": "Answer", text: q.a } })),
      },
    ],
  };

  const etapes = t.steps || [];
  const examTitre = t.examTitle || `Les épreuves de l'examen ${/^[A-Z]{2,}$/.test(t.category) ? t.category : (t.category || "").toLowerCase()}`;

  return (
    <div className="tdl tdl-fp" data-testid="fiche-formation">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <FicheBandeau />
      <FicheHeader />

      <aside className="tdl-fp__rail" aria-label="Contact rapide">
        <a href="#dates" title="Nos centres"><FicheIcone name="pin" /><span>Nos centres</span></a>
        <Link to="/formations" title="Nos formations"><FicheIcone name="doc" /><span>Nos formations</span></Link>
        <a href="#reservation" title="Nous écrire"><FicheIcone name="mail" /><span>Nous écrire</span></a>
        <a href={`tel:${TEL_HREF}`} title="Appeler"><FicheIcone name="phone" /><span>{TEL}</span></a>
      </aside>

      <nav className="tdl-fp__crumbs" aria-label="Fil d'Ariane">
        <ol className="tdl-container">
          {t.breadcrumb.map((b, i) => (
            <li key={b.label}>
              {b.href ? <Link to={b.href}>{b.label}</Link> : <span aria-current="page">{b.label}</span>}
              {i < t.breadcrumb.length - 1 && <span aria-hidden="true" className="tdl-fp__sep">›</span>}
            </li>
          ))}
        </ol>
      </nav>

      <section className="tdl-fp__hero">
        {/* Même image que l'ancienne fiche (image de la formation, sinon celle de
            sa catégorie) ; voile noir et zoom lent : styles de la maquette. */}
        <div className="tdl-fp__hero-bg" aria-hidden="true">
          <img src={formation.image_url || heroForCategory(formation.category)} alt="" loading="eager" fetchPriority="high" />
        </div>
        <div className="tdl-container tdl-fp__hero-in">
          <div className="tdl-fp__hero-text">
            <span className="tdl-fp__badge">{t.category}</span>
            <h1 className="tdl-fp__h1">{t.h1} <span>{t.h1Suffix}</span></h1>
            <p className="tdl-fp__lead">{t.lead}</p>
            <ul className="tdl-fp__facts">
              {t.facts.map((f) => (
                <li key={f.label}><FicheIcone name={f.icon} /><span><small>{f.label}</small><b>{f.value}</b></span></li>
              ))}
            </ul>
            <div className="tdl-actions">
              <a className="tdl-btn tdl-btn--gold tdl-btn--lg" href="#reservation">Je m'inscris</a>
              <a className="tdl-btn tdl-btn--ghost tdl-btn--lg" href="#programme">Voir le programme</a>
            </div>
          </div>
          <DemandeRappel prochaine={prochaines[0]} formation={formation} centres={centresFiche} />
        </div>
      </section>

      <FicheReseau
        kicker="Nos centres"
        title={<>Votre <span>{minuscule(t.h1)}</span> au nord de Paris</>}
        primary={{ label: "Voir les dates par centre", href: "#dates" }}
        secondary={{ label: "Je m'inscris", href: "#reservation" }}
      >
        <p>
          TDL Formation est un centre agréé par la préfecture et certifié Qualiopi. Nous organisons {t.article || "la"}{" "}
          <strong>{minuscule(t.h1)}</strong>{unSeulCentre ? <> dans notre centre d'<strong>{centresFiche[0].label}</strong></> : <> dans nos deux centres, à <strong>Épinay-sur-Seine (93)</strong> et à{" "}
          <strong>Creil (60)</strong></>}, pour les stagiaires de Paris, de l'Île-de-France et de l'Oise.
        </p>
        <p>{t.networkText || "Plus qu'une préparation à l'examen, nous vous accompagnons jusqu'à la carte professionnelle : financement, dossier ANTS et conseils pour démarrer votre activité."}</p>
      </FicheReseau>

      <div className="tdl-container tdl-fp__body">
        <main className="tdl-fp__main">
          <section id="presentation" className="tdl-fp__sec" data-reveal>
            <h2>{t.presentationTitle || "Présentation de la formation"}</h2>
            {t.presentation.map((p) => <p key={p.slice(0, 40)}>{p}</p>)}
          </section>

          {etapes.length > 0 && (
            <section id="parcours" className="tdl-fp__sec" data-reveal>
              <h2>{t.stepsTitle || "Votre parcours, de l'inscription à la carte pro"}</h2>
              <div className="tdl-fp__steps" style={{ "--progress": etapes.length > 1 ? etape / (etapes.length - 1) : 1 }}>
                <div className="tdl-fp__steps-line" aria-hidden="true"><span /></div>
                <ol>
                  {etapes.map((s, i) => (
                    <li key={s.title}>
                      <button type="button" className={`tdl-fp__step${i === etape ? " is-active" : ""}${i < etape ? " is-done" : ""}`} aria-pressed={i === etape} onClick={() => setEtape(i)}>
                        <span className="tdl-fp__step-n">{i + 1}</span>
                        <span className="tdl-fp__step-t">{s.title}</span>
                        <span className="tdl-fp__step-s">{s.short}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              </div>
              <div key={etape} className="tdl-fp__step-detail" aria-live="polite">
                <b>Étape {etape + 1} · {etapes[etape].title}</b>
                <p>{etapes[etape].detail}</p>
                <div className="tdl-fp__step-nav">
                  <button type="button" className="tdl-btn tdl-btn--outline" disabled={etape === 0} onClick={() => setEtape(etape - 1)}>Étape précédente</button>
                  <button type="button" className="tdl-btn tdl-btn--dark" disabled={etape === etapes.length - 1} onClick={() => setEtape(etape + 1)}>Étape suivante</button>
                </div>
              </div>
            </section>
          )}

          <section id="conditions" className="tdl-fp__sec" data-reveal>
            <h2>Conditions d'accès et dossier d'inscription</h2>
            <div className="tdl-fp__two">
              <div className="tdl-fp__box">
                <h3>Conditions d'accès</h3>
                <ul className="tdl-fp__checks">{t.requirements.access.map((x) => <li key={x}><Coche />{x}</li>)}</ul>
              </div>
              <div className="tdl-fp__box tdl-fp__box--dark">
                <h3>Pièces à fournir</h3>
                <ul className="tdl-fp__checks">{t.requirements.documents.map((x) => <li key={x}><Coche />{x}</li>)}</ul>
              </div>
            </div>
          </section>

          <section id="programme" className="tdl-fp__sec" data-reveal>
            <h2>{t.modulesTitle || `Programme de la ${minuscule(t.h1)}`}</h2>
            <div className="tdl-fp__modules">
              {t.modules.map((m, i) => {
                const ouvert = module === i;
                return (
                  <div key={m.title} className={`tdl-fp__module${ouvert ? " is-open" : ""}`}>
                    <h3>
                      <button type="button" aria-expanded={ouvert} aria-controls={`mod-${i}`} onClick={() => setModule(ouvert ? -1 : i)}>
                        <span className="tdl-fp__module-n">{String(i + 1).padStart(2, "0")}</span>
                        <span className="tdl-fp__module-t">{m.title}</span>
                        {m.hours && <span className="tdl-fp__module-h">{m.hours}</span>}
                        <span className="tdl-fp__module-x" aria-hidden="true" />
                      </button>
                    </h3>
                    <div id={`mod-${i}`} className="tdl-fp__module-body" hidden={!ouvert}>
                      <ul>{m.points.map((p) => <li key={p}>{p}</li>)}</ul>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {t.exam && (
            <section id="examen" className="tdl-fp__sec" data-reveal>
              <h2>{examTitre}</h2>
              <div className="tdl-fp__table-wrap">
                <table className="tdl-fp__table">
                  <thead><tr>{(t.exam.headers || ["Épreuve", "Matière", "Durée", "Coef."]).map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
                  <tbody>
                    {t.exam.rows.map((r) => (
                      <tr key={r.code}>
                        <td><span className="tdl-fp__code">{r.code}</span></td>
                        <td>{r.subject}</td>
                        <td className="tdl-tnum">{r.duration}</td>
                        <td className="tdl-tnum">{r.coef}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="tdl-fp__notes">{t.exam.notes.map((n) => <li key={n}>{n}</li>)}</ul>
              <p className="tdl-fp__source">{t.exam.source}</p>
            </section>
          )}

          {t.pricing && (
            <section id="formules" className="tdl-fp__sec" data-reveal>
              <div className="tdl-price">
                <div className="tdl-price__intro">
                  <h2>{t.h1} <span>les prix</span></h2>
                  {t.pricing.intro.map((p) => <p key={p.slice(0, 40)}>{p}</p>)}
                  <a className="tdl-btn tdl-btn--gold" href="#reservation">Demander un devis gratuit</a>
                </div>
                <div className="tdl-price__table" role="table" aria-label={`Tarifs ${t.h1}`}>
                  <div className="tdl-price__head" role="row">
                    <span role="columnheader" className="tdl-price__corner">Formule</span>
                    {t.pricing.columns.map((c) => <span key={c} role="columnheader">{c}</span>)}
                    <span role="columnheader" className="tdl-price__corner">Prix</span>
                  </div>
                  {t.pricing.rows.map((r, i) => {
                    const contenu = (
                      <>
                        <span role="rowheader" className="tdl-price__name"><b>{r.name}</b><small>{r.sub}</small></span>
                        {r.cells.map((c, j) => <span key={j} role="cell" className="tdl-price__cell" data-label={t.pricing.columns[j]}>{c}</span>)}
                        <span role="cell" className={`tdl-price__amount tdl-tnum${/^\d/.test(r.price) ? "" : " is-text"}`}>
                          {r.current && t.price?.label ? t.price.label : r.price}
                        </span>
                        {r.current && <span className="tdl-price__seal">Cette formation</span>}
                      </>
                    );
                    const props = { role: "row", className: `tdl-price__row is-${r.tone}${r.current ? " is-current" : ""}`, style: { "--d": i } };
                    return r.href?.startsWith("/")
                      ? <Link key={r.name + r.sub} to={r.href} {...props}>{contenu}</Link>
                      : <a key={r.name + r.sub} href={r.href} {...props}>{contenu}</a>;
                  })}
                  <p className="tdl-price__note">{t.pricing.note}</p>
                </div>
              </div>
            </section>
          )}

          <section id="dates" className="tdl-fp__sec" data-reveal>
            <p className="tdl-fp__kicker">Tout savoir sur</p>
            <h2>{t.datesTitle || "Nos prochaines dates de formation"}</h2>
            <FicheDates sessions={sessions} heures={t.sessionHours} formId={t.formId} formType={t.formType} chargement={loading} />
            <FicheCarte title="Nos 2 centres : Île-de-France et Oise" />
          </section>

          <section id="financement" className="tdl-fp__sec" data-reveal>
            <h2>{t.financingTitle || `Financer votre ${minuscule(t.h1)}`}</h2>
            <div className="tdl-fp__fin">
              {t.financing.map((f, i) => <div key={f.title} className="tdl-fp__fin-item" style={{ "--d": i }}><b>{f.title}</b><p>{f.text}</p></div>)}
            </div>
            <p className="tdl-fp__fin-cta">Un conseiller étudie votre éligibilité et monte votre dossier : <a href={`tel:${TEL_HREF}`}>{TEL}</a></p>
          </section>

          {(t.reviews || []).length > 0 && (
            <section id="avis" className="tdl-fp__sec" data-reveal>
              <div className="tdl-fp__reviews-head">
                <h2>Avis de nos stagiaires</h2>
              </div>
              <div className="tdl-fp__reviews">
                {t.reviews.map((r, i) => (
                  <blockquote key={i}><p className="tdl-stars">★★★★★</p><p>{r.text}</p><footer>{r.author}</footer></blockquote>
                ))}
              </div>
            </section>
          )}

          {(t.gallery || []).length > 0 && (
            <section className="tdl-fp__sec" data-reveal aria-label="Galerie">
              <h2>Projetez-vous</h2>
              <div className="tdl-fp__gallery">
                {t.gallery.map((g) => <figure key={g.src}><img src={g.src} alt={g.alt} loading="lazy" /></figure>)}
              </div>
            </section>
          )}

          <section className="tdl-fp__sec tdl-fp__handicap" data-reveal aria-label="Accessibilité">
            <span className="tdl-fp__handicap-ico"><FicheIcone name="access" size={28} /></span>
            <div>
              <h2>Accessibilité</h2>
              <p>{t.handicap.text}</p>
              <p><b>{t.handicap.contact}</b></p>
            </div>
          </section>

          <section id="faq" className="tdl-fp__sec" data-reveal>
            <h2>{t.faqTitle || `Questions fréquentes sur la ${minuscule(t.h1)}`}</h2>
            <div className="tdl-faq">
              {t.faq.map((q) => <details key={q.q}><summary>{q.q}</summary><p>{q.a}</p></details>)}
            </div>
          </section>
        </main>

        <aside className="tdl-fp__side">
          <div className="tdl-fp__price">
            <p className="tdl-fp__price-amount tdl-tnum">{t.price.label}</p>
            <p className="tdl-fp__price-note">{t.price.note}</p>
            <ul>
              {t.facts.slice(0, 4).map((f) => <li key={f.label}><FicheIcone name={f.icon} size={18} />{f.label} : <b>{f.value}</b></li>)}
              {formation.diplome && !t.facts.slice(0, 4).some((f) => f.label === "Diplôme") && <li><FicheIcone name="diplome" size={18} />Diplôme : <b>{formation.diplome}</b></li>}
            </ul>
            {prochaines.length > 0 && (
              <>
                <p className="tdl-fp__price-sessions">Prochaines sessions</p>
                <ul className="tdl-fp__sessions">
                  {prochaines.map((p) => <li key={p.centre}><small>{p.centre}</small>{p.label}</li>)}
                </ul>
                <a href="#dates" className="tdl-fp__all-dates">Voir toutes les dates →</a>
              </>
            )}
            <a className="tdl-btn tdl-btn--gold tdl-fp__price-btn" href="#reservation">Je m'inscris</a>
            <a className="tdl-btn tdl-btn--outline tdl-fp__price-btn" href={`tel:${TEL_HREF}`}>{TEL}</a>
          </div>
          <nav className="tdl-fp__toc" aria-label="Sommaire">
            <p>Sur cette page</p>
            <ul>
              {sommaire.map((s) => (
                <li key={s.id}><a href={`#${s.id}`} className={section === s.id ? "is-active" : ""} aria-current={section === s.id ? "true" : undefined}>{s.label}</a></li>
              ))}
            </ul>
          </nav>
          <div className="tdl-fp__related">
            <p>Voir aussi</p>
            {t.related.map((r) => <Link key={r.label} to={r.href}>{r.label}<span aria-hidden="true">→</span></Link>)}
          </div>
        </aside>
      </div>

      <FicheReservation formations={formations} formIdInitial={t.formId} typeInitial={t.formType} />

      <section className="tdl-cta">
        <div className="tdl-container tdl-row-between">
          <div>
            <h2 className="tdl-h2">{t.h1} à {centresFiche.map((c) => c.city).join(" et ")}</h2>
            <p>{centresFiche.map((c) => c.mapQuery).join(" · ")}</p>
          </div>
          <div className="tdl-actions">
            <a className="tdl-btn tdl-btn--dark tdl-btn--lg" href={`tel:${TEL_HREF}`}>{TEL}</a>
            <a className="tdl-btn tdl-btn--outline tdl-btn--lg" href="#reservation">Réserver ma place</a>
          </div>
        </div>
      </section>

      <FicheFooter />
      <ChatWidget />
    </div>
  );
}
