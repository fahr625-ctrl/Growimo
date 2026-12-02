#!/bin/bash
set -u
L=/home/team/shared/kontingent-einmalig-2026-10-22/logs
E=/home/team/shared/kontingent-einmalig-2026-10-22/ERGEBNIS-2026-10-22.md
R=/tmp/p3_finalize.txt
: > "$R"

# 1) Cleanup-Evidenz aus dem Auswertungslauf herausziehen
awk '/=== CLEANUP ===/,/FERTIG/' /tmp/p3_eval.txt > "$L/211-p3-nachher-cleanup.txt"
echo "211 lines: $(wc -l < "$L/211-p3-nachher-cleanup.txt")" >> "$R"

# 2) Vollständige Auswertung als Evidenz
cp /tmp/p3_eval.txt "$L/212-p3-nachher-auswertung.txt"
echo "212 lines: $(wc -l < "$L/212-p3-nachher-auswertung.txt")" >> "$R"

# 3) Session-Evidenz (OHNE Ticket/JWT-Inhalt)
{
  echo "P3-Nachher-Beleg — Session-Nachweis (sanitized, keine Token-Inhalte)"
  echo "erzeugt: $(date -u +%FT%TZ)"
  echo "Browser (agent-browser, Session p3n): /app|user_3KbZIeGa0b1MWX0NvZrUCXRcgA8|3523"
  echo "  -> angemeldet als Testkonto, bodyLen 3523 (kein Security-Checkpoint)"
  echo "Sign-in: Clerk sign_in_token auf www.growimo.app (scripts/e2e-testkonto.ts token)"
  echo "Token-Mint: POST https://api.clerk.com/v1/sessions/<id>/tokens"
  echo "  session_id_prefix: sess_3L6mq21"
  echo "  jwt_len: 760"
  echo "  claims(iss/sub/exp): https://clerk.growimo.app | user_3KbZIeGa0b1MWX0NvZrUCXRcgA8 | 60s TTL"
  echo "  -> Server hat die Session verifiziert (sonst kaeme der Teil-1-Fehler)"
} > "$L/213-p3-nachher-session.txt"
echo "213 written" >> "$R"

# 4) Abschnitt anhängen
if grep -q "P3-LIVE-NACHHER-BELEG (2026-10-23)" "$E"; then
  echo "ABSCHNITT BEREITS VORHANDEN — nichts angehaengt" >> "$R"
else
  cat /tmp/p3_section.md >> "$E"
  echo "ABSCHNITT ANGEHAENGT" >> "$R"
fi

echo "ERGEBNIS Zeilen: $(wc -l < "$E")" >> "$R"
echo "--- TAIL ---" >> "$R"
tail -6 "$E" >> "$R"
echo "--- LOGS ---" >> "$R"
ls -1 "$L" | grep "2[0-9][0-9]-p3-nachher" >> "$R"
echo "FERTIG" >> "$R"
