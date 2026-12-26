"use client";
// LoadQ — the daily sheet, for a tablet at the pickup point.
//
// The electronic version of the paper LOAD Q form: numbered rows, orange rules,
// one driver per line. It deliberately looks like the paper it replaces.
//
// Typing, not handwriting. Two or three letters and the matching drivers appear
// WITH their car — which is what tells the two Kia Sedona drivers apart, or the
// two Yannicks. The alias table means "sedrona", "pobosky" and "prince" all find
// the right person, and typos fall back to trigram matching.
//
// Gated on `loadq_can_write_list`, NOT on Kolis staff roles: the writer is Thomas
// or Dieudonné, and Dieudonné is not Kolis staff.
//
// Each (zone, destination) is its own numbered line — UG→Montréal #5 and
// UG→Québec #5 are different cars, which is why the picker sets both.
//
// It never replaces the line. Drivers also sign themselves in through the app, so
// every action here touches ONE row; a whole-line replace would delete a
// self-joined driver mid-load, which has already happened once.
import { ask, askPrompt, AskHost } from "@/components/Ask";
import { DriverProfile } from "@/components/DriverProfile";
import { DOC_KINDS, uploadDriverDoc } from "@/components/DriverDocs";
import { CarPicker, COLOR_EN } from "@/components/CarPicker";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { getVehicleImageUrl } from "@/lib/vehicleImage";
import { SeatStrip, SeatPanel, DepartureReceipt, type CarSeats } from "@/components/Seats";
import { Departures } from "@/components/Departures";
import { MeView } from "@/components/MeView";
import { RaffleTestBanner } from "@/components/RaffleTestBanner";
import { UndoHistory } from "@/components/UndoHistory";
import { DayPeople } from "@/components/DayPeople";
import { FindCustomer } from "@/components/FindCustomer";
import { ReviewsPage } from "@/components/Reviews";
import { LoadingStats } from "@/components/LoadingStats";
import { Wordmark, ConcordFooter, BRAND_AZURE } from "@/components/Brand";
import InteracCentral from "@/components/InteracCentral";
import { RafflePanel, useRaffleAdmin } from "@/components/RafflePanel";
import {
  Search, X, ArrowLeftRight, ArrowUpDown, Undo2, LogOut, RefreshCw, KeyRound,
  UserPlus, ShieldAlert, WifiOff, Camera, Check, Sun, SunMoon, Moon,
  UserRound, Phone, UserX, UserCheck, CreditCard, Siren, BarChart3, Timer, Trash2, Play, Clock,
} from "lucide-react";

// Three themes, chosen on the tablet and remembered there. A parking lot at
// midday and a car at dusk are different rooms, so the writer picks.
//   light  — like the printed form; most legible in direct sun
//   medium — LoadQ black header, white rows: brand up top, paper below
//   dark   — the LoadQ app palette, easiest on the eyes at night
export type ThemeName = "light" | "medium" | "dark";
export type Palette = {
  ink: string; ink2: string; faint: string; line: string; rule: string;
  ruleSoft: string; bg: string; sheet: string; band: string; bandInk: string;
  strip: string; loadRow: string; green: string; red: string; amber: string;
};

const THEMES: Record<ThemeName, Palette> = {
  light: {
    ink: "#1A1917", ink2: "#6B6863", faint: "#A8A29A", line: "#EAE4DA",
    rule: "#D2601A", ruleSoft: "#F5E4D6", bg: "#F4F1EC", sheet: "#FFFFFF",
    // The band was #D2601A. The wordmark's Q is always #FF8A1A, and orange-on-orange is a
    // 1.6:1 contrast — the Q disappeared into the band. All three themes now carry the mark
    // on ink, which is where the app puts it. The orange stays where it belongs: the rules
    // between the rows, which is what makes this look like the paper form.
    band: "#0B0C0F", bandInk: "#FFFFFF", strip: "#FDF7F2", loadRow: "#F2FAF5",
    green: "#1F8A55", red: "#B4431F", amber: "#B4801F",
  },
  medium: {
    ink: "#1A1917", ink2: "#6B6863", faint: "#A8A29A", line: "#EAE4DA",
    rule: "#F97316", ruleSoft: "#EFE7DE", bg: "#F4F1EC", sheet: "#FFFFFF",
    band: "#0B0C0F", bandInk: "#F97316", strip: "#FBF7F3", loadRow: "#F2FAF5",
    green: "#1F8A55", red: "#B4431F", amber: "#B4801F",
  },
  dark: {
    ink: "#FFFFFF", ink2: "#8A909C", faint: "#6B7280", line: "#232833",
    rule: "#F97316", ruleSoft: "#232833", bg: "#000000", sheet: "#0B0C0F",
    band: "#0B0C0F", bandInk: "#F97316", strip: "#12141A", loadRow: "#141A16",
    green: "#34D399", red: "#F87171", amber: "#FBBF24",
  },
};

const ThemeCtx = createContext<Palette>(THEMES.medium);
const useC = () => useContext(ThemeCtx);

function useThemeName(): [ThemeName, (t: ThemeName) => void] {
  const [name, setName] = useState<ThemeName>("medium");
  useEffect(() => {
    try {
      const v = localStorage.getItem("loadq-sheet-theme") as ThemeName | null;
      if (v && THEMES[v]) setName(v);
    } catch { /* private browsing — keep the default */ }
  }, []);
  const set = (t: ThemeName) => {
    setName(t);
    try { localStorage.setItem("loadq-sheet-theme", t); } catch { /* ignore */ }
  };
  return [name, set];
}

type Row = {
  entry_id: string; position: number; status: string; driver_id: string; name: string;
  make: string | null; model: string | null; color: string | null; seats: number | null;
  plate: string | null; car: string | null; placeholder_plate: boolean;
  verified: boolean; self_joined: boolean; added_by_name: string | null;
  return_zone: string | null;
  urgence?: boolean; capacity?: number;
  urgence_hold?: boolean; urgence_start_at?: string | null; loading_pinned?: boolean;   // 2026-12-20
  vehicle_too_old?: boolean; vehicle_year?: number | null;   // PTC licence: > 10 model years, refused from 2027-01-19
};
type Line = {
  zone_id: string; zone_name: string | null; destination: string;
  destination_name: string; cars: number; seats: number; trips_30d: number;
};
// A passenger who has asked for a seat on this line and is still waiting.
// `stall` says why they have not moved; `blocks_dispatch` means nothing will
// move them on its own — see loadq_sheet_requests.
type Req = {
  request_id: string; kind: string; status: string; name: string;
  phone: string | null; email: string | null; pickup: string;
  seats: number; off_route_km: number | null; fare_cents: number | null;
  pay_ref: string | null; payment_method: string | null; payment_status: string | null;
  scheduled_date: string | null; created_at: string; waiting_minutes: number;
  unmatched: boolean; driver_name: string | null; stall: string;
  blocks_dispatch: boolean; offers_made: number;
};
// Someone the writer marked absent today and who has not been put back yet.
type Absent = {
  driver_id: string; name: string; was_position: number | null;
  at: string; minutes_ago: number; marked_by: string | null; note: string | null;
};
type Hit = {
  driver_id: string; name: string; car: string | null; make: string | null; model: string | null;
  color: string | null; seats: number | null; has_car: boolean; matched_alias: string | null;
  on_line: string | null; fuzzy?: boolean; blocked?: boolean;
  vehicles: { vehicle_id: string; car: string; plate: string; color: string; seats: number; is_default: boolean }[];
};

export default function SheetPage() {
  const [theme, setTheme] = useThemeName();
  return (
    <ThemeCtx.Provider value={THEMES[theme]}>
      <Sheet theme={theme} setTheme={setTheme} />
      <AskHost />
    </ThemeCtx.Provider>
  );
}

