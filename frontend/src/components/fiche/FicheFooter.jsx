// Pied de page de tout le site public (maquette d'Ayoub du 22/12/2026 :
// « le footer va sur tout le site »). Réseaux sociaux, e-mail, les deux
// centres et le certificat Qualiopi. En plus de la maquette : « FAQ »,
// « Gérer les cookies » (consentement) et la ligne des pages formation, qui
// donne aux landings leurs liens entrants (sinon pages orphelines en SEO).
import { Link } from "react-router-dom";
import { PIED_FORMATIONS, PIED_VILLES, TEL, TEL_HREF } from "@/components/fiche/ficheConfig";
import { InstagramLogo, FacebookLogo, LinkedinLogo, TiktokLogo, YoutubeLogo } from "@phosphor-icons/react";
import { openCookieSettings } from "@/lib/consent";
import "@/styles/tdl-footer.css";

const EMAIL = "contact@tdl-formation.fr";

const RESEAUX = [
  { icon: InstagramLogo, label: "Instagram", href: "https://www.instagram.com/tdlformation_" },
  { icon: FacebookLogo, label: "Facebook", href: "https://www.facebook.com/tdlformationvtc93" },
  { icon: LinkedinLogo, label: "LinkedIn", href: "https://www.linkedin.com/company/tdlformation/" },
  { icon: TiktokLogo, label: "TikTok", href: "https://www.tiktok.com/@tdlformation" },
  { icon: YoutubeLogo, label: "YouTube", href: "https://youtube.com/@tdlformationtaxivtc6584" },
];

const PAGES = [
  { to: "/formations", label: "Toutes nos formations" },
  { to: "/formation-vtc", label: "Devenir chauffeur VTC" },
  { to: "/formation-taxi", label: "Devenir chauffeur de taxi" },
  { to: "/passerelle-taxi-banlieue-parisien", label: "Passerelle Taxi" },
  { to: "/mobilite-taxi", label: "Mobilité Taxi" },
  { to: "/formation-ssiap", label: "Formation SSIAP" },
  { to: "/blog", label: "Blog" },
  { to: "/faq", label: "FAQ" },
  { to: "/contact", label: "Contact" },
];

export default function FicheFooter() {
  return (
    <footer className="tdl-footer" data-testid="site-footer">
      <div className="tdl-container tdl-footer__grid">
        <div>
          <p className="tdl-footer__brand">TDL Formation</p>
          <p>Centre de formation certifié Qualiopi : VTC, Taxi, CACES, SSIAP, ECSR et récupération de points.</p>
          <p className="hp-social">
            {RESEAUX.map((r) => (
              <a key={r.label} href={r.href} target="_blank" rel="noopener noreferrer" aria-label={r.label} title={r.label}>
                <r.icon size={16} weight="fill" aria-hidden="true" />
              </a>
            ))}
          </p>
        </div>
        <nav aria-label="Formations">
          <p className="tdl-footer__title">Formations</p>
          {PIED_FORMATIONS.map((l) => <Link key={l.label} to={l.href}>{l.label}</Link>)}
        </nav>
        <nav aria-label="Villes">
          <p className="tdl-footer__title">Proche de chez vous</p>
          {PIED_VILLES.map((l) => <Link key={l.label} to={l.href}>{l.label}</Link>)}
        </nav>
        <div>
          <p className="tdl-footer__title">Contact</p>
          <address>59 Avenue Joffre, 93800 Épinay-sur-Seine</address>
          <address>27 Place Saint-Médard, 60100 Creil</address>
          <a href={`tel:${TEL_HREF}`} className="tdl-footer__phone">{TEL}</a>
          <a href={`mailto:${EMAIL}`} className="tdl-footer__mail">{EMAIL}</a>
          <p>Lun–Ven 9h–18h · Sam 10h–17h</p>
        </div>
      </div>
      <nav className="tdl-container tdl-footer__pages" aria-label="Pages formation">
        {PAGES.map((p) => <Link key={p.to} to={p.to}>{p.label}</Link>)}
      </nav>
      <div className="tdl-container tdl-footer__bottom">
        <span>
          © {new Date().getFullYear()} TDL Formation · <Link to="/mentions-legales">Mentions légales</Link>
          {" · "}<Link to="/politique-de-confidentialite">Confidentialité</Link>
          {" · "}<a href="/doc/certificat-qualiopi-tdl-formation.pdf" target="_blank" rel="noopener noreferrer" data-testid="footer-qualiopi">Certificat Qualiopi</a>
          {" · "}<button type="button" className="tdl-footer__cookies" onClick={() => openCookieSettings()} data-testid="footer-cookie-settings">Gérer les cookies</button>
        </span>
        <a href="https://kamistreet.fr" rel="noopener">Mobilité électrique : Kami Street</a>
      </div>
    </footer>
  );
}
