import { ImageResponse } from "https://deno.land/x/og_edge@0.0.6/mod.ts";
const URL_ = Deno.env.get("SUPABASE_URL");
const SVC = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const ORANGE = "#FF8A1A", BG = "#15171C", CARD = "#1F2229", LINE = "#2C303A", MUTED = "#9AA1AD", SOFT = "#C9CED6";
const GREEN = "#2FBF71", BLUE = "#4C82F0", AMBER = "#F2A541";
const COLOR_FR = {
  gray: "grise",
  grey: "grise",
  black: "noire",
  white: "blanche",
  silver: "argent",
  blue: "bleue",
  red: "rouge",
  green: "verte",
  beige: "beige",
  brown: "brune",
  gold: "dorée",
  orange: "orange",
  yellow: "jaune",
  burgundy: "bordeaux",
  navy: "bleu marine"
};
const DEST = {
  montreal: "Montréal",
  ottawa: "Ottawa",
  quebec: "Québec",
  gatineau: "Gatineau"
};
const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre"
];
const PAY_FR = {
  cash: "comptant",
  interac: "Interac",
  card: "carte",
  credit: "crédit"
};
const PAY_EN = {
  cash: "cash",
  interac: "Interac",
  card: "card",
  credit: "credit"
};
const fr$ = (c)=>(c / 100).toFixed(2).replace(".", ",") + " $";
const en$ = (c)=>"$" + (c / 100).toFixed(2);
const cap = (s)=>(s ?? "").trim().toLowerCase().replace(/(^|\s)\S/g, (c)=>c.toUpperCase());
// "2015 DODGE Grand Caravan" -> "Dodge Grand Caravan"
const carName = (c)=>cap((c ?? "").replace(/^\d{4}\s+/, ""));
// A parcel receipt names both parties, so each can check the number we hold.
const tel = (p)=>{
  const d = String(p ?? "").replace(/\D/g, "").slice(-10);
  return d.length === 10 ? `${d.slice(0,3)}-${d.slice(3,6)}-${d.slice(6)}` : null;
};
const nameCase = (n)=>(n ?? "").trim().split(/\s+/).map((w)=>w === w.toUpperCase() && /[A-Z]{2,}/.test(w) ? cap(w) : w).join(" ");
function parts(iso) {
  const d = new Date(iso);
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Toronto",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(d).reduce((a, p)=>(a[p.type] = p.value, a), {});
  const day = Number(f.day), month = Number(f.month);
  const en = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Toronto",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(d);
  return {
    fr: `${day === 1 ? "1er" : day} ${MONTHS[month - 1]} ${f.year} · ${f.hour} h ${f.minute}`,
    en
  };
}
let fonts = null;
async function loadFonts() {
  if (fonts) return fonts;
  const get = (w)=>fetch(`https://cdn.jsdelivr.net/fontsource/fonts/inter@latest/latin-${w}-normal.woff`).then((r)=>r.arrayBuffer());
  const [a, b, c] = await Promise.all([
    get(500),
    get(700),
    get(900)
  ]);
  fonts = [
    {
      name: "Inter",
      data: a,
      weight: 500,
      style: "normal"
    },
    {
      name: "Inter",
      data: b,
      weight: 700,
      style: "normal"
    },
    {
      name: "Inter",
      data: c,
      weight: 900,
      style: "normal"
    }
  ];
  return fonts;
}
const Arrow = ({ size = 30, color = ORANGE })=>/*#__PURE__*/ React.createElement("svg", {
    width: size,
    height: size * 0.64,
    viewBox: "0 0 22 14",
    style: {
      margin: `0 ${size * 0.4}px`
    }
  }, /*#__PURE__*/ React.createElement("path", {
    d: "M1 7h18M13 1l6 6-6 6",
    stroke: color,
    strokeWidth: "2.4",
    fill: "none",
    strokeLinecap: "round",
    strokeLinejoin: "round"
  }));
