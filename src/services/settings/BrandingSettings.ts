// BrandingSettings.ts - white-label profiles for invoices and receipts.
// One profile per scope: 'ho' (head office / company) or an office id. Stored locally, like invoices.
// Resolution for a property: its office profile -> HO profile -> company record -> Plot Yangu defaults.

export const WHITE_LABEL_TIERS = ['pro', 'business', 'enterprise', 'custom'] as const;
export const canWhiteLabel = (user?: { tier?: string } | null): boolean =>
  !!user && (WHITE_LABEL_TIERS as readonly string[]).includes(String(user.tier));

/** Strict logo box. Every logo is normalised to PX_W x PX_H and always drawn in PT_W x PT_H on the page. */
export const LOGO_SPEC = {
  PX_W: 600, PX_H: 200,        // stored raster (3:1)
  PT_W: 150, PT_H: 50,         // placement on A4 invoice (points)
  MIN_W: 240, MIN_H: 80,       // reject anything smaller (would print blurry)
  MIN_ASPECT: 1, MAX_ASPECT: 4, // width/height accepted range
  MAX_BYTES: 1_000_000,
  TYPES: ['image/png', 'image/jpeg', 'image/webp'],
} as const;

export interface BrandProfile {
  enabled: boolean;
  displayName: string;
  officeName?: string;
  address?: string;
  phone?: string;
  email?: string;
  website?: string;
  taxPin?: string;
  regNo?: string;
  accent: string;       // #RRGGBB
  logo?: string;        // data:image/png;base64 at LOGO_SPEC.PX_W x PX_H
  footerNote?: string;
}

export type ResolvedBrand = BrandProfile & { whiteLabel: boolean; partyName?: string };

/** The landlord / agency name for documents: HO brand name -> company name -> the owner's own name. Never blank for a signed-in owner. */
export function storedPartyName(): string {
  try {
    const hoName = getBrandProfile('ho');
    if (hoName?.enabled && hoName.displayName?.trim()) return hoName.displayName.trim();
    const co = JSON.parse(localStorage.getItem('currentCompany') || 'null') as { name?: string } | null;
    if (co?.name?.trim()) return co.name.trim();
    const u = JSON.parse(localStorage.getItem('currentUser') || 'null') as { name?: string } | null;
    return (u?.name || '').trim();
  } catch { return ''; }
}

export const DEFAULT_ACCENT = '#7A3E8E';
const key = (scope: string) => `py_brand_v1:${scope || 'ho'}`;

export function getBrandProfile(scope = 'ho'): BrandProfile | null {
  try { const r = localStorage.getItem(key(scope)); return r ? (JSON.parse(r) as BrandProfile) : null; } catch { return null; }
}
export function saveBrandProfile(scope: string, p: BrandProfile): void {
  localStorage.setItem(key(scope), JSON.stringify(p));
}
export function clearBrandProfile(scope: string): void { localStorage.removeItem(key(scope)); }

export const safeHex = (h?: string): string => (/^#[0-9a-f]{6}$/i.test(h || '') ? (h as string) : DEFAULT_ACCENT);

export function resolveBrand(
  user: { tier?: string; name?: string } | null | undefined,
  officeId: string | undefined,
  company?: { name?: string; address?: string; phone?: string; email?: string; website?: string } | null,
): ResolvedBrand {
  const partyName = (company?.name || user?.name || '').trim() || undefined;
  const fallback: ResolvedBrand = {
    partyName, whiteLabel: false, enabled: false, displayName: 'PLOT YANGU', accent: DEFAULT_ACCENT,
    address: company?.address || 'Naivasha, Nakuru, Kenya', phone: company?.phone || '+254 791 286 165',
    email: company?.email || 'info@samuhia.co.ke', website: company?.website,
  };
  if (!canWhiteLabel(user)) return fallback;
  const p = (officeId && getBrandProfile(officeId)?.enabled ? getBrandProfile(officeId) : null) ||
            (getBrandProfile('ho')?.enabled ? getBrandProfile('ho') : null);
  if (p) {
    const ho = getBrandProfile('ho');
    const inherit = (k: keyof BrandProfile) => (p[k] as string | undefined) || (officeId ? (ho?.[k] as string | undefined) : undefined);
    return {
      ...p, whiteLabel: true, accent: safeHex(p.accent),
      logo: p.logo || ho?.logo, taxPin: inherit('taxPin'), regNo: inherit('regNo'), website: inherit('website'),
      footerNote: inherit('footerNote'),
    };
  }
  if (partyName) {
    return { ...fallback, whiteLabel: true, enabled: true, displayName: partyName, accent: DEFAULT_ACCENT };
  }
  return fallback;
}

/** Validates and normalises an uploaded logo into the fixed 600x200 box (contain-fit, white-free transparent padding). */
export async function normalizeLogo(file: File): Promise<{ dataUrl: string; note: string }> {
  if (!(LOGO_SPEC.TYPES as readonly string[]).includes(file.type)) throw new Error('Logo must be PNG, JPG or WebP.');
  if (file.size > LOGO_SPEC.MAX_BYTES) throw new Error('Logo is larger than 1 MB. Export a smaller file.');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Could not read that image.')); i.src = url;
    });
    const { naturalWidth: w, naturalHeight: h } = img;
    if (w < LOGO_SPEC.MIN_W || h < LOGO_SPEC.MIN_H) throw new Error(`Logo too small (${w}x${h}). Minimum is ${LOGO_SPEC.MIN_W}x${LOGO_SPEC.MIN_H}px.`);
    const ar = w / h;
    if (ar < LOGO_SPEC.MIN_ASPECT || ar > LOGO_SPEC.MAX_ASPECT) throw new Error('Logo shape must be between square (1:1) and wide (4:1).');
    const c = document.createElement('canvas'); c.width = LOGO_SPEC.PX_W; c.height = LOGO_SPEC.PX_H;
    const ctx = c.getContext('2d'); if (!ctx) throw new Error('Canvas unavailable.');
    const s = Math.min(LOGO_SPEC.PX_W / w, LOGO_SPEC.PX_H / h);
    const dw = Math.round(w * s), dh = Math.round(h * s);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, Math.round((LOGO_SPEC.PX_W - dw) / 2), Math.round((LOGO_SPEC.PX_H - dh) / 2), dw, dh);
    return { dataUrl: c.toDataURL('image/png'), note: `Fitted ${w}x${h} into ${LOGO_SPEC.PX_W}x${LOGO_SPEC.PX_H}` };
  } finally { URL.revokeObjectURL(url); }
}