function Sheet({ theme, setTheme }: { theme: ThemeName; setTheme: (t: ThemeName) => void }) {
  const C = useC();
  const [me, setMe] = useState<any>(null);
  const [profileFor, setProfileFor] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const raffle = useRaffleAdmin();
  const [raffleOpen, setRaffleOpen] = useState(false);
  const [line, setLine] = useState<Line | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  // Ottawa label per driver (UG → Montréal daily rules) and the 14:00 roll call state.
  const [ottawa, setOttawa] = useState<Record<string, { ottawa: boolean }>>({});
  // Urgence cars sit below 1 and show « U1 », « U2 » (2026-12-12): nobody else is renumbered until 14:00.
  const urgRank = rows.filter((x) => x.position <= 0).map((x) => x.position).sort((a, b) => a - b);
  const num = (r: { position: number }) => r.position <= 0 ? `U${urgRank.indexOf(r.position) + 1}` : String(r.position);
  // « ⇄ partner · HH:MM » on both rows of a swap, until midnight (2026-12-11, option A)
  const [swaps, setSwaps] = useState<Record<string, { other_name: string; at: string }>>({});
  // GPS arrival / departure at this lot today, per driver (loadq_lot_visits).
  const [lotTimes, setLotTimes] = useState<Record<string, { arrived: string | null; left: string | null; here: boolean }>>({});
  const [roll, setRoll] = useState<any>(null);
  const [rollOpen, setRollOpen] = useState(false);
  const [reqs, setReqs] = useState<Req[]>([]);
  const [absent, setAbsent] = useState<Absent[]>([]);
  // Today's partis / supprimés for this line (absents keep their own list with « Réinsérer ») — 2026-12-20
  const [removed, setRemoved] = useState<{ kind: "parti" | "absent" | "supprime"; driver_id: string; driver_name: string; from_pos: number | null; actor_name: string | null; at: string; note: string | null }[]>([]);
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(true);
  const [toast, setToast] = useState<{ msg: string; undo?: () => void; bad?: boolean } | null>(null);
  const [newFor, setNewFor] = useState<string | null>(null);   // prefilled name for onboarding
  const [swapFrom, setSwapFrom] = useState<Row | null>(null);  // first half of a two-tap swap
  const [seats, setSeats] = useState<Map<string, CarSeats>>(new Map());
  const [seatFor, setSeatFor] = useState<Row | null>(null);    // car whose seats are open
  const [findOpen, setFindOpen] = useState(false);              // driver search → profile
  const [custOpen, setCustOpen] = useState(false);              // client search → profile / new client (2026-12-08)
  const [meOpen, setMeOpen] = useState(false);                  // « écrit par » → my profile + history, on top
  const [statsOpen, setStatsOpen] = useState(false);            // admins: loading-time analysis for this lot
  const [histOpen, setHistOpen] = useState(false);              // principal admin: history + undo
  const [peopleOpen, setPeopleOpen] = useState(false);          // principal admin: who worked on a day
  const [reviewsOpen, setReviewsOpen] = useState(false);        // principal admin: clients' reviews of drivers (2026-12-10)
  // Red counter: new negative reviews (1–2 stars) since « Avis » was last opened.
  const [negNew, setNegNew] = useState(0);
  useEffect(() => {
    if (!raffle.l?.is_lead) return;
    const f = () => supabase.rpc("loadq_reviews_alert").then(({ data }) => setNegNew(data?.ok ? Number(data.new_negative ?? 0) : 0));
    f(); const iv = setInterval(f, 60_000); return () => clearInterval(iv);
  }, [raffle.l?.is_lead, reviewsOpen]);
  const [receipt, setReceipt] = useState<{ r: any; entry: string } | null>(null);
  const [canGrant, setCanGrant] = useState(false);              // may grant an urgence
  const [urgFor, setUrgFor] = useState<UrgTarget | null>(null);   // driver the urgence dialog is open for
  // 2026-12-24 (Thomas): the central Interac switch lives on the sheet (lead only) — green dot = central ON.
  const [interacOpen, setInteracOpen] = useState(false);
  const [interacOn, setInteracOn] = useState<boolean | null>(null);
  useEffect(() => {
    if (!raffle.l?.is_lead) return;
    supabase.rpc("loadq_interac_central_get").then(({ data }) => { if (data?.ok) setInteracOn(!!data.on); });
  }, [raffle.l?.is_lead]);
  // Hooks must stay above every early return (a hook placed lower crashed the page — 2026-12-20).
  const [startFor, setStartFor] = useState<Row | null>(null);    // urgence whose start (now / time / hold) is being set

  const say = (msg: string, opts: { undo?: () => void; bad?: boolean } = {}) => {
    setToast({ msg, ...opts });
    window.setTimeout(() => setToast((t) => (t?.msg === msg ? null : t)), opts.undo ? 10000 : 4500);
  };

  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    setOnline(navigator.onLine);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);

  useEffect(() => {
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setReady(true); return; }
      const { data } = await supabase.rpc("loadq_list_writer_me");
      setMe(data);
      // Urgence is granted by a short list of people (loadq_urgence_granter), not every writer.
      supabase.rpc("loadq_urgence_me").then(({ data: u }) => setCanGrant(!!u?.can_grant), () => setCanGrant(false));
      if (data?.can_write) {
        const { data: ls } = await supabase.rpc("loadq_sheet_lines");
        const list = (ls ?? []) as Line[];
        setLines(list);
        setLine(list[0] ?? null);
      }
      setReady(true);
    })();
  }, []);

  // Each refresh gets a number; an answer that comes back after a newer one started is dropped,
  // and a FAILED refresh keeps what is on screen (2026-11-29: the sheet went blank and came back —
  // a failed call (weak network, token renewal) returned nothing and wiped the list).
  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    if (!line) return;
    const seq = ++loadSeq.current;
    const [{ data, error: sheetErr }, { data: rq }, { data: ab }, { data: st }] = await Promise.all([
      supabase.rpc("loadq_sheet", { p_zone: line.zone_id, p_dest: line.destination }),
      supabase.rpc("loadq_sheet_requests", { p_zone: line.zone_id, p_dest: line.destination }),
      supabase.rpc("loadq_list_absent_today", { p_zone: line.zone_id, p_dest: line.destination }),
      // one call for every car's seats — a dozen round trips on a tethered tablet otherwise
      supabase.rpc("loadq_sheet_seats", { p_zone: line.zone_id, p_dest: line.destination }),
    ]);
    if (seq !== loadSeq.current) return true;            // a newer refresh is on its way
    if (sheetErr || !Array.isArray(data)) return false;  // keep the list on screen; next refresh retries
    setRows(data as Row[]);
    const ids = (data as Row[]).map((r) => r.driver_id);
    supabase.rpc("loadq_swaps_today", { p_zone: line.zone_id, p_dest: line.destination }).then(({ data: sw }) => {
      if (seq !== loadSeq.current || !Array.isArray(sw)) return;
      const m: Record<string, { other_name: string; at: string }> = {};
      for (const x of sw as any[]) m[x.driver_id] = { other_name: x.other_name, at: x.at };
      setSwaps(m);
    });
    const [{ data: ot }, { data: rc }, { data: lt }] = await Promise.all([
      ids.length ? supabase.rpc("loadq_ottawa_flags", { p_ids: ids }) : Promise.resolve({ data: {} } as any),
      supabase.rpc("loadq_rollcall_state", { p_zone: line.zone_id, p_dest: line.destination }),
      ids.length ? supabase.rpc("loadq_lot_times", { p_zone: line.zone_id, p_ids: ids }) : Promise.resolve({ data: {} } as any),
    ]);
    if (seq !== loadSeq.current) return;
    if (ot) setOttawa(ot);
    if (lt) setLotTimes(lt);
    setRoll(rc?.ok && rc.applies ? rc : null);
    if (Array.isArray(rq)) setReqs(rq as Req[]);
    if (Array.isArray(ab)) setAbsent(ab as Absent[]);
    supabase.rpc("loadq_list_removed_today", { p_zone: line.zone_id, p_dest: line.destination }).then(({ data: rm }) => {
      if (seq === loadSeq.current && Array.isArray(rm)) setRemoved(rm as any);
    });
    if (st?.ok) setSeats(new Map((st.cars as CarSeats[]).map((c) => [c.entry_id, c])));
    return true;
  }, [line]);

  // The refresh button (2026-12-11, Thomas: "when i hit the refresh button it does not refresh"): it did reload, silently,
  // on a 17-px icon, and a failed reload kept the old list without a word. Now: big target, spins, says when, says if it failed,
  // and Départs reloads too. A failed reload offers a full page reload (expired session, new version).
  const [refreshing, setRefreshing] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null);
  const manualRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    const ok = await load();
    setRefreshTick((n) => n + 1);
    setRefreshing(false);
    if (ok) setRefreshedAt(new Date().toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
    else if (await ask.confirm("La liste n'a pas pu être actualisée (connexion ou session).\n\nRecharger la page ?", { ok: "Recharger" })) location.reload();
  };

  useEffect(() => { load(); }, [load]);
  // The 14:00 window opens on the clock, not on a data change: re-check every minute.
  useEffect(() => { const t = setInterval(() => load(), 60_000); return () => clearInterval(t); }, [load]);
  // A seat waiting for Interac turns green when the transfer lands (matched on the server):
  // check every 10 s while any seat on the line is still owing.
  const anyOwing = Array.from(seats.values()).some((c) => c.seats.some((x) => x.status !== "paid"));
  useEffect(() => {
    if (!anyOwing) return;
    const t = setInterval(() => load(), 10_000);
    return () => clearInterval(t);
  }, [anyOwing, load]);

  // The sheet is shared: someone else may add, and drivers sign themselves in.
  useEffect(() => {
    if (!line) return;
    const ch = supabase.channel(`sheet_${line.zone_id}_${line.destination}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "queue_entries" }, () => load())
      // a passenger booking is the other thing that changes without us
      .on("postgres_changes", { event: "*", schema: "public", table: "loadq_ride_requests" }, () => load())
      .subscribe();
    return () => { ch.unsubscribe(); };
  }, [line, load]);

  if (!ready) return <Center><span style={{ color: C.faint }}>Chargement…</span></Center>;
  if (!me) return <SignIn />;
  if (!me.can_write) return (
    <Center>
      <b style={{ fontSize: 19 }}>Pas d'accès à la feuille</b>
      <div style={{ color: C.ink2, marginTop: 8, maxWidth: 400, textAlign: "center", lineHeight: 1.55 }}>
        Ce compte ne peut pas écrire la feuille du jour. Demandez à Thomas de vous ajouter.
      </div>
      <SignOut />
    </Center>
  );

  const cancelUrgence = async (r: Row) => {
    if (!await ask.confirm(`Annuler l'urgence de ${r.name} ? Elle ne comptera pas dans sa limite. Il reprend son numéro${r.position <= 0 ? "" : ` (#${r.position})`}.`)) return;
    const { data } = await supabase.rpc("loadq_list_urgence_cancel", { p_entry: r.entry_id });
    if (!data?.ok) return say(urgErr(data), { bad: true });
    say(`Urgence annulée pour ${r.name}.`); load();
  };

  // 2026-12-20 (Thomas): when an urgence starts loading (now / at a time / on hold), and who is loading.
  const setLoading = async (r: Row) => {
    const cur = rows.find((x) => x.status === "loading" && x.entry_id !== r.entry_id);
    if (!await ask.confirm(`Mettre ${r.name} EN CHARGEMENT ?${cur ? `\n\n${cur.name} arrête de charger et garde son numéro (ses passagers gardent leur place).` : ""}\n\nIl reste en chargement jusqu'à son départ, même si la file bouge.`, { ok: "Mettre en chargement" })) return;
    const { data } = await supabase.rpc("loadq_list_set_loading", { p_entry: r.entry_id });
    if (!data?.ok) return say(data?.error === "not_allowed" ? "Seuls l'admin principal et les donneurs d'urgence peuvent choisir qui charge." : err(data?.error), { bad: true });
    say(`${r.name} est en chargement${data.previous ? ` (à la place de ${data.previous})` : ""}.`); load();
  };

  const nextPos = (rows.reduce((m, r) => Math.max(m, r.position), 0) || 0) + 1;

  // « Parti » (Thomas, 2026-12-08): one button, whether he left with passengers or without.
  // Either way he cannot rejoin THIS lot for 8 hours (database) — only the principal admin can put him back.
  const depart = async (r: Row) => {
    const car = seats.get(r.entry_id);
    const unmarked = car?.seats.filter((s) => s.status !== "paid" && !s.pay_intent).length ?? 0;
    if (unmarked > 0) { setSeatFor(r); return say(`${unmarked} place(s) sans mode de paiement — choisissez Interac ou Comptant.`, { bad: true }); }
    const live = car?.seats.length ?? 0;
    const owing = car?.seats.filter((s) => s.status !== "paid").length ?? 0;
    const back = new Date(Date.now() + 8 * 3600_000).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit" });
    if (!await ask.confirm(
      `${r.name} est parti ${live ? `avec ${live} client(s)` : "sans passagers"} ?\n\n` +
      `Il ne pourra pas revenir sur la file de ce lot avant ${back} (8 h).` +
      (owing ? `\n${owing} place(s) non payée(s) — encaissées en route.` : ""), { ok: "Parti" })) return;
    setBusy(true);
    let data: any;
    if (live === 0) {
      ({ data } = await supabase.rpc("loadq_list_parti", { p_entry: r.entry_id, p_note: null }));
      // passengers boarded through the app (no sheet seats): that is a departure
      if (data?.error === "passengers_aboard") ({ data } = await supabase.rpc("loadq_list_depart", { p_entry: r.entry_id }));
    } else {
      ({ data } = await supabase.rpc("loadq_list_depart", { p_entry: r.entry_id, p_seats: live }));
    }
    setBusy(false);
    if (!data?.ok) return say(err(data?.error), { bad: true });
    await load();
    if (live) { setReceipt({ r: data.receipt, entry: r.entry_id }); return; }
    say(`${r.name} — parti (retour possible à ${back})`, {
      // A mis-tap: the writer who marked it may lift it within 2 minutes, then he goes back where he was.
      undo: async () => {
        const c = await supabase.rpc("loadq_list_parti_cancel", { p_driver: r.driver_id, p_zone: line!.zone_id });
        if (!c.data?.ok) { setToast(null); return say(err(c.data?.error), { bad: true }); }
        await supabase.rpc("loadq_list_add", { p_zone: line!.zone_id, p_dest: line!.destination, p_driver: r.driver_id, p_vehicle: null, p_pos: r.position });
        setToast(null); load();
      },
    });
  };

  // « Supprimer » — the row was a mistake: gone, nothing recorded, he may rejoin at once.
  const remove = async (r: Row) => {
    if (!await ask.confirm(`Supprimer ${r.name} de la file ?\n\nÀ utiliser pour une erreur d'inscription : rien n'est enregistré contre lui et il peut revenir tout de suite.`, { ok: "Supprimer" })) return;
    const { data } = await supabase.rpc("loadq_list_delete", { p_entry: r.entry_id });
    if (!data?.ok) return say(err(data?.error), { bad: true });
    say(`${r.name} supprimé de la file.`); load();
  };

  // « + Temps » on the loading car: moves his timer, the close watchdog and the sheet together.
  const addTime = async (r: Row) => {
    const v = await askPrompt(`Temps de chargement pour ${r.name}.\nMinutes à ajouter (ex. 15), ou à retirer (ex. -10) :`, "15");
    if (v === null) return;
    const n = parseInt(v.replace(/[^0-9-]/g, ""), 10);
    if (!n) return say(err("no_minutes"), { bad: true });
    const { data } = await supabase.rpc("loadq_list_add_time", { p_entry: r.entry_id, p_minutes: n });
    if (!data?.ok) return say(err(data?.error), { bad: true });
    say(`${r.name} — ${n > 0 ? "+" : ""}${n} min de chargement.`); load();
  };

  // Switching two drivers around is two taps, not a typed number: tap ⇄ on one
  // row, tap ⇄ on the other. It SWAPS the two numbers and leaves every other
  // row — and every deliberate gap, like the #11 held open on 3 September —
  // exactly where it was. `loadq_admin_move` renumbers 1..N and would close
  // those holes, which is why the button no longer calls it.
  const swap = async (r: Row) => {
    if (!swapFrom) { setSwapFrom(r); return; }
    if (swapFrom.entry_id === r.entry_id) { setSwapFrom(null); return; }   // tapped again: cancel
    const a = swapFrom;
    setSwapFrom(null);
    let code: string | null = null;
    if (!me.is_admin) {
      code = await askPrompt(`Échanger #${num(a)} ${a.name} et #${num(r)} ${r.name}.\nCode d'autorisation :`);
      if (!code) return;
    }
    setBusy(true);
    const { data } = await supabase.rpc("loadq_list_swap", { p_a: a.entry_id, p_b: r.entry_id, p_code: code });
    setBusy(false);
    if (!data?.ok) {
      return say(data?.error === "too_many_attempts"
        ? `Trop de codes erronés. Réessayez dans ${data.retry_after_minutes} min.` : err(data?.error), { bad: true });
    }
    say(`${data.a.driver} #${data.a.from}→#${data.a.to} · ${data.b.driver} #${data.b.from}→#${data.b.to}`);
    load();
  };

  // Not at the lot when their turn came. They come off the line completely —
  // no number held, nobody stuck behind them — and if they were loading, the
  // next car starts immediately. Writer-gated: if this needed an admin, the
  // line would stall every time Thomas is unreachable.
  const markAbsent = async (r: Row) => {
    if (!await ask.confirm(`Marquer ${r.name} (#${num(r)}) ABSENT ?\n\nIl sort de la liste. Un admin pourra le remettre à son retour.`)) return;
    const note = await askPrompt("Note (facultatif) — pourquoi est-il absent ?") || null;
    setBusy(true);
    const { data } = await supabase.rpc("loadq_list_absent", { p_entry: r.entry_id, p_note: note });
    setBusy(false);
    if (!data?.ok) return say(err(data?.error), { bad: true });
    await load();
    say(data.now_loading
      ? `${r.name} absent — #${data.now_loading.position} ${data.now_loading.name} charge maintenant`
      : `${r.name} marqué absent`);
  };

  // Putting someone back into a numbered queue takes a place from everyone
  // behind them, so this one needs an admin or the twice-daily code.
  const reinsert = async (a: Absent) => {
    const to = await askPrompt(
      `Réinsérer ${a.name}.\nIl était au #${a.was_position ?? "?"}.\n\nÀ quel numéro ? (vide = à la fin)`,
      a.was_position ? String(a.was_position) : "");
    if (to === null) return;
    let code: string | null = null;
    if (!me.is_admin) {
      code = await askPrompt("Code d'autorisation (change deux fois par jour) :");
      if (!code) return;
    }
    setBusy(true);
    const { data } = await supabase.rpc("loadq_list_reinsert", {
      p_driver: a.driver_id, p_zone: line!.zone_id, p_dest: line!.destination,
      p_pos: to.trim() === "" ? null : Number(to.trim()), p_code: code,
    });
    setBusy(false);
    if (!data?.ok) {
      return say(data?.error === "too_many_attempts"
        ? `Trop de codes erronés. Réessayez dans ${data.retry_after_minutes} min.` : err(data?.error), { bad: true });
    }
    say(`${data.driver} remis au #${data.position}${data.same_place ? " (sa place)" : ""}`);
    load();
  };

  const move = async (r: Row) => {
    const to = await askPrompt(`Déplacer ${r.name} du #${num(r)} vers quel numéro ?`);
    if (!to || !/^\d+$/.test(to.trim())) return;
    let code: string | null = null;
    if (!me.is_admin) {
      code = await askPrompt("Code d'autorisation (change deux fois par jour) :");
      if (!code) return;
    }
    setBusy(true);
    const { data } = await supabase.rpc("loadq_list_move", {
      p_entry: r.entry_id, p_new_pos: Number(to.trim()), p_code: code,
    });
    setBusy(false);
    if (!data?.ok) {
      return say(data?.error === "too_many_attempts"
        ? `Trop de codes erronés. Réessayez dans ${data.retry_after_minutes} min.` : err(data?.error), { bad: true });
    }
    say(`${data.driver} : #${data.from} → #${data.to}`);
    load();
  };

  return (
    <div style={{ background: C.bg, minHeight: "100vh", padding: 12, fontFamily: "-apple-system,Inter,Segoe UI,Roboto,sans-serif", color: C.ink }}>
      <div style={{ maxWidth: 1000, margin: "0 auto", background: C.sheet, borderRadius: 14, overflow: "hidden", boxShadow: "0 8px 30px rgba(0,0,0,.10)" }}>

        {raffleOpen && <RafflePanel onClose={() => { setRaffleOpen(false); raffle.load(); }} />}
        {interacOpen && (
          <div onClick={() => setInteracOpen(false)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.45)", zIndex: 60, display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "70px 14px" }}>
            <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 16, padding: 16, width: "min(560px, 100%)", boxShadow: "0 12px 40px rgba(0,0,0,.3)" }}>
              <InteracCentral onChange={(on) => setInteracOn(on)} />
              <div style={{ textAlign: "right" }}>
                <button onClick={() => setInteracOpen(false)} style={{ border: 0, background: "#EEF0F3", color: "#15171C", borderRadius: 9, padding: "9px 16px", fontWeight: 800, fontSize: 14, cursor: "pointer" }}>Fermer</button>
              </div>
            </div>
          </div>)}
        <div style={{ background: C.band, color: C.bandInk, padding: "13px 18px", display: "flex", alignItems: "center", gap: 13, flexWrap: "wrap" }}>
          <Wordmark on={C.band} size={21} />
          {/* The incident register is the other thing the writer needs at the
              kerb, so it is one tap away rather than another app. */}
          <Link href="/sheet/incident" style={{ textDecoration: "none", color: "#8A909C", fontSize: 13.5, fontWeight: 700, padding: "7px 12px", borderRadius: 9, background: "rgba(255,255,255,.08)" }}>
            Registre d'incident
          </Link>
          <Link href="/rules" style={{ textDecoration: "none", color: "#8A909C", fontSize: 13.5, fontWeight: 700, padding: "7px 12px", borderRadius: 9, background: "rgba(255,255,255,.08)" }}>
            Règlement
          </Link>
          <Link href="/sheet/acces" style={{ textDecoration: "none", color: "#8A909C", fontSize: 13.5, fontWeight: 700, padding: "7px 12px", borderRadius: 9, background: "rgba(255,255,255,.08)" }}>
            Abonnements
          </Link>
          {/* History with « Annuler » — principal admin only (2026-12-08). */}
          {raffle.l?.is_lead && line && (
            <span onClick={() => setHistOpen(true)} title="Historique des actions — annuler"
              style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", color: "#8A909C", fontSize: 13.5, fontWeight: 700, padding: "7px 12px", borderRadius: 9, background: "rgba(255,255,255,.08)" }}>
              <Undo2 size={14} /> Historique
            </span>)}
          {raffle.l?.is_lead && (
            <span onClick={() => setReviewsOpen(true)} title="Avis des clients sur les chauffeurs"
              style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", color: "#8A909C", fontSize: 13.5, fontWeight: 700, padding: "7px 12px", borderRadius: 9, background: "rgba(255,255,255,.08)" }}>
              ★ Avis
              {negNew > 0 && <span title={`${negNew} nouvel(s) avis négatif(s)`} style={{ background: "#C62828", color: "#fff", borderRadius: 10, fontSize: 11.5, fontWeight: 900, padding: "1px 7px", marginLeft: 2 }}>{negNew}</span>}
            </span>)}
          {raffle.l?.is_lead && (
            <span onClick={() => setPeopleOpen(true)} title="Qui a travaillé tel jour — équipe et chauffeurs"
              style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", color: "#8A909C", fontSize: 13.5, fontWeight: 700, padding: "7px 12px", borderRadius: 9, background: "rgba(255,255,255,.08)" }}>
              <UserRound size={14} /> Équipe
            </span>)}
          {raffle.l?.is_lead && (
            <span onClick={() => setInteracOpen(true)} title="Compte Interac central — activer / désactiver"
              style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", color: "#8A909C", fontSize: 13.5, fontWeight: 700, padding: "7px 12px", borderRadius: 9, background: "rgba(255,255,255,.08)" }}>
              <span style={{ width: 9, height: 9, borderRadius: 5, background: interacOn ? "#12A150" : "#8A909C" }} />
              Interac{interacOn ? " · central" : interacOn === false ? " · chauffeur" : ""}
            </span>)}
          {/* Loading-time analysis (admins) — up here with the other registers (2026-12-07). */}
          {me?.is_admin && line && (
            <span onClick={() => setStatsOpen(true)} title="Temps de chargement — jour, matin / après-midi, heure"
              style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", color: "#8A909C", fontSize: 13.5, fontWeight: 700, padding: "7px 12px", borderRadius: 9, background: "rgba(255,255,255,.08)" }}>
              <BarChart3 size={14} /> Analyse
            </span>)}
          {/* Raffle backup for raffle admins, during registration and the draw (2026-12-05) */}
          {/* Principal admin: the button stays all day (2026-12-08). */}
          {raffle.l && (raffle.l.phase === "checkin" || raffle.l.phase === "draw" || raffle.l.is_lead) && (
            <span onClick={() => setRaffleOpen(true)} style={{ cursor: "pointer", color: "#fff", fontSize: 13.5, fontWeight: 800, padding: "7px 12px", borderRadius: 9, background: "#FF8A1A" }}>
              Tirage{raffle.l.phase === "draw" ? " · tirer" : raffle.l.phase === "checkin" ? " · inscrire" : " · admin"}
            </span>)}
          <select
            value={line ? `${line.zone_id}|${line.destination}` : ""}
            onChange={(e) => setLine(lines.find((l) => `${l.zone_id}|${l.destination}` === e.target.value) ?? null)}
            // The line being written — where the cars are loading and where they are going.
            // Azure, the action colour: it is the one control that changes what the whole
            // sheet below is about, so it should not read as chrome.
            style={{ background: BRAND_AZURE + "24", color: BRAND_AZURE, border: `1px solid ${BRAND_AZURE}66`,
                     borderRadius: 9, padding: "8px 11px", fontSize: 14.5, fontWeight: 800,
                     outline: "none", maxWidth: "min(380px, 100%)", minWidth: 0, flex: "0 1 auto" }}>
            {/* The options carry no colour. The dropdown is drawn by the OS and follows the
                SYSTEM light/dark setting, not the sheet's theme — forcing C.ink painted them
                white-on-white in the dark theme. */}
            {lines.map((l) => (
              <option key={`${l.zone_id}|${l.destination}`} value={`${l.zone_id}|${l.destination}`}>
                {(l.zone_name ?? l.zone_id)} → {l.destination_name}{l.cars ? ` (${l.cars})` : ""}
              </option>
            ))}
          </select>
          <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 13, fontSize: 13.5 }}>
            {!online && <span style={{ display: "inline-flex", alignItems: "center", gap: 6, background: "rgba(0,0,0,.22)", borderRadius: 8, padding: "5px 10px", fontWeight: 700 }}><WifiOff size={14} /> hors ligne</span>}
            <span style={{ opacity: .9 }}>{new Date().toLocaleDateString("fr-CA", { weekday: "long", day: "numeric", month: "long" })}</span>
            {roll?.open && (
              <span onClick={() => setRollOpen(true)} title="Mise à jour de 14 h"
                style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", background: "#FF8A1A", color: "#fff", borderRadius: 8, padding: "5px 11px", fontWeight: 800 }}>
                14 h · Mise à jour</span>
            )}
            {/* The move code: admins, and people given it (loadq_code_viewer — Yannick Kid, 2026-12-08) */}
            {(me.is_admin || me.can_code) && <AdminCode />}
            <ThemeSwitch theme={theme} setTheme={setTheme} />
            <span onClick={manualRefresh} title="Actualiser"
              style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", padding: "6px 10px", borderRadius: 8, background: "rgba(255,255,255,.08)", WebkitTapHighlightColor: "transparent" }}>
              <RefreshCw size={18} style={{ animation: refreshing ? "lqspin .8s linear infinite" : undefined }} />
              <span style={{ fontSize: 12, opacity: .85 }}>{refreshing ? "…" : refreshedAt ? `à jour ${refreshedAt}` : "Actualiser"}</span>
              <style>{"@keyframes lqspin{to{transform:rotate(360deg)}}"}</style>
            </span>
            {/* Sign out — top right (2026-12-07), so the next writer signs in as themselves. */}
            <span onClick={async () => {
                if (!await ask.confirm(`Déconnecter ${me.name ?? ""} de la tablette ?\nLe prochain écrivain devra se connecter avec son courriel.`, { ok: "Se déconnecter" })) return;
                await supabase.auth.signOut({ scope: "local" }); location.reload();
              }}
              style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", fontWeight: 700, fontSize: 13, color: C.bandInk,
                border: `1px solid ${C.bandInk}55`, borderRadius: 8, padding: "6px 11px", WebkitTapHighlightColor: "transparent" }}>
              <LogOut size={14} /> Se déconnecter
            </span>
          </div>
        </div>

        <RaffleTestBanner />
        <div style={{ padding: "9px 18px", background: C.strip, borderBottom: `1px solid ${C.ruleSoft}`, fontSize: 13.5, color: C.ink2, display: "flex", gap: 18, flexWrap: "wrap" }}>
          <span><b style={{ color: C.ink }}>{rows.length}</b> voitures</span>
          <span><b style={{ color: C.ink }}>{rows.reduce((a, r) => a + (r.seats ?? 0), 0)}</b> places</span>
          <span>{rows.find((r) => r.status === "loading")
            ? <><b style={{ color: C.green }}>{rows.find((r) => r.status === "loading")!.name}</b> en chargement</>
            : "personne en chargement"}</span>
          <span onClick={() => setMeOpen(true)} title="Mon profil et mon historique"
            style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 7, textDecoration: "none", cursor: "pointer", color: C.ink2,
              border: `1px solid ${C.line}`, borderRadius: 999, padding: "4px 12px 4px 5px", background: C.sheet }}>
            <span style={{ width: 24, height: 24, borderRadius: 12, background: "#FF8A1A", color: "#fff", fontWeight: 800, fontSize: 12.5,
              display: "inline-flex", alignItems: "center", justifyContent: "center" }}>{(me.name ?? "?").slice(0, 1)}</span>
            <span>écrit par <b style={{ color: C.ink }}>{me.name}</b></span>
          </span>
          {/* Any driver's profile, without going through a line (2026-12-06). */}
          <span onClick={() => setFindOpen(true)}
            style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", fontWeight: 700, fontSize: 13, color: C.ink2,
              border: `1px solid ${C.line}`, borderRadius: 8, padding: "5px 10px", WebkitTapHighlightColor: "transparent" }}>
            <Search size={14} /> Chauffeurs
          </span>
          {!me.limited && <span onClick={() => setCustOpen(true)}
            style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", fontWeight: 700, fontSize: 13, color: C.ink2,
              border: `1px solid ${C.line}`, borderRadius: 8, padding: "5px 10px", WebkitTapHighlightColor: "transparent" }}>
            <UserRound size={14} /> Clients
          </span>}

        </div>

        {!online && (
          <div style={{ background: "#FDF4F1", borderBottom: `1px solid ${C.ruleSoft}`, padding: "10px 18px", fontSize: 13.5, color: C.red, display: "flex", alignItems: "center", gap: 9 }}>
            <ShieldAlert size={16} /> Hors ligne — la liste affichée peut être périmée et rien ne peut être enregistré. Notez sur papier.
          </div>
        )}

        {swapFrom && (
          <div style={{ background: "#FFF6EC", borderBottom: `1px solid ${C.ruleSoft}`, padding: "10px 18px", fontSize: 13.5, color: C.ink, display: "flex", alignItems: "center", gap: 9 }}>
            <ArrowLeftRight size={16} style={{ color: C.rule }} />
            <span><b>#{swapFrom.position} {swapFrom.name}</b> sélectionné — touchez ⇄ sur l'autre voiture pour les échanger.</span>
            <span onClick={() => setSwapFrom(null)} style={{ marginLeft: "auto", color: C.ink2, cursor: "pointer", fontWeight: 700 }}>annuler</span>
          </div>
        )}

        <Waiting reqs={reqs} />

        <div>
          {rows.map((r) => {
            const img = getVehicleImageUrl(r.make, r.model, r.color);
            return (
              <div key={r.entry_id} className="qrow" style={{
                display: "grid", gridTemplateColumns: "54px 104px 1fr auto", alignItems: "center",
                borderBottom: `1px solid ${C.ruleSoft}`, minHeight: 70,
                background: swapFrom?.entry_id === r.entry_id ? "#FFF6EC"
                  : r.status === "loading" ? C.loadRow : C.sheet,
              }}>
                <div style={{ textAlign: "center", fontWeight: 800, fontSize: 17, color: C.rule, borderRight: `1px solid ${C.ruleSoft}`, alignSelf: "stretch", display: "flex", alignItems: "center", justifyContent: "center", ...(r.position <= 0 ? { color: "#fff", background: C.red } : {}) }}>{num(r)}</div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "center", padding: "4px 6px" }}>
                  {img
                    ? <img src={img} alt="" style={{ width: 92, height: "auto" }} onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = "hidden"; }} />
                    : <span style={{ fontSize: 11, color: C.faint }}>—</span>}
                </div>
                <div style={{ padding: "7px 12px", minWidth: 0 }}>
                  <div style={{ fontSize: 16, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    <span onClick={() => setProfileFor(r.driver_id)} title="Voir le profil"
                      style={{ cursor: "pointer", textDecoration: "underline", textDecorationColor: C.line, textUnderlineOffset: 3, WebkitTapHighlightColor: "transparent" }}>{r.name}</span>
                    {r.status === "loading" && <span style={{ fontSize: 10.5, fontWeight: 800, color: "#fff", background: C.green, borderRadius: 5, padding: "2px 7px", marginLeft: 8 }}>EN CHARGEMENT{r.loading_pinned ? " · CHOISI" : ""}</span>}
                    {swaps[r.driver_id] && <span title={`A échangé sa place avec ${swaps[r.driver_id].other_name}`} style={{ fontSize: 11, fontWeight: 800, color: "#B85A00", background: "#FFF1E2", border: "1px solid #FFC88F", borderRadius: 6, padding: "1px 7px", marginLeft: 6 }}>
                      ⇄ {(swaps[r.driver_id].other_name ?? "").split(" ")[0]} · {new Date(swaps[r.driver_id].at).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit" })}</span>}
                    {r.urgence && <span title="urgence — part avec 3 passagers" style={{ fontSize: 10.5, fontWeight: 800, color: "#fff", background: C.red, borderRadius: 5, padding: "2px 7px", marginLeft: 6 }}>URGENCE · 3 PLACES</span>}
                    {r.urgence && r.urgence_hold && <span title="L'urgence ne charge pas tant qu'elle est en attente" style={{ fontSize: 10.5, fontWeight: 800, color: "#8A5A00", background: "#FBF2DF", borderRadius: 5, padding: "2px 7px", marginLeft: 6 }}>EN ATTENTE</span>}
                    {r.urgence && !r.urgence_hold && r.urgence_start_at && new Date(r.urgence_start_at).getTime() > Date.now() && (
                      <span title="Commence à charger à cette heure (derrière une voiture qui charge avec des passagers)" style={{ fontSize: 10.5, fontWeight: 800, color: "#8A5A00", background: "#FBF2DF", borderRadius: 5, padding: "2px 7px", marginLeft: 6 }}>
                        DÉBUT {new Date(r.urgence_start_at).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit" }).replace(":", " h ")}</span>)}
                    {ottawa[r.driver_id]?.ottawa && <span title="Ottawa — passe en fin de file à 19 h (sauf s'il charge)" style={{ fontSize: 10.5, fontWeight: 800, color: "#1D4ED8", background: "#E6EEFF", borderRadius: 5, padding: "2px 7px", marginLeft: 6 }}>OTTAWA</span>}
                    {r.vehicle_too_old && <span title="Règle du permis : véhicule de plus de 10 ans — refusé sur la file à partir du 19 janvier 2027" style={{ fontSize: 10.5, fontWeight: 800, color: "#fff", background: "#8A5A00", borderRadius: 5, padding: "2px 7px", marginLeft: 6 }}>VÉHICULE {r.vehicle_year} · &gt; 10 ANS</span>}
                    {!r.verified && <span title="non vérifié" style={{ fontSize: 10.5, fontWeight: 800, color: C.amber, background: "#FBF2DF", borderRadius: 5, padding: "2px 7px", marginLeft: 6 }}>NON VÉRIFIÉ</span>}
                  </div>
                  <div style={{ fontSize: 13, color: C.ink2, marginTop: 1 }}>
                    {r.car ?? "—"}{r.color ? ` · ${r.color}` : ""}{r.seats != null ? ` · ${r.seats} places` : ""}
                    {r.placeholder_plate && <span style={{ color: C.amber }}> · plaque provisoire</span>}
                    {lotTimes[r.driver_id]?.arrived && (() => {
                      const t = (x: string) => new Date(x).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit" });
                      const v = lotTimes[r.driver_id];
                      return <span title="Selon le GPS de son téléphone" style={{ color: C.ink2 }}> · arrivé {t(v.arrived!)}{v.here ? " · au lot" : v.left ? ` · parti ${t(v.left)}` : ""}</span>;
                    })()}
                    {r.self_joined
                      ? <span style={{ color: C.faint }}> · inscrit via l'app</span>
                      : r.added_by_name ? <span style={{ color: C.faint }}> · ajouté par {r.added_by_name}</span> : null}
                  </div>
                  <SeatStrip car={seats.get(r.entry_id)} C={C} onOpen={() => setSeatFor(r)} />
                </div>
                <div className="qbtns" style={{ display: "flex", gap: 4, padding: "0 8px", alignItems: "flex-start" }}>
                  <IconBtn
                    title={swapFrom ? (swapFrom.entry_id === r.entry_id ? "Annuler l'échange" : `Échanger avec #${swapFrom.position}`) : "Échanger avec…"}
                    active={swapFrom?.entry_id === r.entry_id}
                    label={swapFrom?.entry_id === r.entry_id ? "Annuler" : swapFrom ? "Échanger ici" : "Échanger"}
                    onClick={() => swap(r)}
                    onLongPress={() => move(r)}
                    disabled={!online}><ArrowLeftRight size={17} /></IconBtn>
                  {/* Change the order (2026-11-30): move this driver to a number; others shift by one. */}
                  <IconBtn title="Déplacer à un autre numéro" label="Déplacer" onClick={() => move(r)} disabled={!online}><ArrowUpDown size={17} /></IconBtn>
                  <IconBtn title="Places et paiements — encaisser" label="Places / $" tone="pay"
                    onClick={() => setSeatFor(r)} disabled={!online}><CreditCard size={18} /></IconBtn>
                  {canGrant && (
                    <IconBtn title={r.urgence ? "Annuler l'urgence" : "Urgence — en tête, part avec 3"} label={r.urgence ? "Annuler urg." : "Urgence"} active={r.urgence}
                      onClick={() => r.urgence ? cancelUrgence(r) : setUrgFor({ driver_id: r.driver_id, name: r.name, position: r.position })}
                      disabled={!online}><Siren size={17} /></IconBtn>
                  )}
                  {canGrant && r.urgence && (
                    <IconBtn title="Quand cette urgence commence à charger : maintenant, à une heure, ou en attente" label="Début" onClick={() => setStartFor(r)} disabled={!online}><Clock size={17} /></IconBtn>)}
                  {canGrant && r.status !== "loading" && (
                    <IconBtn title="Mettre cette voiture en chargement (l'autre garde son numéro)" label="Charger" onClick={() => setLoading(r)} disabled={!online}><Play size={17} /></IconBtn>)}
                  {r.status === "loading" && (
                    <IconBtn title="Ajouter ou retirer du temps de chargement" label="+ Temps" onClick={() => addTime(r)} disabled={!online}><Timer size={17} /></IconBtn>)}
                  <IconBtn title="Absent — le retirer de la liste" label="Absent" onClick={() => markAbsent(r)} disabled={!online}><UserX size={17} /></IconBtn>
                  <IconBtn title="Supprimer — inscrit par erreur, peut revenir tout de suite" label="Supprimer" onClick={() => remove(r)} disabled={!online}><Trash2 size={17} /></IconBtn>
                  <IconBtn title="Parti — avec ou sans passagers ; pas de retour à ce lot avant 8 h" label="Parti" danger onClick={() => depart(r)} disabled={!online}><X size={19} /></IconBtn>
                </div>
              </div>
            );
          })}
          {rows.length === 0 && <div style={{ padding: 26, textAlign: "center", color: C.faint, fontSize: 14 }}>Personne sur cette ligne.</div>}
        </div>

        {/* Below the live list (2026-12-20): Partis · Absents · Supprimés today. They are no longer in the list above. */}
        {(() => {
          const hhmm = (x: string) => new Date(x).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit" }).replace(":", " h ");
          const head = (label: string, n: number) => (
            <div style={{ padding: "10px 18px 6px", fontSize: 12, fontWeight: 800, letterSpacing: .6, color: C.ink2, borderTop: `1px solid ${C.line}`, background: C.strip }}>{label} · {n}</div>);
          const row = (r: typeof removed[number], verb: string) => (
            <div key={r.kind + r.driver_id} style={{ padding: "8px 18px", display: "flex", gap: 10, fontSize: 13.5, borderTop: `1px solid ${C.ruleSoft}` }}>
              <b style={{ color: C.ink }}>{r.driver_name}</b>
              <span style={{ color: C.ink2 }}>{verb}{r.from_pos != null ? ` du #${r.from_pos}` : ""} à {hhmm(r.at)}{r.actor_name ? ` par ${r.actor_name}` : ""}{r.note ? ` · ${r.note}` : ""}</span>
            </div>);
          const partis = removed.filter((r) => r.kind === "parti"), sup = removed.filter((r) => r.kind === "supprime");
          return (
            <div>
              {head("PARTIS AUJOURD'HUI", partis.length)}
              {partis.length ? partis.map((r) => row(r, "parti")) : <div style={{ padding: "8px 18px", fontSize: 13, color: C.faint }}>Personne.</div>}
              {head("ABSENTS", absent.length)}
              {absent.length === 0 && <div style={{ padding: "8px 18px", fontSize: 13, color: C.faint }}>Personne.</div>}
              {absent.length > 0 && (
          <div style={{ background: "#F7F9FC", borderBottom: `1px solid ${C.ruleSoft}` }}>
            {absent.map((a) => (
              <div key={a.driver_id} style={{ padding: "10px 18px", display: "flex", alignItems: "center", gap: 11, fontSize: 13.5, borderTop: `1px solid ${C.ruleSoft}` }}>
                <UserX size={16} style={{ color: C.ink2 }} />
                <span>
                  <b style={{ color: C.ink }}>{a.name}</b> marqué absent
                  {a.was_position != null ? <> du <b>#{a.was_position}</b></> : null}
                  {" "}il y a {a.minutes_ago} min{a.marked_by ? ` par ${a.marked_by}` : ""}
                  {a.note ? <span style={{ color: C.faint }}> · {a.note}</span> : null}
                </span>
                <span onClick={() => reinsert(a)} style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 7, background: C.ink, color: "#fff", borderRadius: 9, padding: "8px 13px", fontWeight: 800, cursor: "pointer" }}>
                  <UserCheck size={15} /> Réinsérer
                </span>
              </div>
            ))}
          </div>
        )}
              {head("SUPPRIMÉS AUJOURD'HUI", sup.length)}
              {sup.length ? sup.map((r) => row(r, "supprimé")) : <div style={{ padding: "8px 18px", fontSize: 13, color: C.faint }}>Personne.</div>}
            </div>
          );
        })()}

        {line && (
          <Departures zone={line.zone_id} dest={line.destination} C={C}
            version={refreshTick + "|" + rows.map((r) => r.entry_id).join(",") + "|" + Array.from(seats.values()).map((c) => c.seats.map((s) => s.status).join("")).join("")}
            onChanged={() => load()} />
        )}

        {line && (
          <AddRow line={line} nextPos={nextPos} disabled={!online}
            onAdded={(m, bad) => { say(m, { bad }); load(); }}
            onNew={(name) => setNewFor(name)}
            onUrgence={canGrant ? (h) => setUrgFor({ driver_id: h.driver_id, name: h.name, position: null }) : undefined} />
        )}
      </div>

      <ConcordFooter C={C} />

      {rollOpen && roll && line && <RollCall zone={line.zone_id} dest={line.destination} state={roll}
        onClose={() => setRollOpen(false)} onChanged={load}
        onDone={(m) => { setRollOpen(false); say(m); load(); }} />}
      {reviewsOpen && (
        <div style={{ position: "fixed", inset: 0, zIndex: 900, overflowY: "auto", background: "#F7F7F5" }}>
          <ReviewsPage onClose={() => setReviewsOpen(false)} />
        </div>)}
      {peopleOpen && (
        <div style={{ position: "fixed", inset: 0, zIndex: 900, overflowY: "auto", background: "#F7F7F5" }}>
          <DayPeople onClose={() => setPeopleOpen(false)} />
        </div>)}
      {histOpen && line && (
        <div style={{ position: "fixed", inset: 0, zIndex: 900, overflowY: "auto", background: "#F7F7F5" }}>
          <UndoHistory zone={line.zone_id} dest={line.destination} onClose={() => setHistOpen(false)} onChanged={() => load()} />
        </div>)}
      {statsOpen && line && (
        <div style={{ position: "fixed", inset: 0, zIndex: 900, overflowY: "auto", background: "#F7F7F5" }}>
          <LoadingStats zone={line.zone_id} onClose={() => setStatsOpen(false)} />
        </div>)}
      {meOpen && (
        <div style={{ position: "fixed", inset: 0, zIndex: 900, overflowY: "auto", background: "#F7F7F5" }}>
          <MeView onClose={() => setMeOpen(false)} />
        </div>)}
      {custOpen && <FindCustomer onClose={() => setCustOpen(false)} />}
      {findOpen && <FindDriver C={C} onClose={() => setFindOpen(false)} onPick={(id) => { setFindOpen(false); setProfileFor(id); }} />}
      {profileFor && <DriverProfile driverId={profileFor} onClose={() => setProfileFor(null)} onChanged={() => load()} />}
      {seatFor && (
        <SeatPanel entryId={seatFor.entry_id} driver={seatFor.name} driverId={seatFor.driver_id} C={C} limited={!!me?.limited}
          onClose={() => setSeatFor(null)}
          onChanged={() => load()}
          onDeparted={(rec) => { const e = seatFor.entry_id; setSeatFor(null); load(); setReceipt({ r: rec, entry: e }); }} />
      )}

      {receipt && (
        <DepartureReceipt receipt={receipt.r} entryId={receipt.entry} C={C}
          onClose={() => setReceipt(null)} />
      )}

      {startFor && (
        <UrgStartDialog name={startFor.name} C={C} initial={{ hold: !!startFor.urgence_hold, at: startFor.urgence_start_at ?? null }}
          onClose={() => setStartFor(null)}
          onSave={async (startAt, hold) => {
            const { data } = await supabase.rpc("loadq_list_urgence_schedule", { p_entry: startFor.entry_id, p_start_at: startAt, p_hold: hold });
            const n = startFor.name; setStartFor(null);
            if (!data?.ok) return say(urgErr(data), { bad: true });
            say(hold ? `Urgence de ${n} en attente — elle ne charge pas.` : startAt ? `Urgence de ${n} : début à ${new Date(startAt).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit" })}.` : `Urgence de ${n} : commence maintenant.`);
            load();
          }} />
      )}
      {urgFor && line && (
        <UrgenceDialog target={urgFor} line={line} lineSize={rows.length} C={C}
          onClose={() => setUrgFor(null)}
          onDone={(m, bad) => { setUrgFor(null); say(m, { bad }); load(); }} />
      )}

      {newFor !== null && line && (
        <NewDriver initialName={newFor} line={line} nextPos={nextPos} isAdmin={!!me?.is_admin}
          onClose={() => setNewFor(null)}
          onDone={(m, bad) => { setNewFor(null); say(m, { bad }); load(); }} />
      )}

      {toast && (
        <div style={{ position: "fixed", left: "50%", transform: "translateX(-50%)", bottom: 20, background: toast.bad ? C.red : C.ink, color: "#fff", borderRadius: 11, padding: "13px 17px", display: "flex", alignItems: "center", gap: 16, boxShadow: "0 10px 30px rgba(0,0,0,.3)", fontSize: 14.5, maxWidth: "92vw", zIndex: 50 }}>
          <span>{toast.msg}</span>
          {toast.undo && <span onClick={toast.undo} style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "#FFB27A", fontWeight: 800, cursor: "pointer" }}><Undo2 size={15} /> Annuler</span>}
        </div>
      )}
    </div>
  );
}

