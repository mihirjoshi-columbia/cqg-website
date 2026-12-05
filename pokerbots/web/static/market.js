import { api, chips, clear, clockText, h } from "./common.js";

const app = document.getElementById("app");
const view = h("div");
const notice = h("p", { role: "status" });
clear(app, notice, view);

let activeId = null;
let busy = false;
let snapshot = null;

async function refresh() {
  try {
    snapshot = await api("/api/team/markets");
    if (!busy && !view.contains(document.activeElement)) render();
  } catch (error) {
    notice.textContent = error.message;
    if (error.status === 401 || error.status === 403) {
      clear(view, h("a", { href: "/team" }, "Sign in with a personal code"));
    }
  }
}

async function trade(market, action, order = {}) {
  if (busy) return;
  busy = true;
  try {
    await api("/api/team/markets", { json: { market_id: market.id, action, ...order } });
    notice.textContent = { mint: "Pair created.", sell: "Offer posted.",
      buy: "Share purchased.", cancel: "Offer cancelled.", redeem: "Pair returned for 100 credits." }[action];
  } catch (error) {
    notice.textContent = error.message;
  } finally {
    await refresh();
    busy = false;
    render();
  }
}

function orderForm(market) {
  const side = h("select", { "aria-label": "Share to sell" },
    h("option", { value: "yes" }, "YES"), h("option", { value: "no" }, "NO"));
  const price = h("input", { type: "number", min: 1, max: 99, step: 1, required: true,
    placeholder: "1–99", "aria-label": "Offer price in credits" });
  return h("form", { class: "row", onsubmit: (event) => {
    event.preventDefault();
    trade(market, "sell", { side: side.value, price: price.valueAsNumber });
  } }, side, price, h("button", { type: "submit", class: "secondary" }, "Offer one share"));
}

function outcome(market) {
  if (market.payout_yes === null) return market.open ? "Trading open" : "Trading closed";
  if (market.payout_yes === 50) return "No completed hand · both sides paid 50";
  return `${market.payout_yes ? "YES" : "NO"} won · contested pot ${chips(market.last_pot)} chips`;
}

function render() {
  if (!snapshot) return;
  const current = snapshot.markets.filter((market) => market.current);
  const market = current.find((entry) => entry.id === activeId) || current.at(-1);
  const settled = snapshot.markets.filter((entry) => entry.payout_yes !== null);
  const picker = h("select", { "aria-label": "Poker table", onchange: (event) => {
    activeId = Number(event.target.value);
    render();
  } }, [...current].reverse().map((entry) => h("option", { value: entry.id }, `Table ${entry.table}`)));
  if (market) picker.value = market.id;
  const panel = h("section", { class: "card" }, h("h1", null, "Prediction market"),
    h("p", null, `${chips(snapshot.credits)} play credits available`),
    h("p", { class: "muted" }, "Create one YES and one NO share for 100 credits. Trade individual shares with other participants. Uncalled wagers do not count. A winning share pays 100 credits after the round."),
    market ? picker : h("p", null, "Markets open when bots start playing."),
    market ? h("h2", null, `Will the last completed hand at Table ${market.table} build a contested pot of at least ${chips(market.threshold)} chips?`) : null,
    market ? h("p", { class: "muted" }, market.open && snapshot.trading_time_left !== null
      ? `Trading closes in ${clockText(snapshot.trading_time_left)}` : outcome(market)) : null,
    market && market.payout_yes === null ? h("p", null,
      `Available shares · YES ${market.holdings.yes || 0} · NO ${market.holdings.no || 0}`) : null,
    market?.open ? h("div", { class: "row" },
      h("button", { disabled: snapshot.credits < 100, onclick: () => trade(market, "mint") },
        "Create YES + NO pair · 100 credits"),
      (market.holdings.yes > 0 && market.holdings.no > 0)
        ? h("button", { class: "secondary", onclick: () => trade(market, "redeem") }, "Return pair · 100 credits")
        : null,
      orderForm(market)) : null);
  const offers = market && market.payout_yes === null ? h("section", { class: "card" },
    h("h2", null, "Open offers"),
    market.offers.length ? h("ul", null, market.offers.map((offer) => h("li", { class: "row" },
      `${offer.side.toUpperCase()} · ${offer.price} credits · ${offer.seller}`,
      offer.mine
        ? h("button", { class: "secondary", onclick: () => trade(market, "cancel", { offer_id: offer.id }) }, "Cancel")
        : h("button", { disabled: !market.open || snapshot.credits < offer.price,
          onclick: () => trade(market, "buy", { offer_id: offer.id }) }, "Buy"))))
      : h("p", null, "No offers yet.")) : null;
  clear(view, panel, offers,
    snapshot.recent.length ? h("section", { class: "card" }, h("h2", null, "Your trades"),
      h("ul", null, snapshot.recent.map((fill) => h("li", null,
        `${fill.sold ? "Sold" : "Bought"} ${fill.side.toUpperCase()} for ${fill.price} credits · Table ${fill.table}`)))) : null,
    settled.length ? h("section", { class: "card" }, h("h2", null, "Settled markets"),
      h("ul", null, settled.map((entry) => h("li", null,
        `${entry.label} · Table ${entry.table} · ${outcome(entry)}`)))) : null);
}

refresh();
setInterval(refresh, 3000);
