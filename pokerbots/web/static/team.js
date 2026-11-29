import { api, cards, chips, clear, clockText, describeAction, h, pnlClass, signed, STATUS_LABEL, timeAgo } from "./common.js";

const app = document.getElementById("app");
const topright = document.getElementById("topright");
let me = null;
let pollTimer = null;
let hands = [];
let names = {};
const handsBox = h("div");  // persistent so open <details> survive re-renders

async function boot() {
  try {
    me = await api("/api/team/me");
    showDashboard();
  } catch (e) {
    if (e.status === 401) showLogin();
    else clear(app, h("p", { class: "error" }, e.message));
  }
}

function showLogin(message) {
  clearInterval(pollTimer);
  clear(topright, h("a", { href: "/tv", style: { color: "#fff" } }, "Live board"));
  const input = h("input", { type: "text", placeholder: "XXXX-XXXX-XXXX-…", autocomplete: "off", spellcheck: "false", "aria-label": "Team code" });
  const err = h("p", { class: "error" }, message || "");
  const form = h("form", {
    onsubmit: async (ev) => {
      ev.preventDefault();
      err.textContent = "";
      try {
        await api("/api/team/login", { json: { code: input.value } });
        boot();
      } catch (e) { err.textContent = e.message; }
    },
  },
    h("h2", null, "Team sign-in"),
    h("p", { class: "muted" }, "Enter the code an organizer gave your team. Everyone on the team can use the same code."),
    input, h("div", { style: { height: "12px" } }), h("button", { type: "submit" }, "Sign in"), err);
  clear(app, h("div", { class: "card login" }, form));
  input.focus();
}

function showDashboard() {
  clear(topright,
    h("a", { href: "/tv", style: { color: "#fff" } }, "Live board"),
    h("a", { href: "/rules", style: { color: "#fff" } }, "Rules & API"),
    h("button", { class: "secondary", style: { color: "#fff", borderColor: "#26466E" }, onclick: async () => { await api("/api/logout", { json: {} }); showLogin(); } }, "Sign out"));
  render();
  loadHands();
  clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    try { me = await api("/api/team/me"); render(); } catch (e) { if (e.status === 401) showLogin("Your session ended. Sign in again."); }
  }, 3000);
}

let uploadMsg = null;
let selectedFile = null;

