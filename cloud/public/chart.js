// Gráfica SVG de la cocción: puntos {t, p1, p2} → líneas por sonda, objetivos punteados.
const hm = new Intl.DateTimeFormat("es-MX", { timeZone: "America/Mazatlan", hour: "2-digit", minute: "2-digit", hour12: false });
const fmt1 = (v) => v.toFixed(1);


const W = 316, H = 170, X0 = 30, X1 = 312, Y0 = 14, Y1 = 148;

export function renderChart(box, points, cook) {
  const vals = points.flatMap((p) => [p.p1, p.p2]).filter((v) => v != null);
  if (vals.length < 2) { box.innerHTML = '<div class="empty">Aún no hay lecturas.</div>'; return; }
  const targets = [cook.target1, cook.target2].filter((v) => v != null);
  let lo = Math.floor(Math.min(...vals) / 10) * 10;
  // 3 franjas iguales con marcas redondas (múltiplos de 5).
  const step = Math.max(5, Math.ceil((Math.max(...vals, ...targets) + 2 - lo) / 3 / 5) * 5);
  const hi = lo + 3 * step;
  const t0 = points[0].t, t1 = Math.max(points[points.length - 1].t, t0 + 60000);
  const x = (t) => X0 + ((t - t0) / (t1 - t0)) * (X1 - X0);
  const y = (v) => Y1 - ((v - lo) / (hi - lo)) * (Y1 - Y0);

  const grid = [], labels = [];
  for (let i = 0; i <= 3; i++) {
    const v = lo + ((hi - lo) * i) / 3;
    grid.push(`<line x1="${X0}" y1="${y(v).toFixed(1)}" x2="${W}" y2="${y(v).toFixed(1)}"/>`);
    labels.push(`<text x="0" y="${(y(v) + 4).toFixed(1)}">${Math.round(v)}</text>`);
  }
  labels.push(`<text x="${X0}" y="${H - 2}">${hm.format(t0)}</text>`);
  labels.push(`<text x="${(X0 + X1) / 2 - 14}" y="${H - 2}">${hm.format((t0 + t1) / 2)}</text>`);
  labels.push(`<text x="${X1 - 30}" y="${H - 2}">${hm.format(t1)}</text>`);

  const lines = [1, 2].map((n) => {
    // Corta la línea en huecos de más de 1 min (Mac apagada o sonda quitada).
    const segs = [];
    let cur = [], prevT = null;
    for (const p of points) {
      const v = p[`p${n}`];
      if (v == null || (prevT !== null && p.t - prevT > 60000)) { if (cur.length > 1) segs.push(cur); cur = []; }
      if (v != null) cur.push(`${x(p.t).toFixed(1)},${y(v).toFixed(1)}`);
      prevT = p.t;
    }
    if (cur.length > 1) segs.push(cur);
    const color = n === 1 ? "#E8833A" : "#7AA7E8";
    const target = n === 1 ? cook.target1 : cook.target2;
    const goal = target != null && target >= lo && target <= hi
      ? `<line x1="${X0}" y1="${y(target).toFixed(1)}" x2="${W}" y2="${y(target).toFixed(1)}" stroke="${color}" stroke-width="1" stroke-dasharray="4 4" opacity="0.7"/>` : "";
    return goal + segs.map((s) => `<polyline fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${s.join(" ")}"/>`).join("");
  }).join("");

  const lastOf = (n) => { for (let i = points.length - 1; i >= 0; i--) if (points[i][`p${n}`] != null) return points[i][`p${n}`]; return null; };
  const l1 = lastOf(1), l2 = lastOf(2);
  const aria = `Gráfica desde las ${hm.format(t0)}: sonda 1 ${l1 != null ? `en ${fmt1(l1)} °C` : "sin datos"}, sonda 2 ${l2 != null ? `en ${fmt1(l2)} °C` : "sin datos"}.`;
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${aria}">
    <g stroke="#26262A" stroke-width="1">${grid.join("")}</g>
    <g font-family="Inter, sans-serif" font-size="11" fill="#8E8A82">${labels.join("")}</g>${lines}</svg>`;
}
