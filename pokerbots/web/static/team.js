import { api, cards, chips, clear, clockText, describeAction, h, pnlClass, signed, STATUS_LABEL, timeAgo } from "./common.js";

const app = document.getElementById("app");
const topright = document.getElementById("topright");
let me = null;
let pollTimer = null;
let hands = [];
let names = {};
let recoveryCode = null;
const headingBox = h("div");
const recoveryBox = h("div");
const uploadsBox = h("div");
const metricsBox = h("div");
const historyBox = h("div");
const controlsBox = h("div", { class: "card" });
let controlsKey = "";
let controlsMessage = "";
let exportRound = "";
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

function showLogin(message, personal = false) {
  clearInterval(pollTimer);
  me = null;
  recoveryCode = null;
  selectedFile = null;
  uploadMsg = null;
  hands = [];
  names = {};
  clear(handsBox);
  clear(topright, h("a", { href: "/tv", style: { color: "#fff" } }, "Live board"));
  controlsKey = "";
  controlsMessage = "";
  exportRound = "";
  const code = h("input", {
    type: "text", inputmode: personal ? "text" : "numeric", maxlength: personal ? 64 : 6,
    placeholder: personal ? "Personal code" : "6-digit room code", required: true,
    autocomplete: "off", spellcheck: "false", "aria-label": personal ? "Personal code" : "Room code",
  });
  const name = h("input", { type: "text", maxlength: 60, autocomplete: "nickname",
    placeholder: "Display name", required: !personal, "aria-label": "Display name" });
  const error = h("p", { class: "error", role: "alert" }, message || "");
  const submit = h("button", { type: "submit" }, personal ? "Sign in" : "Find my team");
  const form = h("form", { onsubmit: async (event) => {
    event.preventDefault();
    submit.disabled = true;
    error.textContent = "";
    try {
      if (personal) {
        await api("/api/team/login", { json: { code: code.value, display_name: name.value } });
        await boot();
      } else {
        const entry = { code: code.value.trim(), display_name: name.value };
        const { teams } = await api("/api/team/room", { json: { code: entry.code } });
        showTeamPicker(entry, teams);
      }
    } catch (e) {
      error.textContent = e.message;
    } finally {
      submit.disabled = false;
    }
  } }, h("h2", null, personal ? "Personal sign-in" : "Join PokerBots"),
  h("div", { class: "row" }, code, name), h("div", { class: "row" }, submit,
    h("button", { type: "button", class: "secondary", onclick: () => showLogin("", !personal) },
      personal ? "Use room code" : "Use personal code")), error);
  clear(app, h("div", { class: "card login" }, form));
  code.focus();
}

function showTeamPicker(entry, teams) {
  const error = h("p", { class: "error", role: "alert" });
  const select = h("select", { required: true, "aria-label": "Team" },
    h("option", { value: "" }, "Choose your team"),
    teams.map((team) => h("option", { value: team.id }, team.name)));
  const teamName = h("input", { required: true, maxlength: 40, placeholder: "Team name", "aria-label": "Team name" });
  const join = h("button", { type: "submit" }, "Join team");
  const create = h("button", { type: "submit" }, "Create team");
  const refresh = h("button", { class: "secondary", onclick: async () => {
    try {
      const result = await api("/api/team/room", { json: { code: entry.code } });
      showTeamPicker(entry, result.teams);
    } catch (e) { error.textContent = e.message; }
  } }, "Refresh teams");
  async function enroll(event, details) {
    event.preventDefault();
    join.disabled = create.disabled = refresh.disabled = true;
    error.textContent = "";
    try {
      const result = await api("/api/team/room/join", { json: { ...entry, ...details } });
      recoveryCode = result.recovery_code;
      await boot();
    } catch (e) {
      error.textContent = e.message;
      join.disabled = create.disabled = refresh.disabled = false;
    }
  }
  clear(app, h("div", { class: "card login" }, h("h2", null, "Choose your team"),
    h("p", null, `Joining as ${entry.display_name}`),
    teams.length ? h("form", { class: "row", onsubmit: (event) =>
      enroll(event, { action: "join", team_id: select.value }) }, select, join)
      : h("p", null, "No teams yet. Ask your captain to create one, then refresh this list."),
    h("form", { class: "row", onsubmit: (event) =>
      enroll(event, { action: "create", team_name: teamName.value }) },
    h("label", { class: "row" }, "Team captains", teamName), create),
    h("div", { class: "row" }, refresh,
      h("button", { class: "secondary", onclick: () => showLogin() }, "Back")), error));
}

