import { renderChart } from "/chart.js";

// Pantalla "En vivo": consulta /api/live cada 3 s y la gráfica de forma incremental.

const LIVE_MS = 3000, IDLE_MS = 15000, SERIES_MS = 15000;
const NO_NET_S = 10;      // sin respuesta del servidor por más de esto = los números ya no son "en vivo"
const REQUEST_TIMEOUT_MS = 6000;
// Si nadie toca la pantalla, se pregunta menos seguido (cuota gratis de 100 000 peticiones al día).
const SLOW_AFTER_MS = 5 * 60000, SLOWER_AFTER_MS = 30 * 60000;
let lastOkAt = performance.now();
let lastTouch = performance.now();
let offline = false;
const FRESH_S = 30;       // lectura más vieja que esto = ya no es "en vivo"
const STALE_S = 120;      // a partir de aquí se muestra el aviso grande
const MAC_ALIVE_S = 30;   // la Mac manda algo cada 5 s
const TZ = "America/Mazatlan";
const hm = new Intl.DateTimeFormat("es-MX", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
const hms = new Intl.DateTimeFormat("es-MX", { timeZone: TZ, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const $ = (id) => document.getElementById(id);

let points = [];          // [{t, p1, p2}] de la cocción activa
let cookId = null;
let liveTimer = null, seriesTimer = null;
let last = null;          // última respuesta de /api/live

const fmt1 = (v) => v.toFixed(1);
const ago = (s) => s < 90 ? `${Math.max(1, Math.round(s))} s` : `${Math.round(s / 60)} min`;
function duration(ms) {
  const m = Math.max(0, Math.floor(ms / 60000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

async function api(path) {
  const res = await fetch(path, { cache: "no-store", credentials: "same-origin", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (res.status === 401) { location.replace("/entrar"); throw new Error("sesión"); }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// ---------- estado general ----------

function setPill(kind, text) {
  const pill = $("pill");
  pill.hidden = false;
  pill.className = `pill ${kind}`;
  $("pill-text").textContent = text;
}

function setBanner(kind, title, body) {
  const b = $("banner");
  if (!kind) { b.hidden = true; return; }
  b.hidden = false;
  b.className = `banner ${kind}`;
  $("banner-title").textContent = title;
  $("banner-body").textContent = body;
}

function render(data) {
  last = data;
  const { now, live, cook } = data;
  const macAge = live ? live.mac_age_s : Infinity;
  const macAlive = macAge < MAC_ALIVE_S;
  const bleUp = !!live && live.ble === "up";

  if (!cook) {
    $("name").textContent = "Sin cocción activa";
    $("since").textContent = "Se abre sola al conectar una sonda al termómetro.";
    $("edit").hidden = true;
    $("probes").classList.remove("stale");
    setBanner(null);
    if (macAlive && bleUp) setPill("live", "Termómetro conectado, sin sondas");
    else if (macAlive) setPill("warn", "La Mac está lista, pero no ve el termómetro");
    else setPill("idle", live ? `Puente apagado · último contacto hace ${ago(macAge)}` : "El puente aún no se ha conectado");
    renderProbe(1, live && macAlive && bleUp ? live : null, null, false, false);
    renderProbe(2, live && macAlive && bleUp ? live : null, null, false, false);
    renderBattery(live && macAlive && bleUp ? live.bat : null);
    return;
  }

  $("edit").hidden = false;
  $("name").textContent = cook.name;
  const tempAge = (now - cook.last_temp_at) / 1000;
  const fresh = tempAge < FRESH_S && bleUp && macAlive;
  $("since").textContent = `Desde ${hm.format(cook.started_at)} · ${duration(now - cook.started_at)}` + (fresh ? "" : ` · valores de las ${hm.format(cook.last_temp_at)}`);
  $("probes").classList.toggle("stale", !fresh);

  if (fresh) {
    setBanner(null);
    setPill("live", `En vivo · última lectura ${hms.format(live.ts)}`);
  } else if (tempAge >= STALE_S) {
    $("pill").hidden = true;
    const lastAt = `Última lectura ${hms.format(cook.last_temp_at)}.`;
    if (macAlive) {
      setBanner("warn", `El termómetro está fuera de alcance desde hace ${ago(tempAge)}`,
        `${lastAt} La Mac sigue conectada: acércala al asador, revisa que el termómetro esté prendido y que la app oficial esté cerrada.`);
    } else {
      setBanner("bad", `Sin datos desde hace ${ago(tempAge)}`,
        `${lastAt} Revisa que la Mac esté prendida, conectada a la corriente y con internet. Te avisamos por Telegram.`);
    }
  } else {
    setBanner(null);
    setPill("warn", macAlive ? `Fuera de alcance · última lectura hace ${ago(tempAge)}` : `Sin lecturas desde hace ${ago(tempAge)}`);
  }

  renderProbe(1, fresh ? live : null, cook.target1, cook.pre1_sent, cook.hit1_sent);
  renderProbe(2, fresh ? live : null, cook.target2, cook.pre2_sent, cook.hit2_sent);
  renderBattery(fresh ? live.bat : null);
  renderChart($("chart"), points, cook);
}

// ---------- sondas ----------

function lastGood(n) {
  for (let i = points.length - 1; i >= 0; i--) if (points[i][`p${n}`] != null) return points[i][`p${n}`];
  return null;
}

function trend(n) {
  // Cambio en los últimos 10 min (necesita al menos 5 min de datos).
  const end = [...points].reverse().find((p) => p[`p${n}`] != null);
  if (!end) return "";
  const start = points.find((p) => p[`p${n}`] != null && p.t >= end.t - 10 * 60000);
  if (!start || end.t - start.t < 5 * 60000) return "";
  const delta = (end[`p${n}`] - start[`p${n}`]) * (10 * 60000) / (end.t - start.t);
  if (Math.abs(delta) < 0.3) return "= estable";
  return `${delta > 0 ? "▲" : "▼"} ${fmt1(Math.abs(delta))} °C / 10 min`;
}

function renderProbe(n, live, target, preSent, hitSent) {
  const card = $(`c${n}`);
  const q = (k) => card.querySelector(`[data-k="${k}"]`);
  const state = live ? live[`s${n}`] : null;
  const value = live ? (state === "ok" ? live[`p${n}`] : null) : lastGood(n);
  const temp = q("temp");

  temp.textContent = "";
  if (value != null) {
    temp.className = "temp";
    temp.append(fmt1(value));
    const u = document.createElement("span");
    u.className = "u"; u.textContent = "°C";
    temp.append(u);
  } else {
    temp.className = "temp none";
    temp.textContent = state === "ausente" ? "Sin sonda" : state === "error" ? "Error de sonda" : "—";
  }

  const barwrap = q("barwrap"), goal = q("goal"), tag = q("tag");
  if (target != null) {
    barwrap.hidden = value == null;
    if (value != null) q("bar").style.width = `${Math.max(0, Math.min(100, (value / target) * 100))}%`;
    goal.textContent = `Objetivo ${target} °C`;
    if (value != null) {
      goal.append(document.createElement("br"), value >= target ? "Llegó al objetivo" : `Faltan ${fmt1(target - value)} °C`);
    }
  } else {
    barwrap.hidden = true;
    goal.textContent = "Sin objetivo";
  }
  q("trend").textContent = trend(n);
  tag.hidden = !(hitSent || preSent);
  tag.className = hitSent ? "tag ok" : "tag warn";
  tag.textContent = hitSent ? "Aviso de llegada enviado" : "Preaviso enviado";
}

function renderBattery(bat) {
  const box = $("batt");
  box.classList.toggle("low", bat != null && bat < 15);
  $("batt-fill").setAttribute("width", String(bat == null ? 0 : Math.max(1, (13 * bat) / 100)));
  $("batt-text").textContent = bat == null ? "Termómetro —" : `Termómetro ${bat} %`;
}

async function loadSeries(full) {
  const since = !full && points.length ? points[points.length - 1].t : 0;
  const data = await api(since ? `/api/series?since=${since}` : "/api/series");
  if (data.cook !== cookId) { cookId = data.cook ?? null; if (since) return loadSeries(true); }
  points = since ? points.concat(data.points) : data.points;
  if (points.length > 3000) return loadSeries(true); // vuelve a pedir la versión reducida
  if (last) render(last);
}

// ---------- ciclo ----------

function livePeriod() {
  if (!(last && last.cook)) return IDLE_MS;
  const idle = performance.now() - lastTouch;
  return idle > SLOWER_AFTER_MS ? 30000 : idle > SLOW_AFTER_MS ? 10000 : LIVE_MS;
}

// Vigilante con reloj del teléfono: si el servidor deja de responder (wifi a medias, fetch colgado),
// los números se atenúan y se avisa, aunque la última respuesta dijera "en vivo".
function watchdog() {
  const silentS = (performance.now() - lastOkAt) / 1000;
  const nowOffline = silentS > NO_NET_S + livePeriod() / 1000;
  if (nowOffline && !offline) {
    $("probes").classList.add("stale");
    $("pill").hidden = true;
    setBanner("bad", "Sin conexión con el servidor", "Revisa el internet de este teléfono. Los números son de la última vez que hubo conexión.");
  }
  if (!nowOffline && offline && last) render(last);
  offline = nowOffline;
}
setInterval(watchdog, 1000);
["pointerdown", "keydown", "scroll"].forEach((ev) => addEventListener(ev, () => {
  const wasSlow = livePeriod() > LIVE_MS;
  lastTouch = performance.now();
  if (wasSlow && !document.hidden) refreshLive();
}, { passive: true }));

async function refreshLive() {
  clearTimeout(liveTimer);
  try {
    const data = await api("/api/live");
    lastOkAt = performance.now();
    offline = false;
    const newCook = data.cook ? data.cook.id : null;
    if (newCook !== cookId) { cookId = newCook; points = []; if (newCook) await loadSeries(true).catch(() => {}); }
    render(data);
  } catch (e) {
    if (e.message !== "sesión" && !offline) setPill("warn", "Sin conexión con el servidor · reintentando");
  }
  if (!document.hidden) liveTimer = setTimeout(refreshLive, livePeriod());
}

function refreshSeriesLoop() {
  clearTimeout(seriesTimer);
  const go = cookId ? loadSeries(false).catch(() => {}) : Promise.resolve();
  go.finally(() => { if (!document.hidden) seriesTimer = setTimeout(refreshSeriesLoop, SERIES_MS); });
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) { clearTimeout(liveTimer); clearTimeout(seriesTimer); return; }
  lastTouch = performance.now();
  refreshLive().then(refreshSeriesLoop);
});

refreshLive().then(() => { seriesTimer = setTimeout(refreshSeriesLoop, SERIES_MS); });
