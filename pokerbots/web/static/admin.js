import { api, cards, chips, clear, clockText, describeAction, h, lineChart, pnlClass, signed, STATUS_LABEL, timeAgo } from "./common.js";

const app = document.getElementById("app");
const topright = document.getElementById("topright");
let ov = null;
let selected = null;
let detail = null;
let timers = [];
const names = {};

const roomBox = h("div", { class: "card" });
const phaseBox = h("div", { class: "card" });
const createBox = h("div", { class: "card" });
const teamsBox = h("div", { class: "card" });
const detailBox = h("div", { class: "card" });
const tablesBox = h("div", { class: "card" });
const handsBox = h("div", { class: "card" });
const flash = h("div");
const personalCode = h("div");

async function boot() {
  try {
    ov = await api("/api/admin/overview");
    showConsole();
  } catch (e) {
    if (e.status === 401) showLogin();
    else clear(app, h("p", { class: "error" }, e.message));
  }
}

function showLogin(msg) {
  timers.forEach(clearInterval);
  timers = [];
  const pw = h("input", { type: "password", placeholder: "Admin password", autocomplete: "current-password", "aria-label": "Admin password" });
  const err = h("p", { class: "error" }, msg || "");
  clear(topright);
  clear(personalCode);
  clear(app, h("div", { class: "card login" }, h("form", {
    onsubmit: async (ev) => {
      ev.preventDefault();
      try { await api("/api/admin/login", { json: { password: pw.value } }); boot(); } catch (e) { err.textContent = e.message; }
    },
  }, h("h2", null, "Admin sign-in"), pw, h("div", { style: { height: "12px" } }), h("button", { type: "submit" }, "Sign in"), err)));
  pw.focus();
}

function say(text, bad) {
  clear(flash, h("div", { class: "notice" + (bad ? " bad" : "") }, text));
  setTimeout(() => clear(flash), 6000);
}

async function act(fn, okText) {
  try { const r = await fn(); if (okText) say(okText); await refresh(); return r; } catch (e) { say(e.message, true); if (e.status === 401) showLogin(); }
}

function showConsole() {
  clear(topright,
    h("a", { href: "/tv", target: "_blank", style: { color: "#fff" } }, "Open TV board"),
    h("a", { href: "/api/admin/export.csv", style: { color: "#fff" } }, "Export CSV"),
    h("button", { class: "secondary", style: { color: "#fff", borderColor: "#26466E" }, onclick: async () => { await api("/api/logout", { json: {} }); showLogin(); } }, "Sign out"));
  renderCreate();
  clear(app, flash, personalCode, roomBox, phaseBox, h("div", { class: "admin-layout" }, h("div", null, teamsBox, createBox), h("div", null, detailBox)), tablesBox, handsBox);
  renderAll();
  timers.forEach(clearInterval);
  timers = [setInterval(refresh, 2000), setInterval(refreshDetail, 3000)];
  loadHands();
}

async function refresh() {
  try { ov = await api("/api/admin/overview"); renderAll(); } catch (e) { if (e.status === 401) showLogin("Session ended."); }
}

function renderAll() {
  for (const t of ov.teams) names[t.team_id] = t.name;
  renderRoom();
  renderPhase();
  renderTeams();
  renderTables();
  if (!selected) clear(detailBox, h("h2", null, "Bot detail"), h("p", { class: "muted" }, "Pick a team on the left to see its metrics, versions, log and controls."));
}

function renderRoom() {
  const code = ov.room_code;
  const canOpen = ov.phase.type === "setup";
  clear(roomBox, h("h2", null, "Room sign-in"),
    code ? h("div", { class: "code-box" }, code) : null,
    h("div", { class: "row" },
      h("a", { href: "/team", target: "_blank", rel: "noopener" }, "Player sign-in page"),
      canOpen ? h("button", { class: code ? "secondary" : "lime", onclick: () => act(
        () => api("/api/admin/room", { json: { action: code ? "close" : "open" } })
      ) }, code ? "Close room joining" : "Open room joining") : null),
    h("p", { class: "muted" }, code
      ? "Share this code with the room. Joining closes automatically when you leave setup."
      : "Room joining is closed."));
}

