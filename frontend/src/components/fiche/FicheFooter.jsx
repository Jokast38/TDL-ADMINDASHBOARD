// Pied de page des fiches formation (maquette d'Ayoub), avec le lien vers le
// certificat Qualiopi comme sur le reste du site.
import { Link } from "react-router-dom";
import { PIED_FORMATIONS, PIED_VILLES, TEL, TEL_HREF } from "@/components/fiche/ficheConfig";

export default function FicheFooter() {
  return (
    <footer className="tdl-footer">
      <div className="tdl-container tdl-footer__grid">
        <div>
          <p className="tdl-footer__brand">TDL Formation</p>
          <p>Centre de formation certifié Qualiopi : VTC, Taxi, CACES, SSIAP, ECSR et récupération de points.</p>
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
          <address>59 Avenue Joffre, 93800 Épinay-sur-Seine<br />27 Place Saint-Médard, 60100 Creil</address>
          <a href={`tel:${TEL_HREF}`} className="tdl-footer__phone">{TEL}</a>
          <p>Lun–Ven 9h–18h · Sam 10h–17h</p>
        </div>
      </div>
      <div className="tdl-container tdl-footer__bottom">
        <span>
          © {new Date().getFullYear()} TDL Formation · <Link to="/mentions-legales">Mentions légales</Link>
          {" · "}<Link to="/politique-de-confidentialite">Confidentialité</Link>
          {" · "}<a href="/doc/certificat-qualiopi-tdl-formation.pdf" target="_blank" rel="noopener noreferrer" data-testid="footer-qualiopi">Certificat Qualiopi</a>
        </span>
        <a href="https://kamistreet.fr" rel="noopener">Mobilité électrique : Kami Street</a>
      </div>
    </footer>
  );
}