/* ------------------------ passengers waiting for a car ------------------- */
// Bookings made in the app for this line. They have never appeared anywhere a
// human looks — a customer booked on 1 September, nothing dispatched, and we
// only found out because Thomas asked. The point of this panel is that a
// request nobody can see is a request nobody answers.
//
// It says out loud when a request CANNOT move rather than implying someone is
// working on it: `blocks_dispatch` requests are the ones sitting still.

const STALL: Record<string, { fr: string; why: string; stuck: boolean }> = {
  unmatched: { fr: "Aucune zone trouvée", stuck: true,
    why: "Le prix n'a jamais trouvé de route : aucun chauffeur ne sera contacté." },
  no_quote: { fr: "Jamais chiffré", stuck: true,
    why: "On lui a proposé des points de rencontre au lieu d'un prix, et rien n'a été enregistré." },
  awaiting_interac: { fr: "Interac non reçu", stuck: true,
    why: "Rien n'est offert à un chauffeur tant que le virement n'est pas marqué reçu." },
  awaiting_card: { fr: "Carte non autorisée", stuck: true,
    why: "Le paiement n'a pas été autorisé, donc la course n'est pas distribuée." },
  offered: { fr: "Offert à un chauffeur", stuck: false, why: "En attente de sa réponse." },
  no_driver: { fr: "Payé — aucun chauffeur", stuck: false,
    why: "Prêt à partir, en attente d'un chauffeur disponible." },
};