function renderPhase() {
  const p = ov.phase;
  const btn = (label, action, cls = "secondary", extra = {}) => h("button", {
    class: cls, onclick: () => {
      if (action === "advance" && !confirm(`End "${p.label}" and move to "${p.next ? p.next.label : "the end"}"?`)) return;
      act(() => api("/api/admin/phase", { json: { action, ...extra } }), `${label}: done`);
    },
  }, label);
  const mins = h("input", { type: "text", value: "5", style: { width: "60px" }, "aria-label": "Minutes" });
  clear(phaseBox,
    h("div", { class: "row" },
      h("h2", { style: { margin: 0 } }, p.label),
      h("span", { class: "pill " + p.status }, p.status),
      h("span", { class: "muted" }, p.type),
      p.remaining !== null ? h("span", { class: "mono", style: { fontSize: "20px" } }, clockText(p.remaining)) : null,
      h("span", { class: "spacer" }),
      h("span", { class: "muted" }, `sandbox: ${ov.backend}`)),
    h("div", { class: "row", style: { marginTop: "10px" } },
      p.status === "pending" ? btn("Start phase", "start", "lime") : null,
      p.status === "running" ? btn("Pause", "pause") : null,
      p.status === "paused" ? btn("Resume", "resume", "lime") : null,
      p.next ? btn(`Advance to: ${p.next.label}`, "advance") : null,
      p.minutes ? [mins, h("button", { class: "secondary", onclick: () => act(() => api("/api/admin/phase", { json: { action: "extend", minutes: Number(mins.value) } }), "Timer changed") }, "Add minutes")] : null,
      p.type === "play" ? btn("Reseat now", "reseat") : null),
    h("div", { class: "phase-list" }, ov.phases.map((ph) => h("span", { class: "ph" + (ph.current ? " current" : "") }, ph.label + (ph.minutes ? ` · ${ph.minutes}m` : "")))),
    ov.testing.length ? h("p", { class: "muted" }, `Testing uploads: ${ov.testing.map((v) => `${names[v.team_id] || v.team_id} v${v.version_no}`).join(", ")}`) : null,
    ov.final_results ? h("p", null, h("strong", null, "Final table: "), ov.final_results.map((r) => `${r.place}. ${r.name} (${chips(r.stack)})`).join(" · ")) : null);
}

function renderCreate() {
  const name = h("input", { type: "text", placeholder: "Team name", maxlength: "40", "aria-label": "Team name" });
  const members = h("input", { type: "number", min: 1, max: 30, required: "",
    "aria-label": "Number of member codes" });
  members.value = "1";
  const out = h("div");
  clear(createBox, h("h2", null, "Add a team"),
    h("form", {
      class: "row", onsubmit: async (ev) => {
        ev.preventDefault();
        const r = await act(() => api("/api/admin/teams", { json: { name: name.value, members: Number(members.value) } }));
        if (r) {
          name.value = "";
          clear(out, h("p", null, `Personal codes for ${r.name}. Copy these now and give each participant a different code.`),
            r.codes.map((code) => h("div", { class: "code-box" }, code)));
        }
      },
    }, name, h("label", { class: "row" }, "Member codes", members), h("button", { type: "submit" }, "Create")), out);
}

