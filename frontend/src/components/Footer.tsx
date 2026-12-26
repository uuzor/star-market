import { ArrowUpRight } from "lucide-react";
import { Link } from "react-router-dom";
import { Logo } from "./Logo";

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="footer-top">
        <div className="footer-brand">
          <Logo />
          <p>Prediction markets with real-world resolution, settled on Stellar.</p>
          <span className="footer-pill"><i /> Testnet preview · not audited</span>
        </div>
        <div className="footer-links">
          <div>
            <strong>Product</strong>
            <Link to="/">Markets</Link>
            <Link to="/create">List a market</Link>
            <a href="/#how-it-works">How it works</a>
          </div>
          <div>
            <strong>Build</strong>
            <a href="https://stellar.org" target="_blank" rel="noreferrer">Stellar <ArrowUpRight size={12} /></a>
            <a href="https://www.axelar.network" target="_blank" rel="noreferrer">Axelar <ArrowUpRight size={12} /></a>
            <a href="https://github.com/uuzor/star-market" target="_blank" rel="noreferrer">GitHub <ArrowUpRight size={12} /></a>
          </div>
          <div>
            <strong>Legal</strong>
            <span>Terms</span>
            <span>Privacy</span>
            <span>Risk disclosure</span>
          </div>
        </div>
      </div>
      <div className="footer-wordmark" aria-hidden="true">star<span>market</span></div>
      <div className="footer-bottom">
        <span>© 2026 Star Market</span>
        <span>Direct CTF markets. Official Stellar USDC. No leverage, no liquidations.</span>
        <span>Design cues by <a href="https://github.com/madewithcue/cuedesign" target="_blank" rel="noreferrer">Cue</a></span>
      </div>
    </footer>
  );
}