const waitedFor = (mins: number) =>
  mins < 60 ? `${mins} min`
  : mins < 60 * 24 ? `${Math.floor(mins / 60)} h`
  : `${Math.floor(mins / 1440)} j`;

function Waiting({ reqs }: { reqs: Req[] }) {
  const C = useC();
  const [open, setOpen] = useState(true);
  if (!reqs.length) return null;
  const stuck = reqs.filter((r) => r.blocks_dispatch).length;

  return (
    <div style={{ borderBottom: `1px solid ${C.ruleSoft}`, background: C.strip }}>
      <div onClick={() => setOpen((v) => !v)}
        style={{ padding: "10px 18px", display: "flex", alignItems: "center", gap: 10, cursor: "pointer", fontSize: 13.5 }}>
        <UserRound size={16} style={{ color: C.amber }} />
        <b style={{ color: C.ink }}>{reqs.length} passager{reqs.length > 1 ? "s" : ""} en attente</b>
        {stuck > 0 && (
          <span style={{ fontSize: 10.5, fontWeight: 800, color: "#fff", background: C.red, borderRadius: 5, padding: "2px 7px" }}>
            {stuck} BLOQUÉ{stuck > 1 ? "S" : ""}
          </span>
        )}
        <span style={{ marginLeft: "auto", color: C.faint }}>{open ? "masquer" : "afficher"}</span>
      </div>

      {open && reqs.map((r) => {
        const s = STALL[r.stall] ?? { fr: r.stall, why: "", stuck: false };
        return (
          <div key={r.request_id} style={{
            display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap",
            padding: "10px 18px", borderTop: `1px solid ${C.ruleSoft}`,
            background: s.stuck ? (C.sheet === "#FFFFFF" ? "#FDF8EE" : C.sheet) : C.sheet,
          }}>
            <div style={{ minWidth: 0, flex: "1 1 260px" }}>
              <div style={{ fontSize: 15, fontWeight: 700 }}>
                {r.name}
                <span style={{ fontSize: 10.5, fontWeight: 800, marginLeft: 8, padding: "2px 7px", borderRadius: 5,
                  color: s.stuck ? "#fff" : C.green, background: s.stuck ? C.red : "transparent",
                  border: s.stuck ? "none" : `1px solid ${C.green}` }}>
                  {s.fr.toUpperCase()}
                </span>
              </div>
              <div style={{ fontSize: 13, color: C.ink2, marginTop: 2 }}>
                {r.pickup}
                {r.off_route_km != null ? ` · ${r.off_route_km} km hors route` : ""}
                {r.seats > 1 ? ` · ${r.seats} places` : ""}
                {r.scheduled_date ? ` · pour le ${r.scheduled_date}` : ""}
              </div>
              <div style={{ fontSize: 12.5, color: s.stuck ? C.red : C.faint, marginTop: 3 }}>{s.why}</div>
            </div>

            <div style={{ textAlign: "right", fontSize: 13, color: C.ink2 }}>
              <div style={{ fontWeight: 800, color: C.ink, fontSize: 15 }}>
                {r.fare_cents != null ? `${(r.fare_cents / 100).toFixed(2)} $` : "—"}
              </div>
              <div>attend depuis <b style={{ color: r.waiting_minutes > 120 ? C.red : C.ink2 }}>{waitedFor(r.waiting_minutes)}</b></div>
              {r.pay_ref && <div style={{ color: C.faint, fontSize: 12 }}>{r.pay_ref}</div>}
            </div>

            {r.phone && (
              <a href={`tel:${r.phone}`} style={{
                display: "inline-flex", alignItems: "center", gap: 7, textDecoration: "none",
                background: C.green, color: "#fff", borderRadius: 10, padding: "10px 14px",
                fontWeight: 800, fontSize: 14, whiteSpace: "nowrap",
              }}><Phone size={15} /> Appeler</a>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* --------------------------- add an existing driver ---------------------- */
function AddRow({ line, nextPos, disabled, onAdded, onNew, onUrgence }: {
  line: Line; nextPos: number; disabled: boolean;
  onAdded: (m: string, bad?: boolean) => void; onNew: (name: string) => void;
  onUrgence?: (h: Hit) => void;
}) {
  const C = useC();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [searched, setSearched] = useState(false);
  const [busy, setBusy] = useState(false);
  const timer = useRef<any>(null);
  const box = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (q.trim().length < 2) { setHits([]); setSearched(false); return; }
    timer.current = setTimeout(async () => {
      const { data } = await supabase.rpc("loadq_search_drivers", { p_q: q.trim(), p_limit: 6 });
      setHits((data ?? []) as Hit[]); setSearched(true);
    }, 170);
  }, [q]);

  const add = async (h: Hit, vehicleId?: string) => {
    if (!h.has_car) return onAdded(`${h.name} n'a pas de voiture enregistrée.`, true);
    setBusy(true);
    const { data, error: addErr } = await supabase.rpc("loadq_list_add", {
      p_zone: line.zone_id, p_dest: line.destination, p_driver: h.driver_id,
      // null = the database puts them at the END of the line as it stands now. Never send the
      // tablet's own guess: if the list had not loaded yet it was "0 + 1" and the driver went to
      // #1 and started loading (Dolly, 2026-11-28 16:59).
      p_vehicle: vehicleId ?? null, p_pos: null,
    });
    setBusy(false); setQ(""); setHits([]); setSearched(false);
    box.current?.focus();
    // 2026-12-08: a driver marked « Parti » is refused for 8 hours (database) — show its reason as is.
    // The database's own reason (8-hour block, or not at the lot — 2026-12-09), in French.
    if (addErr) return onAdded(/^(Parti de ce lot|Le chauffeur doit être au lot)/.test(addErr.message ?? "") ? `${h.name} — ${addErr.message.split(" / ")[0]}` : err(), true);
    if (!data?.ok) {
      if (data?.error === "already_queued") return onAdded(`${h.name} est déjà en file.`, true);
      // loadq_list_add catches the database's refusal and returns it as { error: "rejected", detail } — say why.
      const detail: string = data?.error === "rejected" ? (data?.detail ?? "") : "";
      const raffle = detail.match(/^raffle_in_progress: the line opens at (\d{2}):(\d{2})/);
      if (raffle) return onAdded(`Tirage en cours : la file ouvre à ${raffle[1]} h ${raffle[2]}.`, true);
      if (/^(Parti de ce lot|Le chauffeur doit être au lot|Véhicule de plus de 10 ans)/.test(detail)) return onAdded(`${h.name} — ${detail.split(" / ")[0]}`, true);
      return onAdded(err(data?.error), true);
    }
    onAdded(`${h.name} ajouté au #${data.position}`);
  };

  return (
    <div style={{ position: "relative", borderTop: `2px solid ${C.rule}`, opacity: disabled ? .5 : 1 }}>
      <div style={{ display: "grid", gridTemplateColumns: "54px 1fr", alignItems: "center", minHeight: 62 }}>
        <div style={{ textAlign: "center", fontWeight: 800, fontSize: 17, color: C.faint }}>{nextPos}</div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "0 14px" }}>
          <Search size={18} style={{ color: C.faint, flex: "0 0 auto" }} />
          <input ref={box} value={q} onChange={(e) => setQ(e.target.value)} disabled={busy || disabled}
            placeholder="Ajouter un chauffeur (nom)…"
            autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
            style={{ border: 0, outline: 0, fontSize: 17, width: "100%", padding: "16px 0", background: "transparent", color: C.ink }} />
          {q && <X size={18} style={{ color: C.faint, cursor: "pointer" }} onClick={() => { setQ(""); setHits([]); setSearched(false); }} />}
        </div>
      </div>

      {(hits.length > 0 || (searched && q.trim().length >= 2)) && (
        <div style={{ position: "absolute", left: 54, right: 8, bottom: "100%", background: C.sheet, border: `1px solid ${C.line}`, borderRadius: 12, boxShadow: "0 -10px 30px rgba(0,0,0,.15)", overflow: "hidden", zIndex: 20 }}>
          {hits.map((h) => (
            <div key={h.driver_id} style={{ borderBottom: `1px solid ${C.line}` }}>
              <div onClick={() => (h.vehicles?.length > 1 || h.on_line) ? null : add(h)}
                style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", cursor: h.on_line ? "default" : "pointer", opacity: h.on_line ? .55 : 1 }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 15.5, fontWeight: 700 }}>
                    {h.name}
                    {h.matched_alias && <span style={{ fontSize: 11.5, color: C.ink2, fontWeight: 500 }}> · « {h.matched_alias} »</span>}
                    {h.fuzzy && <span style={{ fontSize: 11, color: C.faint }}> ≈</span>}
                  </div>
                  <div style={{ fontSize: 13, color: h.has_car ? C.ink2 : C.red, marginTop: 1 }}>
                    {h.has_car ? `${h.car} · ${h.color ?? "—"} · ${h.seats} places` : "aucune voiture enregistrée"}
                    {h.on_line && <span style={{ color: C.red }}> · déjà en file</span>}
                  </div>
                </div>
                {onUrgence && h.has_car && !h.on_line && (
                  <span onClick={(e) => { e.stopPropagation(); onUrgence(h); setQ(""); setHits([]); setSearched(false); }}
                    title="Ajouter en urgence — en tête, part avec 3"
                    style={{ display: "inline-flex", alignItems: "center", gap: 5, background: C.red, color: "#fff", borderRadius: 8, padding: "6px 10px", fontSize: 12.5, fontWeight: 800, cursor: "pointer" }}>
                    <Siren size={14} /> Urgence
                  </span>
                )}
                {h.vehicles?.length <= 1 && !h.on_line && <span style={{ fontSize: 22, color: C.rule, fontWeight: 300 }}>+</span>}
              </div>
              {h.vehicles?.length > 1 && !h.on_line && (
                <div style={{ display: "flex", gap: 8, padding: "0 14px 12px", flexWrap: "wrap" }}>
                  {h.vehicles.map((v) => (
                    <span key={v.vehicle_id} onClick={() => add(h, v.vehicle_id)}
                      style={{ border: `1px solid ${v.is_default ? C.rule : C.line}`, background: v.is_default ? "#FDF3EC" : "#fff", borderRadius: 9, padding: "7px 11px", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
                      {v.car} · {v.color} · {v.seats}p{v.is_default ? " ★" : ""}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
          <div onClick={() => onNew(q.trim())}
            style={{ display: "flex", alignItems: "center", gap: 10, padding: "13px 14px", cursor: "pointer", color: C.rule, fontWeight: 800, fontSize: 14.5, background: C.strip }}>
            <UserPlus size={17} /> {hits.length ? "Nouvelle personne…" : `Aucun résultat — inscrire « ${q.trim()} »`}
          </div>
        </div>
      )}
    </div>
  );
}

/* -------------------------------- urgence -------------------------------- */
// A driver with an emergency goes to the front (or the number chosen here) and
// leaves with 3 passengers. 1 per week (Monday start) and 2 per calendar month,
// per driver, enforced in loadq_list_urgence — the dialog only explains it.
type UrgTarget = { driver_id: string; name: string; position: number | null };
type Allowance = { ok: boolean; week_used: number; week_limit: number; month_used: number; month_limit: number; next_ok_at: string | null; last_at: string | null };

const frDate = (iso: string) => new Date(iso).toLocaleDateString("fr-CA", { weekday: "long", day: "numeric", month: "long", timeZone: "America/Toronto" });

function urgErr(d: any): string {
  switch (d?.error) {
    case "urgence_limit": {
      const a = d.allowance as Allowance | undefined;
      const why = a && a.month_used >= a.month_limit ? "ses 2 urgences du mois sont utilisées" : "son urgence de la semaine est utilisée";
      return `Refusé : ${why}.${a?.next_ok_at ? ` Prochaine possible : ${frDate(a.next_ok_at)}.` : ""}`;
    }
    case "not_an_urgence_granter": return "Vous ne pouvez pas accorder d'urgence.";
    case "on_other_line": return "Ce chauffeur est déjà sur une autre ligne.";
    case "paused": return "Ce chauffeur est en pause — reprenez-le d'abord.";
    case "already_urgence": return "Ce chauffeur est déjà en urgence.";
    case "more_than_3_aboard": return "Plus de 3 passagers déjà à bord ou réservés.";
    case "no_active_vehicle": return "Aucune voiture active pour ce chauffeur.";
    case "no_urgence": return "Pas d'urgence sur cette voiture.";
    default: return d?.error ? `Échec : ${d.error}` : "Échec.";
  }
}

function UrgenceDialog({ target, line, lineSize, C, onClose, onDone }: {
  target: UrgTarget; line: Line; lineSize: number; C: Palette;
  onClose: () => void; onDone: (m: string, bad?: boolean) => void;
}) {
  const [allow, setAllow] = useState<Allowance | null>(null);
  const [where, setWhere] = useState<"front" | "pos">("front");
  const [pos, setPos] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [start, setStart] = useState<{ mode: "now" | "at" | "hold"; time: string }>({ mode: "now", time: "" });
  useEffect(() => {
    supabase.rpc("loadq_urgence_check", { p_driver: target.driver_id }).then(({ data }) => setAllow(data as Allowance));
  }, [target.driver_id]);
  const blocked = allow ? !allow.ok : false;
  const grant = async () => {
    const n = Number(pos);
    if (where === "pos" && (!Number.isInteger(n) || n < 1)) return;
    if (start.mode === "at" && !timeToIso(start.time)) return;
    setBusy(true);
    const { data } = await supabase.rpc("loadq_list_urgence", {
      p_zone: line.zone_id, p_dest: line.destination, p_driver: target.driver_id,
      p_pos: where === "front" ? null : n, p_note: note.trim() || null,
      p_start_at: start.mode === "at" ? timeToIso(start.time) : null, p_hold: start.mode === "hold",
    });
    setBusy(false);
    if (!data?.ok) return onDone(urgErr(data), true);
    onDone(`${target.name} en urgence — part avec 3 passagers`
      + (data.hold ? " · EN ATTENTE (ne charge pas)" : data.start_at ? ` · début ${new Date(data.start_at).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit" })}` : "")
      + (!data.hold && !data.start_at && data.behind_loading_car ? " (derrière la voiture déjà en chargement)" : "") + ".");
  };
  const box = (on: boolean) => ({ flex: 1, border: `2px solid ${on ? C.red : C.line}`, background: on ? "#FDF1EF" : C.sheet, borderRadius: 12, padding: "13px 14px", cursor: "pointer" });
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(26,25,23,.5)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: 20, overflow: "auto", zIndex: 60 }}>
      <div style={{ width: "100%", maxWidth: 560, background: C.sheet, color: C.ink, borderRadius: 16, marginTop: 40, overflow: "hidden" }}>
        <div style={{ padding: "18px 22px 6px", display: "flex", alignItems: "center", gap: 10 }}>
          <Siren size={22} style={{ color: C.red }} />
          <div style={{ fontSize: 21, fontWeight: 800 }}>Urgence — {target.name}</div>
          <X size={22} style={{ marginLeft: "auto", cursor: "pointer", color: C.faint }} onClick={onClose} />
        </div>
        <div style={{ padding: "4px 22px 20px" }}>
          <div style={{ fontSize: 14, color: C.ink2, marginBottom: 14 }}>
            Il passe devant et part avec <b>3 passagers</b>. {target.position ? `Actuellement #${target.position}.` : "Il sera ajouté à la ligne."}
          </div>
          <div style={{ background: blocked ? "#FDF1EF" : C.strip, borderRadius: 12, padding: "11px 14px", fontSize: 14, marginBottom: 16 }}>
            {!allow ? "Vérification de sa limite…" : (
              <>
                <div>Cette semaine : <b>{allow.week_used}/{allow.week_limit}</b> · Ce mois-ci : <b>{allow.month_used}/{allow.month_limit}</b></div>
                {blocked && allow.next_ok_at && <div style={{ color: C.red, fontWeight: 700, marginTop: 4 }}>Limite atteinte — prochaine urgence possible {frDate(allow.next_ok_at)}.</div>}
              </>
            )}
          </div>
          <div style={{ display: "flex", gap: 10, marginBottom: 14 }}>
            <div style={box(where === "front")} onClick={() => setWhere("front")}>
              <div style={{ fontWeight: 800 }}>En tête de file</div>
              <div style={{ fontSize: 12.5, color: C.ink2 }}>Prochaine voiture à charger</div>
            </div>
            <div style={box(where === "pos")} onClick={() => setWhere("pos")}>
              <div style={{ fontWeight: 800 }}>Au numéro…</div>
              <input value={pos} onChange={(e) => { setPos(e.target.value.replace(/\D/g, "")); setWhere("pos"); }} inputMode="numeric"
                placeholder={`1 – ${lineSize + 1}`}
                style={{ marginTop: 6, width: 90, border: `1px solid ${C.line}`, borderRadius: 8, padding: "7px 9px", fontSize: 15, background: C.sheet, color: C.ink }} />
            </div>
          </div>
          <div style={{ fontSize: 12, fontWeight: 800, color: C.ink2, marginBottom: 6 }}>DÉBUT DU CHARGEMENT</div>
          <StartChoice value={start} onChange={setStart} C={C} />
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Raison (facultatif)"
            style={{ width: "100%", border: `1px solid ${C.line}`, borderRadius: 10, padding: "12px 13px", fontSize: 15, marginBottom: 16, background: C.sheet, color: C.ink, outline: "none" }} />
          <div style={{ display: "flex", gap: 10 }}>
            <div onClick={onClose} style={{ flex: "0 0 auto", padding: "13px 18px", borderRadius: 11, background: C.strip, fontWeight: 700, cursor: "pointer" }}>Annuler</div>
            <div onClick={() => !busy && !blocked && allow && grant()}
              style={{ flex: 1, textAlign: "center", padding: "13px 18px", borderRadius: 11, background: blocked || !allow ? "#C9C4BC" : C.red, color: "#fff", fontWeight: 800, cursor: blocked || busy || !allow ? "default" : "pointer" }}>
              {busy ? "…" : "Accorder l'urgence"}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ new driver ------------------------------- */
function NewDriver({ initialName, line, nextPos, isAdmin, onClose, onDone }: {
  initialName: string; line: Line; nextPos: number; isAdmin?: boolean;
  onClose: () => void; onDone: (m: string, bad?: boolean) => void;
}) {
  const C = useC();
  const [f, setF] = useState({
    name: initialName, phone: "", email: "", make: "", model: "", color: "", seats: "",
    plate: "", license_number: "", license_expires: "", position: "",
  });
  const [docs, setDocs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));

  // Photos need a driver id for the storage path, which does not exist until the
  // driver is created — so they are held here and uploaded straight after.
  const [pending, setPending] = useState<Record<string, File>>({});
  const pick = (kind: string) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    setPending((p) => ({ ...p, [kind]: file }));
    setDocs((d) => ({ ...d, [kind]: file.name }));
  };

  const submit = async () => {
    if (!f.name.trim()) return setMsg("Le nom est requis.");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) return setMsg("Un courriel valide est requis.");
    if (!Number(f.seats)) return setMsg("Le nombre de places est requis.");
    setBusy(true); setMsg("");

    const { data, error } = await supabase.functions.invoke("loadq-onboard-driver", {
      body: {
        zone: line.zone_id, dest: line.destination, position: null,   // end of the line, decided by the database
        name: f.name.trim(), phone: f.phone.trim() || null, email: f.email.trim(),
        make: f.make.trim() || null, model: f.model.trim() || null, color: (COLOR_EN[f.color] ?? f.color).trim() || null,   // stored in English like the app
        seats: Number(f.seats), plate: f.plate.trim() || null,
        alias: initialName && initialName.toLowerCase() !== f.name.trim().toLowerCase() ? initialName : null,
        license_number: f.license_number.trim() || null,
        license_expires: f.license_expires || null,
      },
    });
    if (error || !data?.ok) {
      // A non-2xx reply comes back as `error`; its body holds the real reason.
      let body: any = data;
      // supabase-js hands back the HTTP response on error.context; its body has the reason.
      try { if (!body) { const ctx = (error as any)?.context; body = typeof ctx?.json === "function" ? await ctx.clone().json() : null; } } catch { /* keep generic */ }
      setBusy(false);
      const why: Record<string, string> = {
        driver_exists: `Ce chauffeur existe déjà${body?.name ? ` (${body.name})` : ""} — cherchez-le par son nom.`,
        email_already_registered: body?.detail && /phone/i.test(body.detail)
          ? "Ce numéro de téléphone est déjà sur un autre compte LoadQ."
          : "Ce courriel a déjà un compte LoadQ — le chauffeur peut se connecter avec, ou utilisez un autre courriel.",
        phone_on_driver: `Ce numéro appartient déjà au chauffeur ${body?.name ?? ""} — cherchez-le par son nom au lieu de le recréer.`,
        seats_required: "Le nombre de places est requis.",
        name_required: "Le nom est requis.",
        valid_email_required: "Un courriel valide est requis.",
        not_a_list_writer: "Vous n'avez pas le droit d'inscrire un chauffeur.",
      };
      return setMsg(why[body?.error] ?? body?.detail ?? body?.error ?? error?.message ?? "Échec.");
    }

    // Upload the photos now that we have the driver's folder, then register them.
    // Chosen position: find the new entry on the sheet and move it there.
    let moved = "";
    const want = parseInt(String(f.position).trim(), 10);
    if (Number.isInteger(want) && want >= 1 && (data.position == null || want !== Number(data.position))) {
      const { data: rowsNow } = await supabase.rpc("loadq_sheet", { p_zone: line.zone_id, p_dest: line.destination });
      const entry = (Array.isArray(rowsNow) ? rowsNow : []).find((r: any) => r.driver_id === data.driver_id);
      if (entry) {
        let code: string | null = null;
        if (!isAdmin) code = await askPrompt(`Placer ${f.name.trim()} au #${want}.\nCode d'autorisation (change deux fois par jour) :`);
        if (isAdmin || code) {
          const { data: mv } = await supabase.rpc("loadq_list_move", { p_entry: entry.entry_id, p_new_pos: want, p_code: code });
          moved = mv?.ok ? ` · placé au #${want}` : " · position non changée (code ou droit refusé)";
        } else moved = " · laissé à la fin (pas de code)";
      }
    }

    // A failed photo is reported by name — it used to be skipped silently.
    const failed: string[] = [];
    for (const k of DOC_KINDS) {
      const file = pending[k.type]; if (!file) continue;
      const lic = k.type === "drivers_license";
      const why = await uploadDriverDoc(data.driver_id, k.type, file, {
        expires_on: lic ? f.license_expires || null : null, doc_number: lic ? f.license_number.trim() || null : null,
      });
      if (why) failed.push(`${k.fr} (${why})`);
    }
    setBusy(false);
    const missing = DOC_KINDS.length - Object.keys(pending).length + failed.length;
    // Approved 2026-11-29: text the new driver how to sign in on their phone.
    let texted = "";
    if (f.phone.trim()) {
      const fn = f.name.trim().split(/\s+/)[0];
      const em = f.email.trim().toLowerCase();
      const docsFr = missing ? `\nIl vous reste ${missing} document(s) à fournir dans l'app (Vérification).` : "";
      const docsEn = missing ? ` ${missing} document(s) still to upload in the app (Verification).` : "";
      const body = `Bienvenue chez LOADQ, ${fn} ! Votre compte chauffeur est créé.\n`
        + `1. Installez l'app LoadQ :\niPhone : https://apps.apple.com/ca/app/loadq/id6770652996\nAndroid : https://play.google.com/store/apps/details?id=ca.loadq.app\n`
        + `2. Touchez « Se connecter » et entrez votre courriel : ${em}\n`
        + `3. Entrez le code à 6 chiffres reçu par courriel.${docsFr}\n\n`
        + `Welcome to LOADQ, ${fn}! Your driver account is ready. Install the LoadQ app (links above), tap "Sign in", enter ${em}, then the 6-digit code sent to that email.${docsEn}`;
      const { data: sm, error: se } = await supabase.functions.invoke("loadq-send-sms", { body: { to: f.phone.trim(), body, kind: "driver_signin" } });
      texted = se || !sm?.ok ? " · texto de connexion NON envoyé" : " · texto de connexion envoyé";
    }
    onDone(`${f.name.trim()} inscrit et ajouté au #${data.position ?? nextPos}` + moved +
      (failed.length ? ` · ÉCHEC : ${failed.join(", ")} — reprenez-les dans son profil` : "") +
      (missing ? ` · ${missing} document(s) à fournir` : " · 7 documents envoyés") + texted, failed.length > 0);
  };

  const L = ({ children }: any) => <div style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: .7, textTransform: "uppercase", color: C.faint, margin: "0 0 6px" }}>{children}</div>;
  const I = (k: string, ph = "", type = "text") => (
    <input value={(f as any)[k]} onChange={(e) => set(k, e.target.value)} placeholder={ph} type={type}
      style={{ border: `1px solid ${C.line}`, borderRadius: 10, padding: "12px 13px", fontSize: 15.5, width: "100%", outline: "none", marginBottom: 13, background: C.sheet, color: C.ink }} />
  );

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(26,25,23,.5)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: 20, overflow: "auto", zIndex: 60 }}>
      <div style={{ width: "100%", maxWidth: 900, background: C.sheet, borderRadius: 16, marginTop: 20, overflow: "hidden" }}>
        <div style={{ padding: "18px 22px 4px", display: "flex", alignItems: "baseline", gap: 11 }}>
          <div style={{ fontSize: 21, fontWeight: 800 }}>Nouveau chauffeur</div>
          <div style={{ fontSize: 13.5, color: C.faint }}>il sera le #{f.position || nextPos}</div>
          <X size={22} style={{ marginLeft: "auto", cursor: "pointer", color: C.faint }} onClick={onClose} />
        </div>
        <div style={{ padding: "12px 22px 18px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: 22 }}>
          <div>
            <L>Nom complet *</L>{I("name")}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 11 }}>
              <div><L>Téléphone</L>{I("phone", "613 555 0148", "tel")}</div>
              <div><L>Courriel *</L>{I("email", "nom@exemple.com", "email")}</div>
            </div>
            <L>Voiture *</L>
            <div style={{ marginBottom: 13 }}>
              <CarPicker make={f.make} model={f.model} color={f.color} labels
                onChange={(n) => setF((p) => ({ ...p, ...(n as any) }))} />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 11 }}>
              <div><L>Plaque</L>{I("plate", "sinon provisoire")}</div>
              <div><L>Places passagers *</L>{I("seats", "7", "number")}</div>
            </div>
            {/* Chosen place in the line (2026-11-29). Empty = the end. Created at the end, then moved
                there with the line's move rule (others shift back; a non-admin enters the code). */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 11 }}>
              <div><L>Position (vide = à la fin)</L>{I("position", `fin (#${nextPos})`, "number")}</div>
            </div>
          </div>
          <div>
            <L>Documents</L>
            <div style={{ fontSize: 12, color: C.faint, margin: "-2px 0 8px" }}>
              {Object.keys(docs).length}/7 — les 7 sont requis pour être vérifié. Ceux qui manquent pourront être ajoutés plus tard dans son profil.
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              {DOC_KINDS.map((k) => (
                <label key={k.type} style={{ border: `2px ${docs[k.type] ? "solid" : "dashed"} ${docs[k.type] ? C.green : "#D6CFC3"}`, background: docs[k.type] ? "#F1FAF4" : "#FCFAF7", borderRadius: 12, padding: "10px 10px", cursor: "pointer", display: "flex", alignItems: "center", gap: 9, WebkitTapHighlightColor: "transparent" }}>
                  <input type="file" accept="image/*,application/pdf" capture="environment" style={{ display: "none" }} onChange={pick(k.type)} />
                  {docs[k.type] ? <Check size={20} color={C.green} style={{ flexShrink: 0 }} /> : <Camera size={20} color={C.faint} style={{ flexShrink: 0 }} />}
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 800, lineHeight: 1.2 }}>{k.fr}</div>
                    <div style={{ fontSize: 11.5, color: docs[k.type] ? C.green : C.faint, marginTop: 2, fontWeight: docs[k.type] ? 700 : 400 }}>
                      {docs[k.type] ? "✓ photo prise" : k.hint}
                    </div>
                  </div>
                </label>
              ))}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 11, marginTop: 14 }}>
              <div><L>N° de permis</L>{I("license_number")}</div>
              <div><L>Expire</L>{I("license_expires", "", "date")}</div>
            </div>
            <div style={{ background: "#FBF6EF", border: "1px solid #EFE0CC", borderRadius: 11, padding: "12px 14px", fontSize: 13, color: "#7A6A55", lineHeight: 1.55 }}>
              Les photos vont dans la <b>même file de vérification</b> que tous les chauffeurs. Il reste <b>non vérifié</b> jusqu'à votre approbation.
              Un compte est créé avec <b>son courriel</b> — il pourra se connecter et terminer sa vérification.
            </div>
          </div>
        </div>
        {msg && <div style={{ padding: "0 22px 10px", color: C.red, fontSize: 13.5 }}>{msg}</div>}
        <div style={{ borderTop: `1px solid ${C.line}`, padding: "14px 22px", display: "flex", gap: 10, justifyContent: "flex-end" }}>
          <div onClick={onClose} style={{ border: `1px solid ${C.line}`, borderRadius: 10, padding: "13px 22px", fontWeight: 800, fontSize: 14.5, color: C.ink2, cursor: "pointer" }}>Annuler</div>
          <div onClick={busy ? undefined : submit} style={{ background: C.rule, color: "#fff", borderRadius: 10, padding: "13px 22px", fontWeight: 800, fontSize: 14.5, cursor: "pointer", opacity: busy ? .6 : 1 }}>
            {busy ? "Création…" : `Créer et ajouter au #${f.position || nextPos}`}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------- 14:00 roll call ---------------------------- */
