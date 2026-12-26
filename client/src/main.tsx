const BRAND_FAVICON_SVG: string = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120">
  <defs>
    <linearGradient id="ringGradient" x1="12" y1="10" x2="108" y2="110" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#F8FAFC" />
      <stop offset="50%" stop-color="#D4AF6A" />
      <stop offset="100%" stop-color="#94A3B8" />
    </linearGradient>
  </defs>
  <circle cx="60" cy="60" r="56" fill="#0F172A" />
  <circle cx="60" cy="60" r="50.5" fill="none" stroke="url(#ringGradient)" stroke-width="5.5" />
  <rect x="36" y="28" width="48" height="16" rx="4.5" fill="none" stroke="#FFFFFF" stroke-width="6.2" />
  <rect x="32" y="48" width="56" height="17" rx="5" fill="none" stroke="#FFFFFF" stroke-width="6.2" />
  <line x1="60" y1="18" x2="60" y2="73" stroke="#FFFFFF" stroke-width="6.8" stroke-linecap="round" />
  <path d="M34 80 C41 96, 79 96, 86 80" fill="none" stroke="#E6CC91" stroke-width="6.6" stroke-linecap="round" />
  <circle cx="60" cy="80" r="4.4" fill="#E6CC91" />
</svg>`;
const BRAND_FAVICON_HREF: string = `data:image/svg+xml,${encodeURIComponent(BRAND_FAVICON_SVG)}`;

function ensureFaviconLink(rel: string): void {
  const links: HTMLLinkElement[] = Array.from(
    document.head.querySelectorAll<HTMLLinkElement>(`link[rel="${rel}"]`),
  );
  if (links.length === 0) {
    const link: HTMLLinkElement = document.createElement('link');
    link.rel = rel;
    document.head.appendChild(link);
    links.push(link);
  }
  links.forEach((link: HTMLLinkElement) => {
    link.type = 'image/svg+xml';
    link.href = BRAND_FAVICON_HREF;
  });
}

function syncBrandFavicon(): void {
  if (typeof document === 'undefined' || !document.head) return;
  ensureFaviconLink('icon');
  ensureFaviconLink('shortcut icon');
}

syncBrandFavicon();
window.addEventListener('load', syncBrandFavicon, { once: true });
