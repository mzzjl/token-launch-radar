// Launch Radar dashboard: renders window.RADAR (written by main.ts from the
// sealed snapshot). No network, no framework: filter, sort, inspect, export.
(function () {
  "use strict";
  var R = window.RADAR;
  var rows = R.rows.slice();
  var state = { sortKey: "rank", sortDir: 1 };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function money(v) {
    if (v >= 1e9) return "$" + (v / 1e9).toFixed(2) + "B";
    if (v >= 1e6) return "$" + (v / 1e6).toFixed(1) + "M";
    if (v >= 1e3) return "$" + (v / 1e3).toFixed(0) + "K";
    return "$" + v;
  }
  function pct(v) {
    if (v === null || v === undefined) return "—";
    return (v > 0 ? "+" : "") + v.toFixed(1) + "%";
  }

  // Header + stat cards.
  $("asof").innerHTML = "<b>Snapshot " + esc(R.as_of) + "</b>" + esc(R.source);
  var topValue = rows[0] ? rows[0].implied_value_usd : 0;
  var totalValue = rows.reduce(function (a, r) { return a + r.implied_value_usd; }, 0);
  var stats = [
    [R.universe, "protocols scanned", ""],
    [rows.length, "pre-token, ranked", "green"],
    [R.watchlist_size + " / " + R.watchlist_size, "watchlist covered", "green"],
    [money(totalValue), "combined implied value", "amber"],
    [rows[0] ? money(topValue) : "—", rows[0] ? "#1 " + rows[0].name : "top pick", "amber"],
  ];
  $("stats").innerHTML = stats.map(function (s) {
    return '<div class="stat"><div class="v ' + s[2] + '">' + s[0] +
      '</div><div class="k">' + s[1] + "</div></div>";
  }).join("");

  // Filter options from the data itself.
  function fillSelect(id, values, label) {
    var sel = $(id);
    sel.innerHTML = '<option value="">' + label + "</option>" + values.map(function (v) {
      return '<option value="' + esc(v) + '">' + esc(v) + "</option>";
    }).join("");
  }
  fillSelect("category",
    Array.from(new Set(rows.map(function (r) { return r.category; }))).sort(),
    "All categories");
  var chainCounts = {};
  rows.forEach(function (r) {
    r.chains.forEach(function (c) { chainCounts[c] = (chainCounts[c] || 0) + 1; });
  });
  fillSelect("chain",
    Object.keys(chainCounts).sort(function (a, b) { return chainCounts[b] - chainCounts[a]; }),
    "All chains");

  var COLUMNS = [
    ["rank", "#", "l"], ["name", "Protocol", "l"], ["category", "Category", "l"],
    ["chains", "Chains", "l"], ["tvl_usd", "TVL"], ["change_7d", "7d"],
    ["implied_value_usd", "Implied value"], ["multiple", "×TVL"],
    ["odds", "Odds"], ["signal", "Signal"], ["tier", "Tier"],
  ];
  $("headRow").innerHTML = COLUMNS.map(function (c) {
    return '<th class="' + (c[2] || "") + '" data-key="' + c[0] + '">' + c[1] +
      (state.sortKey === c[0] ? (state.sortDir > 0 ? " ↑" : " ↓") : "") + "</th>";
  }).join("");

  function visibleRows() {
    var q = $("search").value.trim().toLowerCase();
    var cat = $("category").value, chain = $("chain").value, tier = $("tier").value;
    var watchOnly = $("watchOnly").checked;
    var out = rows.filter(function (r) {
      if (q && (r.name + " " + r.slug).toLowerCase().indexOf(q) < 0) return false;
      if (cat && r.category !== cat) return false;
      if (chain && r.chains.indexOf(chain) < 0) return false;
      if (tier && r.tier !== tier) return false;
      if (watchOnly && !r.watchlist) return false;
      return true;
    });
    var key = state.sortKey, dir = state.sortDir;
    out.sort(function (a, b) {
      var av = a[key], bv = b[key];
      if (key === "chains") { av = a.chains.length; bv = b.chains.length; }
      if (av === null || av === undefined) av = -Infinity;
      if (bv === null || bv === undefined) bv = -Infinity;
      if (typeof av === "string") return dir * av.localeCompare(bv);
      return dir * (av - bv);
    });
    return out;
  }

  function render() {
    var list = visibleRows();
    $("count").textContent = "Showing " + list.length + " of " + rows.length +
      " ranked protocols · sorted by " + state.sortKey.replace(/_/g, " ") +
      (state.sortDir > 0 ? " ascending" : " descending");
    $("rows").innerHTML = list.map(function (r) {
      var change = r.change_7d === null ? "—"
        : '<span class="' + (r.change_7d >= 0 ? "pos" : "neg") + '">' + pct(r.change_7d) + "</span>";
      return '<tr data-slug="' + esc(r.slug) + '">' +
        '<td class="l rank">' + r.rank + "</td>" +
        '<td class="l"><span class="name">' + esc(r.name) + "</span>" +
          (r.watchlist ? ' <span class="watch">WATCHLIST</span>' : "") +
          '<div class="slug">' + esc(r.slug) + "</div></td>" +
        '<td class="l cat">' + esc(r.category) + "</td>" +
        '<td class="l chains" title="' + esc(r.chains.join(", ")) + '">' +
          esc(r.chains.slice(0, 3).join(", ")) + (r.chains.length > 3 ? " +" + (r.chains.length - 3) : "") + "</td>" +
        "<td>" + money(r.tvl_usd) + "</td><td>" + change + "</td>" +
        '<td class="implied">' + money(r.implied_value_usd) + "</td>" +
        "<td>" + r.multiple.toFixed(2) + "×</td>" +
        "<td>" + Math.round(r.odds * 100) + "%</td>" +
        '<td><span class="signal"><span class="bar"><i style="width:' + r.signal +
          '%"></i></span>' + r.signal + "</span></td>" +
        '<td><span class="tier tier-' + r.tier + '">' + r.tier + "</span></td></tr>";
    }).join("");
    Array.prototype.forEach.call($("rows").querySelectorAll("tr"), function (tr) {
      tr.addEventListener("click", function () { openDetail(tr.dataset.slug); });
    });
  }

  // Right rail: calibration benchmarks and the already-launched set-aside.
  var maxMultiple = Math.max.apply(null, R.benchmarks.map(function (b) { return b.multiple; }));
  $("benchmarks").innerHTML = '<div class="bench">' + R.benchmarks.map(function (b) {
    return "<span>" + esc(b.category) + '</span><span class="m">' + b.multiple.toFixed(2) +
      '×</span><span class="n">' + b.peers + ' peers</span>' +
      '<span class="bar"><i style="width:' + Math.round(100 * b.multiple / maxMultiple) +
      '%"></i></span>';
  }).join("") + "</div>" +
    '<p class="note">Global median ' + R.global_multiple.toFixed(2) +
    "× TVL. Thin categories are shrunk toward it.</p>";
  $("launched").innerHTML = '<div class="bench">' + R.launched.map(function (p) {
    return "<span>" + esc(p.name) + ' <span class="n">' + esc(p.category) + '</span></span>' +
      '<span class="m">' + money(p.mcap_usd) + '</span><span class="n">mcap</span>';
  }).join("") + "</div>";

  // Detail drawer: value breakdown + farm plan.
  function factorBar(label, value, max, display) {
    return '<div class="factor"><span>' + label + '</span><span class="bar"><i style="width:' +
      Math.min(100, Math.round(100 * value / max)) + '%"></i></span>' +
      '<span class="fv">' + display + "</span></div>";
  }
  function openDetail(slug) {
    var r = rows.find(function (x) { return x.slug === slug; });
    if (!r) return;
    $("drawer").innerHTML =
      '<button class="close" id="closeDrawer" type="button">Close ✕</button>' +
      "<h2>#" + r.rank + " " + esc(r.name) + "</h2>" +
      '<div class="sub">' + esc(r.category) + " · " + esc(r.chains.join(", ")) +
        (r.watchlist ? ' · <span class="watch">WATCHLIST</span>' : " · early find below the floor") +
        "</div>" +
      '<div class="big-label">Implied launch value</div>' +
      '<div class="big-value">' + money(r.implied_value_usd) + "</div>" +
      '<div class="factors">' +
        factorBar("TVL", Math.log10(r.tvl_usd), 10, money(r.tvl_usd)) +
        factorBar("Peer multiple", r.multiple, 1.2, r.multiple.toFixed(2) + "×") +
        factorBar("Momentum (7d)", r.momentum, 1.6, pct(r.change_7d)) +
        factorBar("Seasoning", r.seasoning, 1.2, r.listed_at ? r.listed_at.slice(0, 7) : "unlisted") +
        factorBar("Reach", r.reach, 1.2, r.chains.length + " chains") +
        factorBar("Token odds", r.odds, 1, Math.round(r.odds * 100) + "%") +
        factorBar("Signal", r.signal, 100, r.signal + " / 100") +
      "</div>" +
      '<div class="meta-grid">' +
        '<div><div class="k">Tier</div><div class="v">' + r.tier + "</div></div>" +
        '<div><div class="k">Watchlist floor</div><div class="v">' + money(R.floor_usd) + " TVL</div></div>" +
        '<div><div class="k">Slug</div><div class="v">' + esc(r.slug) + "</div></div>" +
        '<div><div class="k">Token recorded</div><div class="v">None in snapshot</div></div>' +
      "</div>" +
      "<h3>Farm plan — concrete steps, costed</h3><ol>" +
        r.farm_steps.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") +
      "</ol>" +
      '<p class="note" style="margin-top:14px">Plan assumes one consistent wallet and ' +
      "8-12 weeks of real usage. Nothing here promises an airdrop; it is positioning " +
      "if a launch ever comes.</p>" +
      '<button id="copyPlan" type="button">Copy farm plan</button>';
    $("backdrop").hidden = false;
    $("drawer").hidden = false;
    $("closeDrawer").addEventListener("click", closeDetail);
    $("copyPlan").addEventListener("click", function () {
      var text = r.name + " farm plan\n" + r.farm_steps.map(function (s, i) {
        return (i + 1) + ". " + s;
      }).join("\n");
      if (navigator.clipboard) navigator.clipboard.writeText(text);
      $("copyPlan").textContent = "Copied ✓";
    });
  }
  function closeDetail() { $("backdrop").hidden = true; $("drawer").hidden = true; }
  $("backdrop").addEventListener("click", closeDetail);
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") closeDetail();
  });

  ["search", "category", "chain", "tier", "watchOnly"].forEach(function (id) {
    $(id).addEventListener("input", render);
    $(id).addEventListener("change", render);
  });
  Array.prototype.forEach.call($("headRow").querySelectorAll("th"), function (th) {
    th.addEventListener("click", function () {
      var key = th.dataset.key;
      if (state.sortKey === key) state.sortDir *= -1;
      else { state.sortKey = key; state.sortDir = key === "rank" || key === "name" ? 1 : -1; }
      render();
    });
  });
  $("csv").addEventListener("click", function () {
    var lines = ["rank,slug,name,category,tvl_usd,change_7d,implied_value_usd,multiple,odds,signal,tier,watchlist"];
    visibleRows().forEach(function (r) {
      lines.push([r.rank, r.slug, '"' + r.name.replace(/"/g, '""') + '"', '"' + r.category + '"',
        r.tvl_usd, r.change_7d === null ? "" : r.change_7d, r.implied_value_usd,
        r.multiple, r.odds, r.signal, r.tier, r.watchlist].join(","));
    });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    a.download = "launch-radar.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  });

  // Deep links for screenshots and sharing: #detail=<slug>, #category=<name>.
  function applyHash() {
    var hash = location.hash.replace(/^#/, "");
    hash.split("&").forEach(function (part) {
      var kv = part.split("=");
      if (kv[0] === "detail" && kv[1]) openDetail(decodeURIComponent(kv[1]));
      if (kv[0] === "category" && kv[1]) $("category").value = decodeURIComponent(kv[1]);
      if (kv[0] === "watchlist") $("watchOnly").checked = true;
      if (kv[0] === "search" && kv[1]) $("search").value = decodeURIComponent(kv[1]);
    });
    render();
  }
  window.addEventListener("hashchange", applyHash);
  render();
  applyHash();
})();