// From 13:45: everyone on the line, pre-ticked by the app's GPS (at the lot, fix under 15 min).
// The writer corrects; from 14:00 they confirm, and everyone who joined before 14:00 and is not
// ticked comes off. Loading and paused drivers are never removed. If nobody confirms, it runs
// on its own at 14:15.
function RollCall({ zone, dest, state, onClose, onChanged, onDone }: {
  zone: string; dest: string; state: any; onClose: () => void; onChanged: () => void; onDone: (m: string) => void;
}) {
  const C = useC();
  const [busy, setBusy] = useState(false);
  const entries: any[] = state.entries ?? [];
  const subj = entries.filter((e) => e.subject);
  const gone = subj.filter((e) => !e.present);
  const mark = async (e: any, v: boolean) => {
    await supabase.rpc("loadq_rollcall_mark_set", { p_entry: e.entry_id, p_present: v });
    onChanged();
  };
  const run = async () => {
    if (!await ask.confirm(gone.length
      ? `Retirer ${gone.length} chauffeur(s) absent(s) :\n${gone.map((g) => `#${g.position} ${g.name}`).join("\n")}\n\nLa file sera renumérotée dans le même ordre.`
      : "Personne n'est absent. Confirmer la mise à jour et renuméroter la file ?", { danger: gone.length > 0, ok: "Confirmer" })) return;
    setBusy(true);
    const { data } = await supabase.rpc("loadq_rollcall_run", { p_zone: zone, p_dest: dest });
    setBusy(false);
    if (!data?.ok) return onDone(data?.error === "too_early" ? "Pas avant 14 h." : data?.error === "already_done" ? "Déjà faite aujourd'hui." : "Mise à jour impossible.");
    onDone(`Mise à jour de 14 h faite — ${data.removed.length} retiré(s), ${data.kept} dans la file.`);
  };
  const t = (x: string) => String(x).slice(0, 5).replace(":", " h ");
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.45)", zIndex: 70, display: "flex", alignItems: "flex-start", justifyContent: "center", padding: 16, overflow: "auto" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: C.sheet, color: C.ink, borderRadius: 16, width: "min(640px, 100%)", marginTop: 20 }}>
        <div style={{ padding: "16px 20px", borderBottom: `1px solid ${C.line}`, display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 19, fontWeight: 800 }}>Mise à jour de 14 h</div>
            <div style={{ fontSize: 13, color: C.ink2, marginTop: 2 }}>
              Cochez qui est là. Les non cochés inscrits avant 14 h seront retirés. Automatique à {t(state.auto_at)} si personne ne confirme.
            </div>
          </div>
          <X size={22} style={{ cursor: "pointer", color: C.faint }} onClick={onClose} />
        </div>
        <div>
          {entries.map((e) => {
            const locked = !e.subject;
            return (
              <div key={e.entry_id} onClick={() => !locked && mark(e, !e.present)}
                style={{ display: "flex", alignItems: "center", gap: 12, padding: "11px 20px", borderBottom: `1px solid ${C.ruleSoft}`,
                  cursor: locked ? "default" : "pointer", background: e.subject && !e.present ? "#FDF1EF" : "transparent", WebkitTapHighlightColor: "transparent" }}>
                <span style={{ width: 30, textAlign: "center", fontWeight: 800, color: C.rule }}>{e.position}</span>
                <span style={{ width: 24, height: 24, borderRadius: 6, flexShrink: 0, boxSizing: "border-box", display: "inline-flex", alignItems: "center", justifyContent: "center",
                  border: `2px solid ${e.present ? C.green : "#C9C4BC"}`, background: e.present ? C.green : "transparent", color: "#fff", opacity: locked ? .45 : 1 }}>
                  {e.present ? <Check size={15} /> : null}</span>
                <span style={{ flex: 1, minWidth: 0, fontWeight: 700 }}>{e.name}
                  <span style={{ fontWeight: 500, color: C.ink2, fontSize: 12.5 }}>
                    {e.status === "loading" ? " · en chargement" : e.status === "paused" ? " · en pause" : !e.subject ? " · après 14 h — gardé" : ""}
                  </span>
                </span>
                <span style={{ fontSize: 12, fontWeight: 700, color: e.gps ? C.green : C.faint }}>
                  {e.gps ? "GPS : au lot" : e.gps_age_min == null ? "pas de GPS" : `GPS : ailleurs (${e.gps_age_min} min)`}
                  {e.manual !== null && e.manual !== undefined ? " · corrigé" : ""}
                </span>
              </div>
            );
          })}
        </div>
        <div style={{ padding: "14px 20px", display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ flex: 1, fontSize: 14, color: gone.length ? C.red : C.ink2, fontWeight: 700 }}>
            {gone.length ? `${gone.length} seront retirés` : "Tout le monde est là"}
          </span>
          <div onClick={() => !busy && state.can_run && run()}
            style={{ padding: "13px 20px", borderRadius: 11, fontWeight: 800, color: "#fff", cursor: state.can_run ? "pointer" : "default",
              background: state.can_run ? C.rule : "#C9C4BC" }}>
            {busy ? "…" : state.can_run ? "Confirmer la mise à jour" : `Disponible à ${t(state.runs_at)}`}
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------- pieces -------------------------------- */
// Sun / half / moon. The writer picks by what the light is actually doing.
function ThemeSwitch({ theme, setTheme }: { theme: ThemeName; setTheme: (t: ThemeName) => void }) {
  const opts: [ThemeName, any][] = [["light", Sun], ["medium", SunMoon], ["dark", Moon]];
  return (
    <span style={{ display: "inline-flex", background: "rgba(255,255,255,.16)", borderRadius: 8, padding: 2 }}>
      {opts.map(([t, Icon]) => (
        <span key={t} onClick={() => setTheme(t)} title={t}
          style={{ padding: "5px 8px", borderRadius: 6, cursor: "pointer", display: "inline-flex",
            background: theme === t ? "rgba(255,255,255,.22)" : "transparent", opacity: theme === t ? 1 : .65 }}>
          <Icon size={15} />
        </span>
      ))}
    </span>
  );
}

