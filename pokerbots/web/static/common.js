// Shared helpers. Every piece of server data is inserted with textContent
// (via h()), never innerHTML, so team names and bot logs cannot inject markup.

export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
      else el.setAttribute(k, v === true ? "" : String(v));
    }
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const SVG_NS = "http://www.w3.org/2000/svg";
export function svg(tag, attrs, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, String(v));
  for (const c of children.flat()) if (c) el.append(c);
  return el;
}

export function clear(el, ...children) {
  el.replaceChildren(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
}

export async function api(path, opts = {}) {
  const init = { credentials: "same-origin", headers: { "X-PB-Request": "1" }, ...opts };
  if (opts.json !== undefined) {
    init.method = init.method || "POST";
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(opts.json);
  }
  const res = await fetch(path, init);
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON */ }
  if (!res.ok) {
    const err = new Error((data && data.error) || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

const nf = new Intl.NumberFormat("en-US");
export const chips = (n) => (n === null || n === undefined ? "–" : nf.format(n));
export function signed(n) {
  if (n === null || n === undefined) return "–";
  if (n > 0) return "+" + nf.format(n);
  if (n < 0) return "−" + nf.format(-n);
  return "0";
}
export const pnlClass = (n) => (n > 0 ? "up" : n < 0 ? "down" : "");

export function clockText(seconds) {
  if (seconds === null || seconds === undefined) return "";
  const s = Math.max(0, Math.round(seconds));
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  const p = (x) => String(x).padStart(2, "0");
  return hh ? `${hh}:${p(mm)}:${p(ss)}` : `${p(mm)}:${p(ss)}`;
}

const SUITS = { s: "♠", h: "♥", d: "♦", c: "♣" };
export function card(c) {
  if (!c) return h("span", { class: "pcard back" }, "··");
  const rank = c[0] === "T" ? "10" : c[0];
  const red = c[1] === "h" || c[1] === "d";
  return h("span", { class: "pcard" + (red ? " red" : "") }, rank + SUITS[c[1]]);
}
export const cards = (list) => (list || []).map(card);

export function sparkline(values, cls = "spark", w = 100, hgt = 24) {
  const el = svg("svg", { viewBox: `0 0 ${w} ${hgt}`, class: cls, preserveAspectRatio: "none" });
  if (!values || values.length < 2) return el;
  const lo = Math.min(0, ...values), hi = Math.max(0, ...values);
  const span = hi - lo || 1;
  const x = (i) => (i / (values.length - 1)) * w;
  const y = (v) => hgt - ((v - lo) / span) * (hgt - 2) - 1;
  el.append(svg("line", { x1: 0, x2: w, y1: y(0), y2: y(0), stroke: "rgba(169,184,207,.35)", "stroke-width": 1 }));
  const last = values[values.length - 1];
  el.append(svg("polyline", {
    points: values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" "),
    fill: "none", stroke: last >= 0 ? "#6EE39A" : "#FF7A90", "stroke-width": 1.6,
    "vector-effect": "non-scaling-stroke",
  }));
  return el;
}

export function lineChart(points, cls = "chart") {
  // points: [[t, value], ...]
  const w = 600, hgt = 160;
  const el = svg("svg", { viewBox: `0 0 ${w} ${hgt}`, class: cls, preserveAspectRatio: "none" });
  if (!points || points.length < 2) return el;
  const vals = points.map((p) => p[1]);
  const t0 = points[0][0], t1 = points[points.length - 1][0] || t0 + 1;
  const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals), span = hi - lo || 1;
  const x = (t) => ((t - t0) / (t1 - t0 || 1)) * w;
  const y = (v) => hgt - 6 - ((v - lo) / span) * (hgt - 12);
  el.append(svg("line", { x1: 0, x2: w, y1: y(0), y2: y(0), stroke: "currentColor", opacity: 0.25 }));
  el.append(svg("polyline", {
    points: points.map((p) => `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(" "),
    fill: "none", stroke: "#2E9BE0", "stroke-width": 2, "vector-effect": "non-scaling-stroke",
  }));
  return el;
}

export const STATUS_LABEL = {
  playing: "Playing", waiting: "Waiting for seat", restarting: "Restarting", failed: "Bot failed",
  eliminated: "Out", disabled: "Disabled", no_bot: "No bot",
};

export function timeAgo(ts) {
  const s = Math.max(0, Date.now() / 1000 - ts);
  if (s < 60) return `${Math.round(s)}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return new Date(ts * 1000).toLocaleTimeString();
}

export function describeAction(a, names) {
  if (!a) return "";
  const who = (names && names[a.team_id]) || a.team_id;
  const verb = {
    small_blind: "posts SB", big_blind: "posts BB", fold: "folds", check: "checks",
    call: "calls", raise: "raises to", discard: "discards",
  }[a.action] || a.action;
  const amt = a.action === "fold" || a.action === "check" || a.action === "discard" ? "" : " " + chips(a.amount);
  const src = a.source && a.source !== "bot" ? ` (${a.source})` : "";
  return `${who} ${verb}${amt}${src}`;
}
