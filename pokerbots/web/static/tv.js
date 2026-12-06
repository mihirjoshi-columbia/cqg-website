import { card, cards, chips, clear, clockText, describeAction, h, pnlClass, signed, sparkline } from "./common.js";

const $ = (id) => document.getElementById(id);
let snap = null;
let receivedAt = 0;
let ws = null;
let retry = 1000;

function connect() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/ws/tv`);
  ws.onmessage = (ev) => {
    try {
      snap = JSON.parse(ev.data);
      receivedAt = performance.now();
      retry = 1000;
      render();
    } catch (e) { console.error(e); }
  };
  ws.onclose = () => {
    $("foot-right").textContent = "Reconnecting…";
    setTimeout(connect, retry);
    retry = Math.min(retry * 2, 10000);
  };
}

function remaining() {
  if (!snap || snap.phase.remaining === null) return null;
  if (snap.phase.status !== "running") return snap.phase.remaining;
  return Math.max(0, snap.phase.remaining - (performance.now() - receivedAt) / 1000);
}

function tickClock() {
  const r = remaining();
  const el = $("clock");
  el.textContent = r === null ? "" : clockText(r);
  el.classList.toggle("low", r !== null && r < 120);
}
setInterval(tickClock, 250);

const STATUS_TEXT = { pending: "Starting soon", running: "Live", paused: "Paused", finished: "Time" };

function names() {
  const m = {};
  for (const r of snap.leaderboard) m[r.team_id] = r.name;
  return m;
}

function render() {
  const p = snap.phase;
  $("event").textContent = snap.event;
  $("phase-label").textContent = p.label;
  $("phase-status").textContent = STATUS_TEXT[p.status] || p.status;
  tickClock();
  renderLeaderboard();
  const live = (p.type === "play" || p.type === "final_table") && snap.tables.length > 0;
  if (p.type === "final_table" && live) renderFinal();
  else if (live) renderTables();
  else renderIdle();
  const playing = snap.leaderboard.filter((r) => r.status === "playing").length;
  $("foot-left").textContent = live ? `${playing} bots seated · ${snap.tables.length} tables` : "";
  $("foot-right").textContent = `${location.host}`;
}

function renderLeaderboard() {
  const p = snap.phase;
  const finalMode = p.type === "final_table" && snap.tables.length > 0;
  const roundMode = p.type === "play" && snap.leaderboard.some((r) => r.round_rank !== null);
  const rows = roundMode ? [...snap.leaderboard].sort(
    (a, b) => (a.round_rank ?? Infinity) - (b.round_rank ?? Infinity)) : snap.leaderboard;
  const inRound = roundMode || finalMode;
  $("lb-title").textContent = finalMode ? "Final Table" : inRound ? "Leaderboard · this round and total" : "Leaderboard · total P&L";
  const table = $("lb");
  // Fit up to ~32 teams on a 1080p screen without scrolling.
  table.classList.toggle("dense", rows.length > 18);
  table.style.fontSize = rows.length > 26 ? "0.8vw" : rows.length > 18 ? "0.9vw" : "";
  const head = h("tr", null,
    h("th", null, "#"), h("th", null, "Team"),
    finalMode ? h("th", { class: "num" }, "Chips") : inRound ? h("th", { class: "num" }, "Round") : null,
    finalMode ? null : h("th", { class: "num" }, "Total"),
    inRound && !finalMode ? h("th", { class: "num" }, "Rebuys") : null,
    h("th", null, ""));
  const finalIds = new Set(finalMode ? snap.tables[0].seats.map((s) => s.team_id) : []);
  const body = rows.map((r) => {
    const out = r.status === "eliminated";
    const dim = finalMode && !finalIds.has(r.team_id);
    const rank = roundMode ? r.round_rank : r.rank;
    const cls = [rank !== null && rank <= 3 && !dim ? "top3" : "", dim ? "dim" : "", finalIds.has(r.team_id) ? "final-seat" : ""].join(" ");
    return h("tr", { class: cls },
      h("td", { class: "rank" }, rank ?? "–"),
      h("td", { class: "name" }, r.name),
      finalMode
        ? h("td", { class: "num" + (out ? " out" : "") }, finalIds.has(r.team_id) ? (out ? "OUT" : chips(r.stack)) : "")
        : inRound ? h("td", { class: "num " + pnlClass(r.pnl) }, r.pnl === null ? "–" : signed(r.pnl)) : null,
      finalMode ? null : h("td", { class: "num " + pnlClass(r.cumulative) }, signed(r.cumulative)),
      inRound && !finalMode
        ? h("td", { class: "num" + (out ? " out" : "") }, r.rebuys === null ? "–" : out ? "OUT" : `${r.rebuys}`)
        : null,
      h("td", null, sparkline(r.spark)));
  });
  clear(table, h("thead", null, head), h("tbody", null, body));
}

function renderTables() {
  const right = $("right");
  const nm = names();
  const grid = h("div", { class: "tables" }, snap.tables.map((t) => {
    const seats = t.seats.map((s) => h("div", {
      class: "seat" + (s.folded ? " folded" : "") + (s.to_act ? " to-act" : ""),
    },
      h("span", { class: "sname" },
        s.button ? h("span", { class: "btn-dot" }, "D") : null,
        s.name, s.bet ? h("span", { class: "bet" }, chips(s.bet)) : null),
      h("span", { class: "chips" }, chips(s.chips))));
    return h("div", { class: "ttable" },
      h("div", { class: "thead" }, h("span", { class: "tname" }, `Table ${t.no}`), h("span", { class: "variant" }, t.variant_name)),
      h("div", { class: "board" }, cards(t.board), h("span", { class: "pot" }, t.pot ? `Pot ${chips(t.pot)}` : "")),
      seats,
      h("div", { class: "muted", style: { fontSize: ".7vw", marginTop: ".3vw", minHeight: "1vw" } },
        t.last_action ? describeAction(t.last_action, nm) : ""));
  }));
  clear(right, h("h2", null, "Tables"), grid);
}

const SEAT_POS = [[50, 100], [8, 78], [8, 22], [50, 0], [92, 22], [92, 78]];
const EIGHT_SEAT_POS = [[50, 100], [17, 87], [4, 50], [17, 13],
                        [50, 0], [83, 13], [96, 50], [83, 87]];

function renderFinal() {
  const t = snap.tables[0];
  const nm = names();
  const felt = h("div", { class: "felt" },
    h("div", { class: "center" },
      h("div", { class: "vname" }, t.variant_name),
      h("div", { class: "board" }, cards(t.board)),
      h("div", { class: "pot" }, t.pot ? `Pot ${chips(t.pot)}` : ""),
      h("div", { class: "act" }, t.last_action ? describeAction(t.last_action, nm) : "")),
    t.seats.map((s, i) => {
      const seats = t.seats.length > SEAT_POS.length ? EIGHT_SEAT_POS : SEAT_POS;
      const [x, y] = seats[i];
      const out = s.status === "eliminated";
      return h("div", {
        class: "fseat" + (s.to_act ? " to-act" : "") + (s.folded ? " folded" : "") + (out ? " out" : ""),
        style: { left: `${x}%`, top: `${y}%` },
      },
        h("div", { class: "n" }, (s.button ? "Ⓓ " : "") + s.name),
        h("div", { class: "c" }, out ? "OUT" : chips(s.chips)),
        h("div", { class: "h" }, s.hole ? cards(s.hole) : (s.folded || out ? "" : [card(null), card(null)])),
        h("div", { class: "b" }, s.bet ? `bet ${chips(s.bet)}` : ""));
    }));
  clear($("right"), h("div", { class: "felt-wrap" }, felt));
}

function renderIdle() {
  const p = snap.phase;
  const right = $("right");
  let big, sub;
  if (p.type === "done" && snap.final_results) {
    const top = snap.final_results.slice(0, 3);
    const order = [top[1], top[0], top[2]].filter(Boolean);
    clear(right, h("div", { class: "tv-idle" },
      h("div", { class: "big" }, "Champions"),
      h("div", { class: "podium" }, order.map((r) => h("div", { class: "p" + (r.place === 1 ? " first" : "") },
        h("div", { class: "place" }, ["", "1st", "2nd", "3rd"][r.place]),
        h("div", { class: "who" }, r.name),
        h("div", { class: "mono" }, `${chips(r.stack)} chips`))))));
    return;
  }
  if (p.type === "setup") { big = "Submit your bot"; sub = "Sign in with your team code and upload a .py file"; }
  else if (p.type === "adjust") { big = "Adjust window"; sub = "Uploads are open. Your new bot plays when the next round starts."; }
  else if (p.type === "break") { big = p.label; sub = p.status === "pending" ? "See you next round" : ""; }
  else if (p.type === "done") { big = "That's the event"; sub = "Thanks for playing"; }
  else { big = p.status === "pending" ? "Next up" : p.label; sub = p.status === "pending" ? p.label : "Seating bots…"; }
  const next = p.next && p.type !== "done" ? `Next: ${p.next.label}` : "";
  clear(right, h("div", { class: "tv-idle" },
    h("div", { class: "big" }, big),
    h("div", { class: "sub" }, sub),
    p.type === "setup" || p.type === "adjust" ? h("div", { class: "url" }, location.host) : null,
    h("div", { class: "muted" }, next)));
}

connect();
