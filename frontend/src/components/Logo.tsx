import { Link } from "react-router-dom";

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <Link to="/" className="brand" aria-label="Star Market home">
      <span className="brand-mark">
        <svg viewBox="0 0 32 32" aria-hidden="true">
          <path d="M16 2.8l3.1 10.1L29.2 16l-10.1 3.1L16 29.2l-3.1-10.1L2.8 16l10.1-3.1L16 2.8z" />
          <circle cx="16" cy="16" r="2.4" />
        </svg>
      </span>
      {!compact && (
        <span className="brand-word">
          star<span>market</span>
        </span>
      )}
    </Link>
  );
}
