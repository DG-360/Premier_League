/* Betable: win / draw / lose suggestions from Kalshi and DraftKings prices.
   Banker = win 75%+, Strong = win 65-75%, Safe = win or draw 85%+. */
(function(){
  let betOdds = {};
  const css = document.createElement("style");
  css.textContent = ".bo-tag{display:inline-block;padding:2px 7px;border-radius:6px;font-size:10px;font-weight:700;background:rgba(0,255,135,.14);color:var(--green,#00ff87)}"
    + ".bo-tag.none{background:rgba(255,255,255,.07);color:var(--txt2)}.bo-c{padding:12px 14px;border-top:1px solid rgba(255,255,255,.06);font-size:12px;line-height:1.6}"
    + ".bo-c .t,.bo-c.t{display:flex;justify-content:space-between;gap:8px;align-items:center}.bo-c b.p{font-size:15px}.bo-c small{color:var(--txt2);font-size:11px}.bo-w{color:#ffc14d}";
  document.head.appendChild(css);

  const pct = x => Math.round(x * 100) + "%", usd = x => "$" + x.toFixed(2);
  /* What $1 returns, stake included. Kalshi: price plus its usual fee, 7% x price x (1 - price). */
  const kalPay = price => 1 / (price + 0.07 * price * (1 - price));

  function pick(m, o, notLose){
    if (!o || !Array.isArray(o.p)) return null;
    const [h, d, a] = o.p, home = h >= a, win = Math.max(h, a), opp = home ? 2 : 0, w = home ? 0 : 2;
    const team = teamNm(home ? m.h : m.a);
    const level = notLose ? (win + d >= .8 ? "SAFE" : null) : win >= .75 ? "BANKER" : win >= .65 ? "STRONG" : win + d >= .85 ? "SAFE" : null, safe = level === "SAFE";
    return { m, o, level, safe, side: w, prob: safe ? win + d : win, text: team + (safe ? " to win or draw" : " to win"),
      dk: o.dk ? (safe ? 1 / (1 / o.dk[w] + 1 / o.dk[1]) : o.dk[w]) : null,
      kal: o.kal ? kalPay(safe ? 1 - o.kal[opp].b : o.kal[w].a) : null };
  }
  const won = (x, r) => { const y = r.h > r.a ? 0 : r.h < r.a ? 2 : 1; return y === x.side || (x.safe && y === 1); };
  const pays = x => [["DraftKings", x.dk], ["Kalshi", x.kal]].filter(z => z[1]).map(z => z[0] + " <b>" + usd(z[1]) + "</b>").join(" · ");
  const game = m => esc(teamNm(m.h)) + " v " + esc(teamNm(m.a));

  function card(x){
    const gap = x.o.gap > .05 ? '<br><span class="bo-w">The two sites differ by ' + pct(x.o.gap) + ": check the team news</span>" : "";
    return '<div class="bo-c"><div class="t"><small>' + game(x.m) + '</small><span class="bo-tag">' + x.level + '</span></div>'
      + '<div class="t"><b class="p">' + esc(x.text) + '</b><b class="p">' + pct(x.prob) + '</b></div>'
      + "$1 becomes, if right: " + pays(x) + gap + "</div>";
  }
  function combo(list){
    const chance = list.reduce((s, x) => s * x.prob, 1), all = k => list.every(x => x[k]) ? list.reduce((s, x) => s * x[k], 1) : null;
    const low = ["dk", "kal"].map(all).some(x => x && x < 1) ? '<br><span class="bo-w">Pays back less than your $1 on at least one site, even if right</span>' : "";
    return '<div class="bo-c"><div class="t"><b class="p">' + list.length + " picks together</b><b class=\"p\">" + pct(chance) + "</b></div><small>"
      + list.map(x => esc(x.text)).join(" + ") + "</small><br>$1 becomes, if all are right: " + pays({ dk: all("dk"), kal: all("kal") }) + low + "</div>";
  }
  function record(){
    const rows = ALL.map(m => ({ x: pick(m, betOdds[m.id]), r: results[m.id] })).filter(z => z.r && z.x && z.x.level);
    if (!rows.length) return '<div class="bt-empty">Starts after the first suggested match is played.</div>';
    const ok = rows.filter(z => won(z.x, z.r)), back = rows.reduce((s, z) => s + (won(z.x, z.r) ? (z.x.dk || z.x.kal) : 0), 0);
    return '<div class="bo-c"><b>' + ok.length + " of " + rows.length + " right</b> · $1 on each: " + usd(rows.length) + " became " + usd(back) + "</div>";
  }

  /* The next round to suggest, from matches that have not started. A postponed
     match, days away from the rest of its round, does not hold the page back;
     it is shown with whichever round it is finally played in. */
  function nextRound(all, open, ko){
    const rounds = {}; all.forEach(m => (rounds[m.mw] = rounds[m.mw] || []).push(ko(m)));
    const usual = m => { const k = rounds[m.mw].slice().sort((a, b) => a - b); return Math.abs(ko(m) - k[k.length >> 1]) < 5 * 86400; };
    const list = open.slice().sort((a, b) => ko(a) - ko(b)), first = list.find(usual) || list[0];
    if (!first) return null;
    const main = list.filter(m => m.mw === first.mw && usual(m) === usual(first)), end = Math.max(...main.map(ko));
    return { mw: first.mw, matches: list.filter(m => main.includes(m) || (!usual(m) && ko(m) <= end)) };
  }

  window.viewBetable = function(){
    const now = Date.now() / 1000, next = nextRound(ALL, ALL.filter(m => !locked(m) && !results[m.id]), m => koOf(m) / 1000), week = next ? next.mw : betableMW(), title = typeof roundName === "function" ? roundName(week) : "MW " + week;
    const list = (next ? next.matches : []).map(m => { const o = betOdds[m.id]; return { m, x: o && now - o.at < 36 * 3600 ? pick(m, o) : null }; });
    const good = list.map(z => z.x).filter(x => x && x.level).sort((a, b) => b.prob - a.prob), rest = list.filter(z => !z.x || !z.x.level);
    const seen = Math.max(0, ...list.map(z => (betOdds[z.m.id] || {}).at || 0));
    const fresh = seen ? "<p>Prices updated " + new Date(seen * 1000).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) + "</p>" : "";
    const safer = list.map(z => z.x && pick(z.m, z.x.o, true)).filter(x => x && x.level).sort((a, b) => b.prob - a.prob);
    const head = (t, s) => '<div class="panel-h"><h3>' + t + "</h3><small>" + s + "</small></div>";
    return '<div class="panel"><div class="bt-hero"><h2>BETABLE · ' + esc(title) + "</h2><p>Win, draw or lose, from Kalshi and DraftKings prices</p>" + fresh + "</div>"
      + head("Suggestions", "chance of being right") + (good.length ? good.map(card).join("") : '<div class="bt-empty">No match is safe enough to suggest.</div>')
      + (good.length > 1 ? head("Combo", "every pick must be right") + combo(good.slice(0, 2)) + (good.length > 2 ? combo(good.slice(0, 3)) : "") : "")
      + (safer.length > 1 ? head("Safer combo", "win or draw, 80%+ each") + combo(safer.slice(0, 2)) + (safer.length > 2 ? combo(safer.slice(0, 3)) : "")
        + '<div class="bo-c"><small>Right more often, but pays very little: past combos like these gave back about $0.82-0.89 per $1.</small></div>' : "")
      + (rest.length ? head("No suggestion", "home · draw · away") + rest.map(z => '<div class="bo-c t"><span>' + game(z.m) + "</span><small>" + (z.x ? z.x.o.p.map(pct).join(" · ") : "no fresh prices") + "</small></div>").join("") : "")
      + head("Track record", "last price before kick-off") + record()
      + '<div class="bo-c"><small>Returns include your $1 and are estimates; prices move. Over past seasons, betting $1 on picks like these gave back about $0.96 on average, and combos usually less. For fun, not a way to earn money. 18+</small></div></div>';
  };
  ref("betOdds").on("value", s => { betOdds = s.val() || {}; if (me) paint(); });
})();
