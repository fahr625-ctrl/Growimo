/**
 * POST /api/foto-pin?name=<Produktname> — Foto zu Pin (ohne Anmeldung)
 * GET  /api/foto-pin?t=<token>   — das fertige Pin-PNG (dieselbe Route, GET)
 *
 * Body: die Bytes des Fotos ROH (image/jpeg, image/png, image/webp) — nicht als
 * Data-URL: als Base64 wären dieselben Bytes 33 % größer und würden die
 * Plattform-Body-Grenze früher sprengen. Deshalb im Browser:
 *   fetch('/api/foto-pin?name=…', { method: 'POST', body: blob })
 *
 * Kein KI-Bild: der Pin wird aus dem Foto komponiert (`pin-render`), der
 * Text-Overlay kommt vom günstigsten Textmodell. Details und Grenzen:
 * src/lib/foto-pin/server.ts.
 */

import { createFileRoute } from '@tanstack/react-router';

import { lieferePinBild, verarbeiteFotoPin } from '../../lib/foto-pin/server';

export const Route = createFileRoute('/api/foto-pin')({
  server: {
    handlers: {
      POST: ({ request }) => verarbeiteFotoPin(request),
      GET: ({ request }) => lieferePinBild(request),
    },
  },
});