function showDashboard() {
  clear(topright,
    h("a", { href: "/tv", style: { color: "#fff" } }, "Live board"),
    h("a", { href: "/market", style: { color: "#fff" } }, "Prediction market"),
    h("a", { href: "/rules", style: { color: "#fff" } }, "Rules & API"),
    h("button", { class: "secondary", style: { color: "#fff", borderColor: "#26466E" }, onclick: async () => { await api("/api/logout", { json: {} }); showLogin(); } }, "Sign out"));
  clear(app, recoveryBox, headingBox, h("div", { class: "grid two" },
    h("div", null, controlsBox, uploadsBox), metricsBox), historyBox);
  renderRecovery();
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
      me.display_name ? h("span", { class: "muted" }, `Signed in as ${me.display_name}`) : null,
      h("span", { class: "spacer" }),
      h("span", { class: "pill " + p.status }, p.label),
      p.remaining !== null ? h("span", { class: "mono" }, clockText(p.remaining) + " left") : null),
    me.team.disabled ? h("p", { class: "notice bad" }, "Your team is disabled. Talk to an organizer.") : null,
    h("div", { class: "grid kpis", style: { marginTop: "12px" } },
      kpi("Overall rank", st ? `${st.rank} / ${me.field_size}` : "–"),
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
        h("thead", null, h("tr", null, h("th", null, "Version"), h("th", null, "File"), h("th", null, "Status"), h("th", null, "Uploaded"), h("th", null, "Uploaded by"), h("th", null, "Phase"))),
        h("tbody", null, me.versions.map((v) => h("tr", null,
          h("td", null, `v${v.version_no}`), h("td", { class: "mono" }, v.filename),
          h("td", null, h("span", { class: "pill " + v.status }, v.status)),
          h("td", null, timeAgo(v.uploaded_at)), h("td", null, v.uploader?.display_name ?? "—"),
          h("td", { class: "muted" }, v.phase_key)))))));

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

  renderControls();
  const exportSelect = h("select", { "aria-label": "Export round", onchange: (event) => {
    exportRound = event.target.value;
    updateExportLinks();
  } }, h("option", { value: "" }, "All rounds"),
  me.export_rounds.map((round) => h("option", { value: round.key }, round.label)));
  exportSelect.value = exportRound;
  const csv = h("a", { class: "btn" }, "Summary CSV");
  const zip = h("a", { class: "btn" }, "Full data ZIP");
  function updateExportLinks() {
    const query = exportRound ? `phase=${encodeURIComponent(exportRound)}&` : "";
    csv.href = `/api/team/export?${query}summary=true`;
    zip.href = `/api/team/export?${query}`;
  }
  updateExportLinks();
  const results = h("div", { class: "card" }, h("h2", null, "Round results and data"),
    me.rounds.length ? h("ul", null, me.rounds.map((round) => h("li", null,
      `${round.label} · #${round.rank} · ${signed(round.pnl)} · ${round.hands} hands · ${round.settled ? "Winner" : "Leading"} ${round.leaders.join(", ")}`))) : null,
    h("div", { class: "row" }, exportSelect, csv, zip));
  clear(headingBox, header);
  clear(uploadsBox, upload, versions, kit);
  clear(metricsBox, stats, results, logCard);
  clear(historyBox, handsCard);
}

function renderRecovery() {
  const recovery = recoveryCode ? h("details", { class: "card" },
    h("summary", null, "Save your personal sign-in code"),
    h("p", null, "Use this private code if you need to sign in again or switch devices."),
    h("div", { class: "code-box" }, recoveryCode)) : null;
  clear(recoveryBox, recovery);
}

