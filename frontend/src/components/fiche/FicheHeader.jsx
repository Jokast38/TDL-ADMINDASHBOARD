// En-tête des fiches formation (maquette d'Ayoub) : méga-menu au survol,
// menu mobile, barre de progression de lecture, barre d'actions mobile.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { MENU, TEL, TEL_HREF } from "@/components/fiche/ficheConfig";
import { Telephone } from "@/components/fiche/FicheIcone";
import "@/styles/tdl-header.css";

const Chevron = () => (
  <svg className="tdl-hd__chev" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m6 9 6 6 6-6" />
  </svg>
);

const Compte = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" />
  </svg>
);

// Lien interne (React Router) ou ancre / lien externe.
function Lien({ href, children, ...rest }) {
  if (href && href.startsWith("/")) return <Link to={href} {...rest}>{children}</Link>;
  return <a href={href} {...rest}>{children}</a>;
}

// En-tête commun à toutes les pages publiques depuis le 21/12.
// `ancre` : cible de « S'inscrire » et « Réserver ma formation »
// (#reservation sur les fiches, #formulaire sur la page contact, le
// formulaire de la page ailleurs) ; null = pas de bouton (tunnel d'inscription).
// `barreMobile` : barre d'actions fixée en bas sur mobile, seulement sur les
// pages qui lui réservent la place (fiches, contact).
export default function FicheHeader({ ancre = "#reservation", barreMobile = true }) {
  const [ouvert, setOuvert] = useState(null);
  const [mobile, setMobile] = useState(false);
  const [panneau, setPanneau] = useState(null);
  const [defile, setDefile] = useState(false);
  const navRef = useRef(null);
  const barreRef = useRef(null);

  useEffect(() => {
    let raf = 0;
    const maj = () => {
      raf = 0;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      if (barreRef.current) barreRef.current.style.transform = `scaleX(${max > 0 ? window.scrollY / max : 0})`;
      setDefile(window.scrollY > 8);
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(maj); };
    maj();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { window.removeEventListener("scroll", onScroll); cancelAnimationFrame(raf); };
  }, []);

  useEffect(() => {
    const clic = (e) => { if (navRef.current && !navRef.current.contains(e.target)) setOuvert(null); };
    const touche = (e) => { if (e.key === "Escape") { setOuvert(null); setMobile(false); } };
    document.addEventListener("mousedown", clic);
    document.addEventListener("keydown", touche);
    return () => { document.removeEventListener("mousedown", clic); document.removeEventListener("keydown", touche); };
  }, []);

  useEffect(() => {
    document.body.style.overflow = mobile ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [mobile]);

  const fermer = () => { setOuvert(null); setMobile(false); };

  return (
    <>
      <header className={`tdl-hd${defile ? " is-scrolled" : ""}`}>
        <span ref={barreRef} className="tdl-hd__progress" aria-hidden="true" />
        <div className="tdl-hd__in">
          <Link to="/" className="tdl-hd__logo" aria-label="TDL Formation – accueil">
            <img src="/logo-tdl.png" alt="" width="40" height="40" />
            <span>TDL Formation</span>
          </Link>
          <nav ref={navRef} className="tdl-hd__nav" aria-label="Navigation principale">
            <ul>
              {MENU.map((m) => (m.columns ? (
                <li key={m.id} className="tdl-hd__item" onMouseEnter={() => setOuvert(m.id)} onMouseLeave={() => setOuvert(null)}>
                  <button type="button" className="tdl-hd__link" aria-expanded={ouvert === m.id} aria-controls={`tdl-mega-${m.id}`}
                    onClick={() => setOuvert(ouvert === m.id ? null : m.id)}>
                    {m.label} <Chevron />
                  </button>
                  <div id={`tdl-mega-${m.id}`} className="tdl-mega" hidden={ouvert !== m.id}>
                    <div className="tdl-mega__cols">
                      {m.columns.map((c) => (
                        <div key={c.title}>
                          <p className="tdl-mega__title">{c.title}</p>
                          <ul>
                            {c.links.map((l) => <li key={l.label}><Lien href={l.href} onClick={fermer}>{l.label}</Lien></li>)}
                          </ul>
                        </div>
                      ))}
                    </div>
                    {m.footer && <Lien className="tdl-mega__footer" href={m.footer.href} onClick={fermer}>{m.footer.label} →</Lien>}
                  </div>
                </li>
              ) : (
                <li key={m.id} className="tdl-hd__item"><Lien className="tdl-hd__link" href={m.href}>{m.label}</Lien></li>
              )))}
            </ul>
          </nav>
          <div className="tdl-hd__actions">
            <a className="tdl-hd__phone" href={`tel:${TEL_HREF}`}><Telephone /> {TEL}</a>
            <Link className="tdl-hd__account" to="/login" aria-label="Espace stagiaire – connexion" title="Espace stagiaire"><Compte /></Link>
            {ancre && <Lien className="tdl-hd__cta" href={ancre}>S'inscrire <span aria-hidden="true">→</span></Lien>}
            <button type="button" className="tdl-hd__burger" aria-label={mobile ? "Fermer le menu" : "Ouvrir le menu"}
              aria-expanded={mobile} aria-controls="tdl-mobile-menu" onClick={() => setMobile(!mobile)}>
              <span /><span /><span />
            </button>
          </div>
        </div>
        <div id="tdl-mobile-menu" className="tdl-mm" hidden={!mobile}>
          <ul>
            {MENU.map((m) => (m.columns ? (
              <li key={m.id}>
                <button type="button" className="tdl-mm__toggle" aria-expanded={panneau === m.id}
                  onClick={() => setPanneau(panneau === m.id ? null : m.id)}>
                  {m.label} <Chevron />
                </button>
                <div hidden={panneau !== m.id} className="tdl-mm__panel">
                  {m.columns.map((c) => (
                    <div key={c.title}>
                      <p className="tdl-mega__title">{c.title}</p>
                      {c.links.map((l) => <Lien key={l.label} href={l.href} onClick={fermer}>{l.label}</Lien>)}
                    </div>
                  ))}
                </div>
              </li>
            ) : (
              <li key={m.id}><Lien className="tdl-mm__link" href={m.href} onClick={fermer}>{m.label}</Lien></li>
            )))}
            <li><Link className="tdl-mm__link" to="/login" onClick={fermer}>Espace stagiaire</Link></li>
          </ul>
        </div>
      </header>
      {barreMobile && ancre && (
        <div className="tdl-mbar" role="navigation" aria-label="Actions rapides">
          <a href={`tel:${TEL_HREF}`} className="tdl-mbar__call"><Telephone /> Appeler</a>
          <Lien href={ancre} className="tdl-mbar__book">Réserver ma formation</Lien>
        </div>
      )}
    </>
  );
}
