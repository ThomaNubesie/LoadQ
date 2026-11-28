// Raffle-only mode (Thomas, 2026-11-28): while the morning raffle runs — check-in, sealing and
// the draw — a driver who opens LoadQ sees ONLY the raffle screen. Applies to every driver;
// admins may also open the raffle control. Test-mode lots never lock.
//
// The phase comes from the server (loadq_raffle_status, per driver), so the lock follows the
// configured times automatically — including the two-week 06:45 / 07:15 schedule and the
// switch back. Re-checked every 30 s and whenever the app returns to the foreground.
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { RaffleAPI, RAFFLE_ZONE } from "../services/raffle";

const LOCK_PHASES = new Set(["checkin", "sealing", "draw"]);

export function useRaffleLock() {
  const [locked, setLocked] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    let alive = true;
    const check = async () => {
      try {
        const s = await RaffleAPI.status(RAFFLE_ZONE);
        if (!alive) return;
        setIsAdmin(!!s.is_admin);
        // Fail OPEN on any error: never trap a driver on the raffle screen because of a hiccup.
        setLocked(!s.error && !s.test_mode && LOCK_PHASES.has(String(s.phase ?? "")));
      } catch { if (alive) setLocked(false); }
    };
    check();
    const timer = setInterval(check, 30_000);
    const sub = AppState.addEventListener("change", (st) => { if (st === "active") check(); });
    return () => { alive = false; clearInterval(timer); sub.remove(); };
  }, []);

  return { locked, isAdmin };
}