function render() {
  const p = me.phase;
  const st = me.standing;
  const latest = me.versions[0];
  const active = me.versions.find((v) => v.status === "active");

  const header = h("div", { class: "card" },
    h("div", { class: "row" },
      h("h1", { style: { fontSize: "26px" } }, me.team.name),
      h("span", { class: "spacer" }),
      h("span", { class: "pill " + p.status }, p.label),
      p.remaining !== null ? h("span", { class: "mono" }, clockText(p.remaining) + " left") : null),
    me.team.disabled ? h("p", { class: "notice bad" }, "Your team is disabled. Talk to an organizer.") : null,
    h("div", { class: "grid kpis", style: { marginTop: "12px" } },
      kpi("Rank", st ? `${st.rank} / ${me.field_size}` : "–"),
      kpi("This round", st && st.pnl !== null ? signed(st.pnl) : "–", st ? pnlClass(st.pnl) : ""),
      kpi("Total P&L", st ? signed(st.cumulative) : "–", st ? pnlClass(st.cumulative) : ""),
      kpi("Chips", st && st.stack !== null ? chips(st.stack) : "–"),
      kpi("Rebuys", st && st.rebuys !== null ? `${st.rebuys} / ${me.settings.max_rebuys}` : "–"),
      kpi("Bot", st ? STATUS_LABEL[st.status] || st.status : "–")));

  // ---- upload
  const u = me.uploads;
  const allowanceText = !u.allowed ? u.reason
    : u.unlimited ? "Uploads are open. You can replace your bot as often as you like during this phase."
    : `You have ${u.remaining} bot update${u.remaining === 1 ? "" : "s"} left this round. A failed test doesn't use it up.`;
  const fileInput = h("input", { type: "file", accept: ".py", class: "hidden", onchange: (ev) => { selectedFile = ev.target.files[0]; render(); } });
  const testing = latest && latest.status === "testing";
  const drop = h("div", {
    class: "dropzone", onclick: () => fileInput.click(),
    ondragover: (ev) => { ev.preventDefault(); drop.classList.add("drag"); },
    ondragleave: () => drop.classList.remove("drag"),
    ondrop: (ev) => { ev.preventDefault(); drop.classList.remove("drag"); selectedFile = ev.dataTransfer.files[0]; render(); },
  }, selectedFile ? `Selected: ${selectedFile.name} (${Math.ceil(selectedFile.size / 1024)} KB)` : "Drop your bot .py here, or click to choose a file");
  const uploadBtn = h("button", {
    class: "lime", disabled: !u.allowed || !selectedFile || testing || me.team.disabled,
    onclick: async () => {
      const fd = new FormData();
      fd.append("file", selectedFile);
      uploadMsg = { text: "Uploading…" };
      render();
      try {
        const r = await api("/api/team/upload", { method: "POST", body: fd });
        uploadMsg = { text: `Version ${r.version_no} uploaded. Running test hands…` };
        selectedFile = null;
        me = await api("/api/team/me");
      } catch (e) { uploadMsg = { text: e.message, bad: true }; }
      render();
    },
  }, u.counts && u.allowed ? "Upload (uses your update)" : "Upload bot");
  const upload = h("div", { class: "card" },
    h("h2", null, "Your bot"),
    h("p", { class: "muted" }, allowanceText),
    active ? h("p", null, "Live version: ", h("strong", null, `v${active.version_no}`), ` · ${active.filename} · uploaded ${timeAgo(active.uploaded_at)}`)
      : h("p", { class: "notice" }, "No working bot yet. Upload one so you're seated when play starts."),
    u.allowed ? [drop, fileInput, h("div", { class: "row", style: { marginTop: "10px" } }, uploadBtn,
      uploadMsg ? h("span", { class: uploadMsg.bad ? "error" : "muted" }, uploadMsg.text) : null)] : null,
    latest ? versionReport(latest) : null);

  // ---- versions
  const versions = h("div", { class: "card" }, h("h2", null, "Versions"),
    me.versions.length === 0 ? h("p", { class: "muted" }, "Nothing uploaded yet.") :
      h("div", { class: "scroll-x" }, h("table", { class: "data" },
        h("thead", null, h("tr", null, h("th", null, "Version"), h("th", null, "File"), h("th", null, "Status"), h("th", null, "Uploaded"), h("th", null, "Phase"))),
        h("tbody", null, me.versions.map((v) => h("tr", null,
          h("td", null, `v${v.version_no}`), h("td", { class: "mono" }, v.filename),
          h("td", null, h("span", { class: "pill " + v.status }, v.status)),
          h("td", null, timeAgo(v.uploaded_at)), h("td", { class: "muted" }, v.phase_key)))))));

  // ---- stats + log
  const s = me.stats, tm = me.timing;
  const stats = h("div", { class: "card" }, h("h2", null, "This round"),
    s ? h("div", { class: "grid kpis" },
      kpi("Hands", chips(s.hands)), kpi("VPIP", s.vpip_pct + "%"), kpi("PFR", s.pfr_pct + "%"),
      kpi("Aggression", s.aggression), kpi("Showdown won", s.wsd_pct + "%"),
      kpi("Avg decision", tm ? tm.mean_ms + " ms" : "–"), kpi("p99 decision", tm ? "≤" + tm.p99_ms + " ms" : "–"),
      kpi("Timeouts", tm ? tm.timeouts : "–", tm && tm.timeouts ? "down" : ""),
      kpi("Errors", tm ? tm.errors : "–", tm && tm.errors ? "down" : ""),
      kpi("Restarts", tm ? tm.restarts : "–"))
      : h("p", { class: "muted" }, "Stats appear once your bot is playing."),
    s && s.by_variant && Object.keys(s.by_variant).length > 1 ? h("table", { class: "data", style: { marginTop: "12px" } },
      h("thead", null, h("tr", null, h("th", null, "Variant"), h("th", { class: "num" }, "Hands"), h("th", { class: "num" }, "P&L"))),
      h("tbody", null, Object.entries(s.by_variant).map(([k, v]) => h("tr", null, h("td", null, k), h("td", { class: "num" }, chips(v.hands)), h("td", { class: "num " + pnlClass(v.pnl) }, signed(v.pnl)))))) : null);
  const logText = me.live_log || (latest && latest.report && latest.report.log) || "";
  const logCard = h("div", { class: "card" },
    h("div", { class: "row" }, h("h2", null, "Bot log"), h("span", { class: "spacer" }), h("span", { class: "muted" }, me.live_log ? "live bot · last 20 KB" : latest ? `test run of v${latest.version_no}` : "")),
    h("p", { class: "muted", style: { marginTop: 0 } }, "Anything your bot prints, plus tracebacks and engine messages."),
    h("pre", { class: "log" }, logText || "(empty)"));

  const handsCard = h("div", { class: "card" },
    h("div", { class: "row" }, h("h2", null, "Your recent hands"), h("span", { class: "spacer" }), h("button", { class: "secondary", onclick: loadHands }, "Refresh")),
    h("p", { class: "muted", style: { marginTop: 0 } }, "Your cards, plus anyone's cards shown at showdown."),
    handsBox);

  const kit = h("div", { class: "card" }, h("h2", null, "Starter kit"),
    h("p", null, "The SDK, three example bots, and ", h("span", { class: "mono" }, "local_match.py"), ", which runs the real engine on your laptop. Read ", h("a", { href: "/rules" }, "the rules and API"), " first."),
    h("a", { class: "btn", href: "/api/team/starter-kit", style: { textDecoration: "none", display: "inline-block" } }, "Download starter kit"));

  clear(app, header, h("div", { class: "grid two" }, h("div", null, upload, versions, kit), h("div", null, stats, logCard)), handsCard);
}