const Row = ({ fr, en, v, big, sub })=>/*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      padding: "10px 0",
      borderBottom: `2px solid ${LINE}`
    }
  }, /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      flexDirection: "column"
    }
  }, /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      fontSize: 26,
      fontWeight: 700,
      color: SOFT
    }
  }, fr), /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      fontSize: 20,
      color: MUTED,
      marginTop: 2
    }
  }, en)), /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      flexDirection: "column",
      alignItems: "flex-end",
      maxWidth: 600
    }
  }, /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      fontSize: big ? 34 : 28,
      fontWeight: big ? 900 : 700,
      color: "#fff",
      textAlign: "right",
      justifyContent: "flex-end"
    }
  }, v), sub ? /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      fontSize: 20,
      color: MUTED,
      marginTop: 2
    }
  }, sub) : null));
function Card({ d }) {
  const kind = d.kind;
  const accent = kind === "credit" ? BLUE : kind === "refund" ? AMBER : GREEN;
  const title = kind === "credit" ? [
    "Reçu de crédit",
    "Credit receipt"
  ] : kind === "refund" ? [
    "Reçu de remboursement",
    "Refund receipt"
  ] : d.kind_seat === "parcel" ? [
    "Reçu de colis",
    "Parcel receipt"
  ] : [
    "Reçu de voyage",
    "Trip receipt"
  ];
  const amountLabel = kind === "credit" ? [
    "Montant crédité",
    "Amount credited"
  ] : kind === "refund" ? [
    "Montant remboursé",
    "Amount refunded"
  ] : [
    "Total payé",
    "Total paid"
  ];
  const dest = DEST[d.destination] ?? cap(d.destination);
  const seats = d.seat_nos ?? [];
  const tripAt = parts(d.trip_at);
  const car = [
    carName(d.car),
    COLOR_FR[(d.color ?? "").toLowerCase()]
  ].filter(Boolean).join(" ");
  const methods = (d.methods ?? [
    d.method
  ]).filter(Boolean);
  const payFr = kind === "refund" ? d.method === "cash" ? "comptant" : "virement Interac" : methods.map((m)=>PAY_FR[m] ?? m).join(" + ");
  const payEn = kind === "refund" ? d.method === "cash" ? "cash" : "Interac e-Transfer" : methods.map((m)=>PAY_EN[m] ?? m).join(" + ");
  return /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      flexDirection: "column",
      width: 1080,
      height: 1500,
      backgroundColor: BG,
      fontFamily: "Inter",
      padding: "64px 64px 0"
    }
  }, /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between"
    }
  }, /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "center"
    }
  }, /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      fontSize: 58,
      fontWeight: 700,
      color: "#fff",
      letterSpacing: 0.5
    }
  }, "LOAD", /*#__PURE__*/ React.createElement("span", {
    style: {
      color: ORANGE
    }
  }, "Q")), /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      width: 58 * 0.52,
      height: 58 * 0.82,
      marginLeft: 58 * 0.3,
      backgroundColor: ORANGE,
      borderTopLeftRadius: 58 * 0.11,
      borderBottomLeftRadius: 58 * 0.11
    }
  })), /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      fontSize: 24,
      fontWeight: 700,
      color: accent,
      border: `3px solid ${accent}`,
      borderRadius: 40,
      padding: "8px 22px"
    }
  }, kind === "trip" ? "PAYÉ · PAID" : kind === "credit" ? "CRÉDIT · CREDIT" : "REMBOURSÉ · REFUNDED")), /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      fontSize: kind === "trip" ? 58 : 64,
      fontWeight: 900,
      color: "#fff",
      marginTop: kind === "trip" ? 34 : 54
    }
  }, title[0]), /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      fontSize: 32,
      color: MUTED,
      marginTop: 4
    }
  }, title[1]), /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      flexDirection: "column",
      marginTop: kind === "trip" ? 30 : 40,
      backgroundColor: CARD,
      border: `2px solid ${LINE}`,
      borderRadius: 22,
      padding: "26px 30px"
    }
  }, /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "center",
      fontSize: 36,
      fontWeight: 900,
      color: "#fff"
    }
  }, d.zone_name, d.city ? /*#__PURE__*/ React.createElement("span", {
    style: {
      color: MUTED,
      fontWeight: 500,
      fontSize: 28,
      marginLeft: 10
    }
  }, "(", d.city, ")") : null, /*#__PURE__*/ React.createElement(Arrow, {
    size: 34
  }), dest), /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      fontSize: 26,
      color: SOFT,
      marginTop: 10
    }
  }, tripAt.fr), /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      fontSize: 22,
      color: MUTED,
      marginTop: 2
    }
  }, tripAt.en)), /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      flexDirection: "column",
      marginTop: 24
    }
  }, d.name ? /*#__PURE__*/ React.createElement(Row, {
    fr: d.kind_seat === "parcel" ? "Expéditeur" : "Passager",
    en: d.kind_seat === "parcel" ? "Sender" : "Passenger",
    v: nameCase(d.name),
    sub: d.kind_seat === "parcel" ? tel(d.sender_phone) : null
  }) : null, d.kind_seat === "parcel" && d.recipient ? /*#__PURE__*/ React.createElement(Row, {
    fr: "Destinataire",
    en: "Recipient",
    v: nameCase(d.recipient),
    sub: tel(d.recipient_phone)
  }) : null, d.kind_seat === "parcel" && d.dropoff ? /*#__PURE__*/ React.createElement(Row, {
    fr: "Remise",
    en: "Drop-off",
    v: d.dropoff
  }) : null, seats.length ? /*#__PURE__*/ React.createElement(Row, {
    fr: seats.length > 1 ? "Places" : "Place",
    en: seats.length > 1 ? "Seats" : "Seat",
    v: seats.join(", ")
  }) : null, d.driver ? /*#__PURE__*/ React.createElement(Row, {
    fr: "Chauffeur",
    en: "Driver",
    v: nameCase(d.driver)
  }) : null, car || d.plate ? /*#__PURE__*/ React.createElement(Row, {
    fr: "Véhicule",
    en: "Vehicle",
    v: [
      car,
      d.plate
    ].filter(Boolean).join(" · ")
  }) : null, payFr ? /*#__PURE__*/ React.createElement(Row, {
    fr: kind === "refund" ? "Remboursé par" : "Paiement",
    en: kind === "refund" ? "Refunded by" : "Payment",
    v: payFr === payEn ? payFr : `${payFr} / ${payEn}`
  }) : null, /*#__PURE__*/ React.createElement(Row, {
    fr: "Réservation",
    en: "Booking",
    v: d.reference
  }), d.receipt_ref ? /*#__PURE__*/ React.createElement(Row, {
    fr: "N° du reçu",
    en: "Receipt no.",
    v: d.receipt_ref
  }) : null), /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      marginTop: kind === "trip" ? 24 : 30,
      backgroundColor: accent,
      borderRadius: 20,
      padding: "22px 30px"
    }
  }, /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      flexDirection: "column"
    }
  }, /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      fontSize: 30,
      fontWeight: 900,
      color: BG
    }
  }, amountLabel[0]), /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      fontSize: 22,
      fontWeight: 700,
      color: BG,
      opacity: 0.75
    }
  }, amountLabel[1])), /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      fontSize: 60,
      fontWeight: 900,
      color: BG
    }
  }, fr$(d.amount_cents ?? 0))), kind === "credit" ? /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      flexDirection: "column",
      marginTop: 18
    }
  }, /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      fontSize: 24,
      color: SOFT
    }
  }, "Paiera automatiquement votre prochaine place réservée avec ce numéro."), /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      fontSize: 21,
      color: MUTED,
      marginTop: 2
    }
  }, "Will automatically pay your next seat booked with this number.")) : null, kind === "trip" ? // 2026-12-05 (Thomas): bold "download the app" + both store badges + points. The image can't be
  // tapped; the link in the text and the page it opens carry the tappable badges.
  /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      flexDirection: "column",
      marginTop: 28,
      border: `3px solid ${ORANGE}`,
      borderRadius: 20,
      padding: "22px 26px"
    }
  }, /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center"
    }
  }, /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      flexDirection: "column"
    }
  }, /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      fontSize: 34,
      fontWeight: 900,
      color: "#fff"
    }
  }, "TÉLÉCHARGEZ L'APP LOADQ"), /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      fontSize: 22,
      color: MUTED,
      marginTop: 2
    }
  }, "DOWNLOAD THE LOADQ APP")), /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      fontSize: 30,
      fontWeight: 900,
      color: ORANGE
    }
  }, "+3 000 pts")), /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      fontSize: 22,
      color: SOFT,
      marginTop: 6
    }
  }, d.kind_seat === "parcel" ? "Suivez vos colis · Track your parcels" : "Promotions, offres et points · Deals, offers and points"), /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      gap: 18,
      marginTop: 18
    }
  }, /*#__PURE__*/ React.createElement("img", {
    src: "https://loadq.ca/assets/badge-app-store.png?v=2",
    height: 62,
    style: {
      height: 62
    }
  }), /*#__PURE__*/ React.createElement("img", {
    src: "https://loadq.ca/assets/badge-google-play.png?v=2",
    height: 62,
    style: {
      height: 62
    }
  }))) : null, /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      flexDirection: "column",
      marginTop: "auto",
      marginBottom: 44
    }
  }, /*#__PURE__*/ React.createElement("div", {
    style: {
      display: "flex",
      justifyContent: "space-between",
      fontSize: 23,
      color: "#7D8490"
    }
  }, /*#__PURE__*/ React.createElement("span", null, "Concord Express Co Inc."), /*#__PURE__*/ React.createElement("span", null, "support@loadq.ca"))));
}
Deno.serve(async (req)=>{
  if (req.method !== "GET") return new Response("method", {
    status: 405
  });
  try {
    const u = new URL(req.url);
    const seat = u.searchParams.get("seat"), ledger = u.searchParams.get("ledger");
    const uuid = /^[0-9a-f-]{36}$/i;
    if (!(seat && uuid.test(seat)) && !(ledger && uuid.test(ledger))) return new Response("not found", {
      status: 404
    });
    const r = await fetch(`${URL_}/rest/v1/rpc/loadq_receipt_card_data`, {
      method: "POST",
      headers: {
        apikey: SVC,
        Authorization: `Bearer ${SVC}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(ledger ? {
        p_ledger: ledger
      } : {
        p_seat: seat
      })
    });
    const d = r.ok ? await r.json() : null;
    if (!d) return new Response("not found", {
      status: 404
    });
    return new ImageResponse(/*#__PURE__*/ React.createElement(Card, {
      d: d
    }), {
      width: 1080,
      height: 1500,
      fonts: await loadFonts(),
      headers: {
        "Cache-Control": "public, max-age=300"
      }
    });
  } catch (e) {
    return new Response("error", {
      status: 500
    });
  }
});
