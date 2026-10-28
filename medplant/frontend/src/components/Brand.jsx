import { useState } from "react";
import { BRAND } from "../brand";

/** Logo trường; nếu chưa đặt file public/brand/logo.png thì hiện biểu tượng lá của app. */
export function BrandLogo({ size = 44 }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <svg className="brand-mark" width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
        <rect width="48" height="48" rx="10" fill="var(--brand)" />
        <path d="M24 39c0-11 4-19 13-26-13 1-21 8-21 17 0 4 2 7 5 9" fill="var(--leaf-soft)" />
        <path d="M24 39c-1-8 0-15 6-21" stroke="var(--brand)" strokeWidth="2" fill="none" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <img className="brand-mark" src={BRAND.logo} alt={`Logo ${BRAND.schoolShort}`} height={size}
         onError={() => setFailed(true)} />
  );
}

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <div className="footer-brand">
          <BrandLogo size={36} />
          <div>
            <b>{BRAND.faculty}</b>
            <div>{BRAND.school}</div>
          </div>
        </div>
        <p className="footer-slogan">{BRAND.slogan}</p>
        <div className="footer-meta">{BRAND.address}</div>
      </div>
    </footer>
  );
}