function kpi(label, value, cls = "") {
  return h("div", { class: "kpi" }, h("div", { class: "label" }, label), h("div", { class: "value " + cls }, value));
}

function versionReport(v) {
  if (v.status === "testing") return h("p", { class: "notice" }, `v${v.version_no}: running test hands in the sandbox… This takes up to a minute.`);
  const r = v.report;
  if (!r) return null;
  if (v.status === "failed" || v.status === "rejected") {
    return h("div", { class: "notice bad" }, h("strong", null, `v${v.version_no} didn't go live. `), r.reason || "",
      r.decisions ? h("div", { class: "muted" }, `${r.decisions} decisions · ${r.timeouts} timeouts · ${r.errors} errors`) : null);
  }
  return h("div", { class: "notice" }, h("strong", null, `v${v.version_no} passed: `),
    `${r.hands} test hands across all variants, ${r.decisions} decisions, avg ${r.mean_ms} ms, `,
    `${r.timeouts} timeouts, ${r.errors} errors.`,
    r.variants ? h("div", { class: "muted" }, Object.entries(r.variants).map(([k, val]) => `${k}: ${val.join(", ")}`).join(" · ")) : null);
}

async function loadHands() {
  try {
    const r = await api("/api/team/hands?limit=30");
    hands = r.hands;
    for (const hd of hands) for (const p of hd.players) names[p.team_id] = p.name;
    clear(handsBox, hands.length ? hands.map(handRow) : h("p", { class: "muted" }, "No hands yet."));
  } catch { /* ignore */ }
}

function handRow(hd) {
  const mine = hd.players.find((p) => p.team_id === me.team.id);
  return h("div", { class: "hand-row" },
    h("details", null,
      h("summary", null,
        h("span", { class: "num " + pnlClass(mine && mine.delta), style: { display: "inline-block", minWidth: "70px" } }, mine ? signed(mine.delta) : ""),
        " ", cards(hd.my_hole), "  on  ", hd.board.length ? cards(hd.board) : h("span", { class: "muted" }, "no board"),
        h("span", { class: "meta" }, `  · ${hd.variant} · table ${hd.table} · ${timeAgo(hd.at)}`)),
      hd.my_discard ? h("div", { class: "meta" }, "You discarded ", cards([hd.my_discard])) : null,
      h("ol", null, hd.history.map((a) => h("li", null, `[${a.street}] ` + describeAction(a, names)))),
      hd.showdown ? h("div", null, "Showdown: ", hd.players.filter((p) => p.shown).map((p) =>
        h("span", { style: { marginRight: "14px" } }, `${p.name} `, cards(p.shown), ` ${p.hand_name || ""} (${signed(p.delta)})`))) : null));
}

boot();