function AdminCode() {
  const C = useC();
  const [code, setCode] = useState<string | null>(null);
  const [mins, setMins] = useState<number | null>(null);
  const show = async () => {
    const { data } = await supabase.rpc("loadq_admin_code_current");
    if (data?.ok) { setCode(data.code); setMins(data.expires_in_minutes); }
  };
  return (
    <span onClick={show} title="Code d'autorisation pour les déplacements"
      style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", background: "rgba(255,255,255,.18)", borderRadius: 8, padding: "5px 10px", fontWeight: 800, letterSpacing: code ? 2 : 0 }}>
      <KeyRound size={15} />{code ?? "code"}
      {code && mins != null && <span style={{ fontWeight: 500, letterSpacing: 0, opacity: .85, fontSize: 11.5 }}>{Math.floor(mins / 60)}h{String(mins % 60).padStart(2, "0")}</span>}
    </span>
  );
}

function SignIn() {
  // Phone first (the number on file, 2026-11-28); email stays as the fallback.
  const C = useC();
  const [mode, setMode] = useState<"phone" | "email">("phone");
  const [email, setEmail] = useState(""); const [phone, setPhone] = useState(""); const [code, setCode] = useState("");
  const [sent, setSent] = useState(false); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const PHONE_ERR: Record<string, string> = {
    bad_phone: "Entrez votre numéro à 10 chiffres.", too_many: "Trop de codes demandés. Réessayez dans 15 minutes.",
    expired: "Code expiré — demandez-en un nouveau.", wrong_code: "Code incorrect.", too_many_attempts: "Trop d'essais — demandez un nouveau code.",
    bad_code: "Le code a 6 chiffres.", not_a_writer: "Ce numéro n'a pas accès à la feuille.", sms_failed: "Le texto n'a pas pu partir. Réessayez.",
  };
  const call = async (body: object) => {
    const { data, error } = await supabase.functions.invoke("loadq-writer-phone-login", { body });
    let d: any = data;
    if (error) { try { d = await (error as any)?.context?.json?.(); } catch { /* keep */ } }
    return d ?? { ok: false };
  };
  const send = async () => {
    setBusy(true); setMsg("");
    if (mode === "email") {
      const origin = typeof window !== "undefined" ? window.location.origin : undefined;
      const { error } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: origin } });
      setBusy(false);
      if (error) setMsg(error.message); else setSent(true);
      return;
    }
    const d = await call({ step: "send", phone });
    setBusy(false);
    if (!d.ok) return setMsg(PHONE_ERR[d.error] ?? "Envoi impossible.");
    setSent(true);
  };
  const verify = async () => {
    setBusy(true); setMsg("");
    if (mode === "email") {
      const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: "email" });
      setBusy(false);
      if (error) setMsg(error.message); else location.reload();
      return;
    }
    const d = await call({ step: "verify", phone, code });
    if (!d.ok) { setBusy(false); return setMsg((PHONE_ERR[d.error] ?? "Connexion impossible.") + (d.tries_left != null ? ` (${d.tries_left} essai(s))` : "")); }
    const { error } = await supabase.auth.verifyOtp({ type: "magiclink", token_hash: d.token_hash });
    setBusy(false);
    if (error) setMsg(error.message); else location.reload();
  };
  const inp: any = { border: `1px solid ${C.line}`, borderRadius: 10, padding: "13px 14px", fontSize: 16, width: 290, outline: "none", background: "#fff", color: C.ink };
  const tab = (on: boolean) => ({ padding: "8px 14px", borderRadius: 9, fontWeight: 800, fontSize: 13.5, cursor: "pointer",
    background: on ? C.ink : "transparent", color: on ? "#fff" : C.ink2, WebkitTapHighlightColor: "transparent" } as const);
  return (
    <Center>
      <Wordmark on={C.bg} size={25} />
      <div style={{ color: C.ink2, margin: "6px 0 14px" }}>Feuille du jour — connectez-vous pour écrire</div>
      {!sent && <div style={{ display: "flex", gap: 6, marginBottom: 12, border: `1px solid ${C.line}`, borderRadius: 11, padding: 4 }}>
        <span onClick={() => { setMode("phone"); setMsg(""); }} style={tab(mode === "phone")}>Par téléphone</span>
        <span onClick={() => { setMode("email"); setMsg(""); }} style={tab(mode === "email")}>Par courriel</span>
      </div>}
      {mode === "phone"
        ? <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Votre numéro (613 555 0148)" disabled={sent}
            inputMode="tel" type="tel" style={inp} onKeyDown={(e) => e.key === "Enter" && send()} />
        : <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Votre courriel" disabled={sent}
            type="email" style={inp} onKeyDown={(e) => e.key === "Enter" && send()} />}
      {sent && <div style={{ fontSize: 13, color: C.ink2, marginTop: 8, maxWidth: 300, textAlign: "center" }}>
        {mode === "phone" ? "Si ce numéro a accès à la feuille, un code vient d'être envoyé par texto." : "Code envoyé par courriel."}</div>}
      {sent && <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Code à 6 chiffres" inputMode="numeric"
        style={{ ...inp, marginTop: 10, textAlign: "center", letterSpacing: 4, fontWeight: 800 }}
        onKeyDown={(e) => e.key === "Enter" && verify()} />}
      <div onClick={busy ? undefined : sent ? verify : send} style={{ marginTop: 12, background: C.rule, color: "#fff", borderRadius: 10, padding: "13px 22px", fontWeight: 800, cursor: "pointer", textAlign: "center", minWidth: 210, opacity: busy ? .6 : 1 }}>
        {busy ? "…" : sent ? "Se connecter" : "Envoyer le code"}
      </div>
      {sent && <div onClick={() => { setSent(false); setCode(""); setMsg(""); }} style={{ marginTop: 10, fontSize: 13, color: C.ink2, cursor: "pointer", textDecoration: "underline" }}>Changer de {mode === "phone" ? "numéro" : "courriel"}</div>}
      {msg && <div style={{ color: C.red, fontSize: 13, marginTop: 10, maxWidth: 320, textAlign: "center" }}>{msg}</div>}
    </Center>
  );
}
function SignOut() {
  const C = useC();
  return <div onClick={async () => { await supabase.auth.signOut({ scope: "local" }); location.reload(); }}
    style={{ marginTop: 18, display: "inline-flex", alignItems: "center", gap: 7, color: C.ink2, fontWeight: 700, cursor: "pointer", fontSize: 13.5 }}>
    <LogOut size={15} /> Se déconnecter</div>;
}
function Center({ children }: { children: React.ReactNode }) {
  const C = useC();
  return <div style={{ background: C.bg, minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 24, fontFamily: "-apple-system,Inter,Segoe UI,Roboto,sans-serif", color: C.ink }}>{children}</div>;
}
// `active` marks the first half of a two-tap swap. `onLongPress` is the escape
// hatch to the older type-a-number move — a press-and-hold, not a second button,
// because a tablet row has room for two targets and no more.
// `tone="pay"` marks the one button on the row that is about money. It is azure — the app's
// action colour — so the money control is findable at a glance among four grey glyphs.
function IconBtn({ children, onClick, danger, title, disabled, active, onLongPress, tone, label }: any) {
  const C = useC();
  const pay = tone === "pay" && !active && !danger;
  const held = useRef(false);
  const timer = useRef<any>(null);
  const start = () => {
    if (disabled || !onLongPress) return;
    held.current = false;
    timer.current = setTimeout(() => { held.current = true; onLongPress(); }, 550);
  };
  const end = () => { if (timer.current) clearTimeout(timer.current); };
  // A written label under the icon (2026-11-30): tablets never show hover tooltips.
  const btn = <span title={title}
    onPointerDown={start} onPointerUp={end} onPointerLeave={end}
    onClick={disabled ? undefined : () => { if (held.current) { held.current = false; return; } onClick?.(); }}
    style={{
      width: 42, height: 42, borderRadius: 10,
      border: `1px solid ${active ? C.rule : danger ? "#F0D5CB" : pay ? "#4C82F0" : C.line}`,
      background: active ? C.rule : danger ? "#FDF4F1" : pay ? "#4C82F01A" : C.sheet,
      color: active ? "#fff" : danger ? C.red : pay ? "#4C82F0" : C.ink2,
      display: "inline-flex", alignItems: "center", justifyContent: "center",
      cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? .45 : 1,
      touchAction: "manipulation", userSelect: "none",
    }}>{children}</span>;
  if (!label) return btn;
  return (
    <span style={{ display: "inline-flex", flexDirection: "column", alignItems: "center", gap: 3, width: 52 }}>
      {btn}
      <span style={{ fontSize: 10.5, fontWeight: 700, lineHeight: 1.15, textAlign: "center", color: danger ? C.red : C.ink2, opacity: disabled ? .45 : 1 }}>{label}</span>
    </span>
  );
}