function renderControls() {
  const config = me.parameters;
  // Preserve the form and its draft while the dashboard polls.
  const formKey = JSON.stringify([config.version, config.revision, config.editable]);
  const status = config.applied_revision === config.revision
    ? `Revision ${config.revision} is active.`
    : `Revision ${config.revision} will apply at the next hand for v${config.version}.`;
  if (formKey === controlsKey) {
    const notice = controlsBox.querySelector("[data-parameter-status]");
    if (notice) notice.textContent = status;
    return;
  }
  controlsKey = formKey;
  const fields = Object.entries(config.schema);
  if (!fields.length) {
    clear(controlsBox, h("h2", null, "Live strategy"),
      h("p", { class: "muted" }, "Declare LIVE_PARAMETERS in your bot to tune it during play."));
    return;
  }
  const inputs = new Map();
  const form = h("form", { onsubmit: async (event) => {
    event.preventDefault();
    const submit = event.target.querySelector("button");
    submit.disabled = true;
    const values = Object.fromEntries(fields.map(([name, field]) => {
      const input = inputs.get(name);
      return [name, field.type === "boolean" ? input.checked
        : field.type === "choice" ? input.value : input.valueAsNumber];
    }));
    try {
      await api("/api/team/parameters", { json: { version: config.version, revision: config.revision, values } });
      controlsMessage = "";
    } catch (error) {
      controlsMessage = error.message;
    }
    try {
      me = await api("/api/team/me");
      controlsKey = "";
      render();
    } catch (error) {
      controlsMessage = error.message;
      controlsKey = "";
      renderControls();
    } finally {
      submit.disabled = false;
    }
  } }, fields.map(([name, field]) => {
    let input;
    if (field.type === "choice") {
      input = h("select", null, field.options.map((option) => h("option", { value: option }, option)));
    } else if (field.type === "boolean") {
      input = h("input", { type: "checkbox" });
      input.checked = config.values[name];
    } else {
      input = h("input", { type: "number", required: "", step: field.type === "integer" ? 1 : "any",
        min: field.min, max: field.max });
    }
    if (field.type !== "boolean") input.value = config.values[name];
    input.disabled = !config.editable;
    inputs.set(name, input);
    return h("label", { class: "row" }, h("span", null, field.label), input);
  }), config.editable ? h("button", { type: "submit" }, "Apply for next hand") : null);
  clear(controlsBox, h("h2", null, "Live strategy"),
    h("p", { class: "muted", "data-parameter-status": "" }, status),
    controlsMessage ? h("p", { class: "error" }, controlsMessage) : null, form);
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
    `${r.hands} test hands, ${r.decisions} decisions, avg ${r.mean_ms} ms, `,
    `${r.timeouts} timeouts, ${r.errors} errors.`);
}

async function loadHands() {
  try {
    const teamId = me.team.id;
    const r = await api("/api/team/hands?limit=100");
    if (me?.team.id !== teamId) return;
    hands = r.hands;
    for (const hd of hands) for (const p of hd.players) names[p.team_id] = p.name;
    const byConfig = new Map();
    for (const hd of hands) {
      if (hd.phase !== me.phase.key || !hd.configuration?.version) continue;
      const config = `v${hd.configuration.version} · revision ${hd.configuration.revision}`;
      const group = byConfig.get(config) || { hands: 0, pnl: 0 };
      group.hands += 1;
      group.pnl += hd.players.find((p) => p.team_id === me.team.id).delta;
      byConfig.set(config, group);
    }
    clear(handsBox, byConfig.size ? h("div", null,
      h("h3", null, "Settings comparison · recent hands this round"),
      h("ul", null, [...byConfig].map(([label, row]) =>
        h("li", null, `${label} · ${row.hands} hands · ${signed(row.pnl)} chips`)))) : null, hands.length ? hands.map(handRow) : h("p", { class: "muted" }, "No hands yet."));
  } catch { /* ignore */ }
}

function handRow(hd) {
  const mine = hd.players.find((p) => p.team_id === me.team.id);
  return h("div", { class: "hand-row" },
    h("details", null,
      h("summary", null,
        h("span", { class: "num " + pnlClass(mine && mine.delta), style: { display: "inline-block", minWidth: "70px" } }, mine ? signed(mine.delta) : ""),
        " ", cards(hd.my_hole), "  on  ", hd.board.length ? cards(hd.board) : h("span", { class: "muted" }, "no board"),
        h("span", { class: "meta" }, `  · ${hd.variant} · table ${hd.table}${hd.configuration?.version ? ` · v${hd.configuration.version} / rev ${hd.configuration.revision}` : ""} · ${timeAgo(hd.at)}`)),
      hd.my_discard ? h("div", { class: "meta" }, "You discarded ", cards([hd.my_discard])) : null,
      h("ol", null, hd.history.map((a) => h("li", null, `[${a.street}] ` + describeAction(a, names)))),
      hd.showdown ? h("div", null, "Showdown: ", hd.players.filter((p) => p.shown).map((p) =>
        h("span", { style: { marginRight: "14px" } }, `${p.name} `, cards(p.shown), ` ${p.hand_name || ""} (${signed(p.delta)})`))) : null));
}

boot();