function renderTeams() {
  const rows = [...ov.teams].sort((a, b) => ((a.standing && a.standing.rank) || 999) - ((b.standing && b.standing.rank) || 999));
  clear(teamsBox, h("h2", null, `Teams (${rows.length})`),
    h("div", { class: "scroll-x" }, h("table", { class: "data" },
      h("thead", null, h("tr", null, ["#", "Team", "Bot", "Status", "Round", "Total", "Chips", "Rebuys", "Hands", "VPIP", "PFR", "AF", "avg ms", "p99", "T/O", "Err", "Rst", "CPU", "Mem"].map((c, i) => h("th", { class: i >= 4 ? "num" : "" }, c)))),
      h("tbody", null, rows.map((t) => {
        const s = t.standing || {}, st = t.stats || {}, tm = t.timing || {};
        return h("tr", { class: "clickable" + (selected === t.team_id ? " selected" : ""), onclick: () => { selected = t.team_id; detail = null; refreshDetail(); renderTeams(); loadHands(); } },
          h("td", null, s.rank || ""), h("td", null, t.name + (t.disabled ? " (disabled)" : ""),
            h("div", { class: "muted" }, `${t.joined} joined`)),
          h("td", null, t.active_version ? `v${t.active_version}` : "–"),
          h("td", null, h("span", { class: "pill " + (s.status || "") }, STATUS_LABEL[s.status] || s.status || "")),
          h("td", { class: "num " + pnlClass(s.pnl) }, s.pnl === null || s.pnl === undefined ? "–" : signed(s.pnl)),
          h("td", { class: "num " + pnlClass(s.cumulative) }, signed(s.cumulative)),
          h("td", { class: "num" }, chips(s.stack)), h("td", { class: "num" }, s.rebuys ?? "–"),
          h("td", { class: "num" }, st.hands ?? "–"), h("td", { class: "num" }, st.vpip_pct ?? "–"), h("td", { class: "num" }, st.pfr_pct ?? "–"),
          h("td", { class: "num" }, st.aggression ?? "–"), h("td", { class: "num" }, tm.mean_ms ?? "–"), h("td", { class: "num" }, tm.p99_ms ?? "–"),
          h("td", { class: "num " + (tm.timeouts ? "down" : "") }, tm.timeouts ?? "–"), h("td", { class: "num " + (tm.errors ? "down" : "") }, tm.errors ?? "–"),
          h("td", { class: "num" }, tm.restarts ?? "–"),
          h("td", { class: "num" }, t.container ? t.container.cpu : "–"), h("td", { class: "num" }, t.container ? t.container.mem.split(" / ")[0] : "–"));
      })))));
}

async function refreshDetail() {
  if (!selected) return;
  try { detail = await api(`/api/admin/teams/${encodeURIComponent(selected)}`); renderDetail(); } catch (e) { if (e.status === 401) showLogin(); }
}

function kpi(label, value, cls = "") {
  return h("div", { class: "kpi" }, h("div", { class: "label" }, label), h("div", { class: "value " + cls }, value));
}

