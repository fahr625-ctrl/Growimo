# Beta-Rabatt: Coupon-Fallback in src/stripe/checkout.ts (2026-10-06)

**Ziel:** Beta-Nutzer erhalten den 50-%-Rabatt auch dann, wenn kein Promotion-Code existiert (Plattform-Stripe-API kann `promotion_codes` nicht anlegen) — Discount fällt nie mehr still aus. Fail-closed: Discount nur bei `isBeta`.

## Kern-Diff (nur `src/stripe/checkout.ts`)
```diff
+ const couponId = process.env.STRIPE_BETA_COUPON || 'BETA50';
  // (promotionCodes.list → promoId bleibt unverändert)
- ...(isBeta && promoId ? { discounts: [{ promotion_code: promoId }] } : {}),
+ ...(isBeta ? { discounts: [ promoId ? { promotion_code: promoId } : { coupon: couponId } ] } : {}),
```
Coupon-Weg ist der aktuell funktionierende Live-Weg; Promo-Code bleibt bevorzugt, falls künftig vorhanden. Keine weitere Datei geändert.

## Build
`bash build-vercel.sh` → **exit 0**, `.vercel/output/functions/render.func/index.mjs` (4,6 MB) erzeugt.

## Bundle-Nachweis (Server-Bundle, 1 Treffer je Muster)
Fundzeile aus `.vercel/output/functions/render.func/index.mjs`:
```
...isBeta ? { discounts: [promoId ? { promotion_code: promoId } : { coupon: couponId }] } : {},
```
plus `const couponId = process.env.STRIPE_BETA_COUPON || "BETA50";`

## Deploy + Live-Check
`bunx vercel deploy --prebuilt --prod --yes` → **exit 0**, Deployment `site-qzhxyq0t5-growimo.vercel.app` (Inspect-ID `AEwFiqbyP29J2Z16bqXHc4CXfkY8`), „▲ Aliased https://www.growimo.app".
- www.growimo.app → **200**, Deployment-URL → **200**, /app/pricing → **200**
- Byte-Identität: `assets/checkout-BuIhi0gt.js` sha256 lokal = www = Deployment-URL (`f036bae3…4be107`) → www liefert exakt diesen Build.

## Hinweis
Es wurde **nichts committet und nichts gepusht** (`git status`: `src/stripe/checkout.ts` modified, uncommitted). Die Änderung ist live, aber nicht in `master` — bei einem Rebuild aus dem Repo-HEAD ginge sie verloren.