// Backend errors are machine codes; never show them raw on a tablet.
function err(code?: string) {
  const m: Record<string, string> = {
    not_a_list_writer: "Vous n'avez pas le droit d'écrire cette feuille.",
    already_queued: "Ce chauffeur est déjà en file.",
    position_taken: "Ce numéro est déjà pris.",
    no_active_vehicle: "Ce chauffeur n'a pas de voiture enregistrée.",
    bad_code: "Code incorrect.",
    // The code is minted the first time an admin opens the panel. Until then
    // there is nothing to type, and saying "wrong code" blames the writer for
    // something only an admin can fix.
    no_code_issued: "Aucun code n'a encore été créé pour cette période. Demandez à Thomas d'ouvrir le code sur son téléphone.",
    passengers_aboard: "Impossible : des passagers sont déjà montés dans cette voiture.",
    different_line: "Les deux voitures ne sont pas sur la même ligne.",
    already_departed: "Cette voiture est déjà partie.",
    same_entry: "Choisissez deux voitures différentes.",
    not_found: "Introuvable.",
    rejected: "Refusé par le système.",
    seats_taken: "Impossible : des places sont prises dans cette voiture.",
    seats_claimed: "Impossible : un passager a réservé une place dans cette voiture.",
    already_ended: "Ce chauffeur n'est plus sur la file.",
    not_loading: "Cette voiture n'est pas en chargement.",
    no_minutes: "Indiquez un nombre de minutes.",
    too_many_minutes: "240 minutes au maximum.",
    would_expire: "Impossible : son temps serait déjà écoulé.",
    lead_only: "Seul l'administrateur principal peut lever ce blocage.",
    no_parti: "Aucun blocage en cours.",
    unmarked_seats: "Choisissez Interac ou Comptant pour chaque place non payée.",
  };
  return m[code ?? ""] ?? "Une erreur est survenue. Réessayez.";
}