function renderDetail() {
  const d = detail;
  if (!d) return;
  const tid = d.team.id;
  const teamAct = (action, confirmText, memberId) => () => {
    if (confirmText && !confirm(confirmText)) return;
    act(async () => {
      const r = await api(`/api/admin/teams/${encodeURIComponent(tid)}/action`, { json: { action, member_id: memberId } });
      if (r.code) clear(personalCode, h("div", { class: "card" },
        h("p", null, `Personal code for ${d.team.name}. Copy it before dismissing.`),
        h("div", { class: "code-box" }, r.code),
        h("button", { class: "secondary", onclick: () => clear(personalCode) }, "Dismiss")));
      return r;
    }, ["member_code", "new_code", "rotate_member_code"].includes(action) ? null : `${action}: done`);
  };
  const L = d.live;
  const s = L ? L.stats : null, tm = L ? L.timing : null;
  clear(detailBox,
    h("div", { class: "row" }, h("h2", { style: { margin: 0 } }, d.team.name), L ? h("span", { class: "pill " + L.status }, STATUS_LABEL[L.status] || L.status) : null,
      h("span", { class: "spacer" }), h("button", { class: "secondary", onclick: () => { selected = null; detail = null; renderAll(); loadHands(); } }, "Close")),
    h("div", { class: "row", style: { margin: "10px 0" } },
      d.team.disabled ? h("button", { class: "secondary", onclick: teamAct("enable") }, "Enable") : h("button", { class: "danger", onclick: teamAct("disable", `Disable ${d.team.name}? Their bot leaves its table at the next hand.`) }, "Disable"),
      h("button", { class: "secondary", onclick: teamAct("grant_upload") }, "Grant +1 upload"),
      h("button", { class: "secondary", onclick: teamAct("rollback", "Roll back to the previous working version?") }, "Roll back version"),
      h("button", { class: "secondary", onclick: teamAct("restart_bot") }, "Restart bot"),
      h("button", { class: "secondary", onclick: teamAct("member_code") }, "Generate personal code")),
    h("h3", null, "Team members"),
    h("ul", null, d.members.map((member) => h("li", { class: "row" },
      h("span", null, member.display_name ? `${member.display_name} · #${member.id}` : "Unclaimed code"),
      member.display_name ? h("button", { class: "secondary", onclick: teamAct(
        member.can_upload ? "deny_member_upload" : "allow_member_upload", null, member.id
      ) }, member.can_upload ? "Remove upload access" : "Allow uploads") : null,
      member.display_name ? h("button", { class: "secondary", onclick: teamAct("rotate_member_code",
        "Replace the personal code and sign this member out?", member.id) }, "Replace code") : null,
      h("button", { class: "secondary", onclick: teamAct("revoke_member",
        "Revoke this personal code and sign out its holder?", member.id) }, "Revoke code")))),
    h("p", { class: "muted" }, `Uploads: ${d.uploads.unlimited ? "unlimited" : d.uploads.allowed ? d.uploads.remaining + " left" : d.uploads.reason}`),
    L ? h("div", { class: "grid kpis" },
      kpi("Round P&L", signed(L.pnl), pnlClass(L.pnl)), kpi("Chips", chips(L.stack)), kpi("Rebuys", L.rebuys), kpi("Table", L.table ?? "–"),
      kpi("Version", `v${L.version}` + (L.pending_version ? ` → v${L.pending_version}` : "")),
      kpi("Hands", chips(s.hands)), kpi("VPIP / PFR", `${s.vpip_pct} / ${s.pfr_pct}`), kpi("Aggression", s.aggression),
      kpi("Went to SD", s.wtsd_pct + "%"), kpi("Won at SD", s.wsd_pct + "%"),
      kpi("Biggest win", signed(s.biggest_win), "up"), kpi("Biggest loss", signed(s.biggest_loss), "down"),
      kpi("avg / p99 / max", `${tm.mean_ms} / ${tm.p99_ms} / ${tm.max_ms}`), kpi("Timeouts", tm.timeouts, tm.timeouts ? "down" : ""),
      kpi("Errors / invalid", `${tm.errors} / ${s.invalid}`), kpi("Crashes / restarts", `${tm.crashes} / ${tm.restarts}`),
      L.container ? kpi("CPU / mem", `${L.container.cpu} / ${L.container.mem.split(" / ")[0]}`) : null) : h("p", { class: "muted" }, "Not loaded in a play phase right now."),
    L && L.series.length > 1 ? [h("h3", { style: { margin: "14px 0 4px", fontSize: "14px" } }, "Total P&L over time"), lineChart(L.series)] : null,
    L && s && Object.keys(s.by_variant || {}).length ? h("table", { class: "data", style: { marginTop: "10px" } },
      h("thead", null, h("tr", null, h("th", null, "Variant"), h("th", { class: "num" }, "Hands"), h("th", { class: "num" }, "P&L"))),
      h("tbody", null, Object.entries(s.by_variant).map(([k, v]) => h("tr", null, h("td", null, k), h("td", { class: "num" }, v.hands), h("td", { class: "num " + pnlClass(v.pnl) }, signed(v.pnl)))))) : null,
    d.standings.length ? h("table", { class: "data", style: { marginTop: "10px" } },
      h("thead", null, h("tr", null, h("th", null, "Phase"), h("th", { class: "num" }, "P&L"), h("th", { class: "num" }, "Rebuys"), h("th", { class: "num" }, "Hands"))),
      h("tbody", null, d.standings.map((r) => h("tr", null, h("td", null, r.phase), h("td", { class: "num " + pnlClass(r.pnl) }, signed(r.pnl)), h("td", { class: "num" }, r.rebuys), h("td", { class: "num" }, r.hands))))) : null,
    h("h3", { style: { margin: "14px 0 4px", fontSize: "14px" } }, "Versions"),
    h("table", { class: "data" }, h("tbody", null, d.versions.map((v) => h("tr", null,
      h("td", null, `v${v.version_no}`), h("td", null, h("span", { class: "pill " + v.status }, v.status)), h("td", { class: "mono" }, v.filename),
      h("td", { class: "mono" }, v.sha256),
      h("td", { title: new Date(v.uploaded_at * 1000).toISOString() }, timeAgo(v.uploaded_at)),
      h("td", { title: v.uploader?.source_ip }, v.uploader
        ? `${v.uploader.display_name} · #${v.uploader.member_id}` : "Uploader not recorded"),
      h("td", { class: "muted" }, v.report ? (v.report.passed ? `ok · ${v.report.mean_ms}ms avg` : v.report.reason) : ""))))),
    h("h3", { style: { margin: "14px 0 4px", fontSize: "14px" } }, "Live log"),
    h("pre", { class: "log" }, (L && L.log) || (d.versions[0] && d.versions[0].report && d.versions[0].report.log) || "(empty)"));
}

function renderTables() {
  if (!ov.tables.length) { clear(tablesBox, h("h2", null, "Tables"), h("p", { class: "muted" }, "No tables running.")); return; }
  clear(tablesBox, h("h2", null, "Tables (all hole cards)"),
    h("div", { class: "grid two" }, ov.tables.map((t) => h("div", { class: "kpi" },
      h("div", { class: "row" }, h("strong", null, `Table ${t.no}`), h("span", { class: "pill" }, t.variant_name), h("span", { class: "spacer" }), h("span", { class: "mono" }, `pot ${chips(t.pot)}`), h("span", { class: "muted" }, `${t.hands_played} hands`)),
      h("div", { style: { margin: "6px 0" } }, cards(t.board)),
      h("table", { class: "data" }, h("tbody", null, t.seats.map((s) => h("tr", { class: s.to_act ? "selected" : "" },
        h("td", null, (s.button ? "Ⓓ " : "") + s.name + (s.version ? ` v${s.version}` : "")),
        h("td", null, s.hole ? cards(s.hole) : ""),
        h("td", { class: "num" }, chips(s.chips)), h("td", { class: "num muted" }, s.bet ? chips(s.bet) : ""),
        h("td", { class: "muted" }, s.folded ? "folded" : s.all_in ? "all-in" : ""))))),
      h("div", { class: "muted", style: { fontSize: "12px" } }, t.last_action ? describeAction(t.last_action, names) : "")))));
}

async function loadHands() {
  const q = selected ? `?team_id=${encodeURIComponent(selected)}&limit=40` : "?limit=40";
  try {
    const r = await api("/api/admin/hands" + q);
    clear(handsBox,
      h("div", { class: "row" }, h("h2", { style: { margin: 0 } }, selected ? `Hands: ${names[selected] || selected}` : "Recent hands (all tables)"), h("span", { class: "spacer" }), h("button", { class: "secondary", onclick: loadHands }, "Refresh")),
      r.hands.map((hd) => h("div", { class: "hand-row" }, h("details", null,
        h("summary", null, h("span", { class: "mono" }, `#${hd.id}`), ` ${hd.variant} · table ${hd.table} · ${hd.phase} · ${timeAgo(hd.at)} · board `, cards(hd.result.board),
          " · pot ", chips(hd.result.pots.reduce((a, p) => a + p.amount, 0))),
        h("table", { class: "data" }, h("tbody", null, hd.result.players.map((p) => h("tr", null,
          h("td", null, names[p.team_id] || p.team_id), h("td", null, cards(hd.holes[p.team_id])),
          h("td", null, hd.discards && hd.discards[p.team_id] ? ["discarded ", cards([hd.discards[p.team_id]])] : ""),
          h("td", { class: "num" }, hd.start_stacks ? chips(hd.start_stacks[p.team_id]) : ""),
          h("td", { class: "num " + pnlClass(p.delta) }, signed(p.delta)), h("td", { class: "muted" }, p.hand_name || (p.folded ? "folded" : "")))))),
        h("ol", null, hd.result.history.map((a) => h("li", null, `[${a.street}] ` + describeAction(a, names))))))));
  } catch (e) { if (e.status === 401) showLogin(); }
}

boot();