/* ------------------------ find any driver → their profile ------------------- */
function FindDriver({ C, onClose, onPick }: { C: ReturnType<typeof useC>; onClose: () => void; onPick: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [searched, setSearched] = useState(false);
  const timer = useRef<any>(null);
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (q.trim().length < 2) { setHits([]); setSearched(false); return; }
    timer.current = setTimeout(async () => {
      const { data } = await supabase.rpc("loadq_search_drivers", { p_q: q.trim(), p_limit: 12 });
      setHits((data ?? []) as Hit[]); setSearched(true);
    }, 170);
  }, [q]);
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(10,12,16,.45)", zIndex: 60, display: "flex", alignItems: "flex-start", justifyContent: "center", paddingTop: "8vh" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: C.sheet, color: C.ink, borderRadius: 16, width: "min(520px, 94vw)", maxHeight: "80vh", overflowY: "auto" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "14px 16px", borderBottom: `1px solid ${C.line}` }}>
          <Search size={18} style={{ color: C.faint }} />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, surnom ou plaque du chauffeur"
            style={{ flex: 1, border: "none", outline: "none", fontSize: 16, background: "transparent", color: C.ink }} />
          <span onClick={onClose} style={{ cursor: "pointer", color: C.faint }}><X size={20} /></span>
        </div>
        {hits.map((h) => (
          <div key={h.driver_id} onClick={() => onPick(h.driver_id)}
            style={{ padding: "12px 16px", borderBottom: `1px solid ${C.ruleSoft}`, cursor: "pointer" }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>{h.name}
              {h.blocked && <span style={{ fontSize: 10.5, fontWeight: 800, color: "#fff", background: C.red, borderRadius: 5, padding: "2px 7px", marginLeft: 8 }}>BLOQUÉ</span>}</div>
            <div style={{ fontSize: 13, color: C.ink2, marginTop: 1 }}>
              {h.car ?? "pas de voiture"}{h.color ? ` · ${h.color}` : ""}{h.matched_alias ? ` · « ${h.matched_alias} »` : ""}{h.on_line ? ` · sur la ligne ${h.on_line}` : ""}
            </div>
          </div>))}
        {searched && hits.length === 0 && <div style={{ padding: 20, textAlign: "center", color: C.faint }}>Aucun chauffeur trouvé.</div>}
        {!searched && <div style={{ padding: 16, fontSize: 13, color: C.faint }}>Tapez au moins 2 lettres.</div>}
      </div>
    </div>
  );
}

/* ------------------------- urgence start (2026-12-20) ------------------------- */
// "HH:MM" today on the tablet's clock (Ottawa); a time already passed means tomorrow.
function timeToIso(hhmm: string): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const d = new Date(); d.setHours(+m[1], +m[2], 0, 0);
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
  return d.toISOString();
}

function StartChoice({ value, onChange, C }: { value: { mode: "now" | "at" | "hold"; time: string }; onChange: (v: { mode: "now" | "at" | "hold"; time: string }) => void; C: Palette }) {
  const box = (on: boolean) => ({ flex: 1, border: `2px solid ${on ? C.ink : C.line}`, background: on ? C.strip : C.sheet, borderRadius: 12, padding: "11px 12px", cursor: "pointer" });
  return (
    <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
      <div style={box(value.mode === "now")} onClick={() => onChange({ ...value, mode: "now" })}>
        <div style={{ fontWeight: 800 }}>Maintenant</div>
        <div style={{ fontSize: 12, color: C.ink2 }}>Dès que possible</div>
      </div>
      <div style={box(value.mode === "at")} onClick={() => onChange({ ...value, mode: "at" })}>
        <div style={{ fontWeight: 800 }}>À une heure</div>
        <input type="time" value={value.time} onChange={(e) => onChange({ mode: "at", time: e.target.value })}
          style={{ marginTop: 6, width: "100%", border: `1px solid ${C.line}`, borderRadius: 8, padding: "6px 8px", fontSize: 15, background: C.sheet, color: C.ink }} />
      </div>
      <div style={box(value.mode === "hold")} onClick={() => onChange({ ...value, mode: "hold" })}>
        <div style={{ fontWeight: 800 }}>En attente</div>
        <div style={{ fontSize: 12, color: C.ink2 }}>Ne charge pas</div>
      </div>
    </div>
  );
}

function UrgStartDialog({ name, C, initial, onClose, onSave }: {
  name: string; C: Palette; initial: { hold: boolean; at: string | null };
  onClose: () => void; onSave: (startAt: string | null, hold: boolean) => void;
}) {
  const future = initial.at && new Date(initial.at).getTime() > Date.now();
  const [v, setV] = useState<{ mode: "now" | "at" | "hold"; time: string }>({
    mode: initial.hold ? "hold" : future ? "at" : "now",
    time: future ? new Date(initial.at!).toTimeString().slice(0, 5) : "",
  });
  const ok = v.mode !== "at" || !!timeToIso(v.time);
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(26,25,23,.5)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: 20, overflow: "auto", zIndex: 60 }}>
      <div style={{ width: "100%", maxWidth: 520, background: C.sheet, color: C.ink, borderRadius: 16, marginTop: 40, overflow: "hidden" }}>
        <div style={{ padding: "18px 22px 6px", display: "flex", alignItems: "center", gap: 10 }}>
          <Clock size={21} />
          <div style={{ fontSize: 20, fontWeight: 800 }}>Début du chargement — {name}</div>
          <X size={22} style={{ marginLeft: "auto", cursor: "pointer", color: C.faint }} onClick={onClose} />
        </div>
        <div style={{ padding: "8px 22px 20px" }}>
          <div style={{ fontSize: 13.5, color: C.ink2, marginBottom: 12 }}>Il garde sa place d'urgence. À l'heure choisie il commence à charger — toujours derrière une voiture qui charge déjà avec des passagers.</div>
          <StartChoice value={v} onChange={setV} C={C} />
          <div style={{ display: "flex", gap: 10 }}>
            <div onClick={onClose} style={{ flex: "0 0 auto", padding: "13px 18px", borderRadius: 11, background: C.strip, fontWeight: 700, cursor: "pointer" }}>Annuler</div>
            <div onClick={() => ok && onSave(v.mode === "at" ? timeToIso(v.time) : null, v.mode === "hold")}
              style={{ flex: 1, textAlign: "center", padding: "13px 18px", borderRadius: 11, background: ok ? C.ink : "#C9C4BC", color: "#fff", fontWeight: 800, cursor: ok ? "pointer" : "default" }}>Enregistrer</div>
          </div>
        </div>
      </div>
    </div>
  );
}
