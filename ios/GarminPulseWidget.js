// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: cyan; icon-glyph: heartbeat;

// ======================================================
// Garmin Pulse — Widget nativo para iPhone (Scriptable)
// Soporta tamaños: Pequeño, Mediano, Grande y Pantalla de Bloqueo
// Parámetro opcional del widget: "sueno" para abrir directo la pestaña Sueño
// ======================================================

const WORKER_URL = "https://garmin-proxy.k25daniel.workers.dev/api/garmin/widget";
const WIDGET_TOKEN = "PEGA_AQUI_TU_WIDGET_TOKEN";
const APP_URL = "https://k25daniel.github.io/garmin-dashboard/";

const COLORS = {
  bgTop: new Color("#131c2e"),
  bgBottom: new Color("#090d16"),
  card: new Color("#182338", 0.85),
  text: new Color("#f8fafc"),
  muted: new Color("#94a3b8"),
  dim: new Color("#64748b"),
  green: new Color("#34d399"),
  cyan: new Color("#38bdf8"),
  indigo: new Color("#a5b4fc"),
  amber: new Color("#fbbf24"),
  rose: new Color("#fb7185"),
};

const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), "garmin_pulse_widget_cache.json");

function getLocalIsoDate(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatHm(seconds) {
  if (!seconds || seconds <= 0) return "—";
  const mins = Math.round(seconds / 60);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

function formatNum(n) {
  return Math.round(n || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function hrvStatusInfo(status) {
  const s = String(status || "").toUpperCase();
  if (s === "BALANCED") return { label: "Equilibrado", color: COLORS.green };
  if (s === "UNBALANCED") return { label: "Desequil.", color: COLORS.amber };
  if (s === "LOW" || s === "POOR") return { label: "Bajo", color: COLORS.rose };
  if (s === "HIGH") return { label: "Alto", color: COLORS.cyan };
  return { label: "—", color: COLORS.muted };
}

async function fetchMetrics() {
  try {
    const req = new Request(`${WORKER_URL}?date=${getLocalIsoDate()}`);
    req.headers = {
      Authorization: `Bearer ${WIDGET_TOKEN}`,
      Accept: "application/json",
    };
    req.timeoutInterval = 15;
    const data = await req.loadJSON();
    if (data && !data.error) {
      fm.writeString(cachePath, JSON.stringify(data));
      return { data, fromCache: false };
    }
    throw new Error(data?.error || "Error al consultar Garmin");
  } catch (err) {
    if (fm.fileExists(cachePath)) {
      const cached = JSON.parse(fm.readString(cachePath));
      return { data: cached, fromCache: true };
    }
    return { error: err.message || "Sin conexión" };
  }
}

function applyDarkGradient(widget) {
  const g = new LinearGradient();
  g.colors = [COLORS.bgTop, COLORS.bgBottom];
  g.locations = [0, 1];
  widget.backgroundGradient = g;
}

function addMetricTile(parent, { dotColor, label, value, sub, subColor }) {
  const box = parent.addStack();
  box.layoutVertically();
  box.backgroundColor = COLORS.card;
  box.cornerRadius = 12;
  box.setPadding(9, 10, 9, 10);

  const head = box.addStack();
  head.centerAlignContent();
  head.spacing = 5;

  const dot = head.addText("●");
  dot.font = Font.systemFont(8);
  dot.textColor = dotColor;

  const lbl = head.addText(label.toUpperCase());
  lbl.font = Font.semiboldSystemFont(9);
  lbl.textColor = COLORS.muted;
  lbl.lineLimit = 1;

  box.addSpacer(4);

  const val = box.addText(value);
  val.font = Font.boldRoundedSystemFont(18);
  val.textColor = COLORS.text;
  val.minimumScaleFactor = 0.75;
  val.lineLimit = 1;

  box.addSpacer(2);

  const subTxt = box.addText(sub);
  subTxt.font = Font.mediumSystemFont(10);
  subTxt.textColor = subColor || COLORS.muted;
  subTxt.lineLimit = 1;

  return box;
}

function buildLockScreenWidget(data) {
  const w = new ListWidget();
  const sleepStr = formatHm(data.sleep?.totalSeconds);
  const scoreStr = data.sleep?.score != null ? `S${Math.round(data.sleep.score)}` : "";
  const hrvStr = data.hrv?.lastNightAvg != null ? `${Math.round(data.hrv.lastNightAvg)}ms` : "—";
  const stepsStr = formatNum(data.stepsToday?.totalSteps || 0);

  const t1 = w.addText("GARMIN PULSE");
  t1.font = Font.boldSystemFont(10);
  t1.textOpacity = 0.75;

  const t2 = w.addText(`🌙 ${sleepStr} ${scoreStr}`);
  t2.font = Font.semiboldSystemFont(13);

  const t3 = w.addText(`💚 ${hrvStr}  •  👟 ${stepsStr}`);
  t3.font = Font.mediumSystemFont(12);
  t3.textOpacity = 0.9;

  return w;
}

function buildSmallWidget(data, fromCache) {
  const w = new ListWidget();
  applyDarkGradient(w);
  w.setPadding(12, 12, 12, 12);

  const header = w.addStack();
  header.centerAlignContent();
  const title = header.addText("Garmin Pulse");
  title.font = Font.boldSystemFont(12);
  title.textColor = COLORS.cyan;
  header.addSpacer();
  if (fromCache) {
    const off = header.addText("•");
    off.font = Font.boldSystemFont(12);
    off.textColor = COLORS.amber;
  }

  w.addSpacer(8);

  const hrv = data.hrv?.lastNightAvg != null ? `${Math.round(data.hrv.lastNightAvg)} ms` : "—";
  const hrvInfo = hrvStatusInfo(data.hrv?.status);
  const sleep = formatHm(data.sleep?.totalSeconds);
  const score = data.sleep?.score != null ? `Score ${Math.round(data.sleep.score)}` : "Sin score";
  const steps = formatNum(data.stepsToday?.totalSteps || 0);

  const row1 = w.addStack();
  row1.layoutVertically();
  const sLbl = row1.addText("ÚLTIMO SUEÑO");
  sLbl.font = Font.semiboldSystemFont(9);
  sLbl.textColor = COLORS.indigo;
  const sVal = row1.addText(sleep);
  sVal.font = Font.boldRoundedSystemFont(22);
  sVal.textColor = COLORS.text;
  const sSub = row1.addText(score);
  sSub.font = Font.mediumSystemFont(10);
  sSub.textColor = COLORS.muted;

  w.addSpacer();

  const bottom = w.addStack();
  bottom.centerAlignContent();
  const hrvTxt = bottom.addText(`HRV ${hrv}`);
  hrvTxt.font = Font.semiboldSystemFont(11);
  hrvTxt.textColor = hrvInfo.color;
  bottom.addSpacer();
  const stTxt = bottom.addText(`👟 ${steps}`);
  stTxt.font = Font.mediumSystemFont(10);
  stTxt.textColor = COLORS.muted;

  return w;
}

function buildMediumWidget(data, fromCache) {
  const w = new ListWidget();
  applyDarkGradient(w);
  w.setPadding(12, 14, 12, 14);

  const header = w.addStack();
  header.centerAlignContent();
  const title = header.addText("Garmin Pulse");
  title.font = Font.boldSystemFont(13);
  title.textColor = COLORS.text;
  header.addSpacer();

  const syncTime = data.syncedAt
    ? new Date(data.syncedAt).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })
    : "";
  const meta = header.addText(fromCache ? `Caché ${syncTime}` : `Act. ${syncTime}`);
  meta.font = Font.mediumSystemFont(10);
  meta.textColor = COLORS.dim;

  w.addSpacer(8);

  const hrvVal = data.hrv?.lastNightAvg != null ? `${Math.round(data.hrv.lastNightAvg)} ms` : "—";
  const hrvInfo = hrvStatusInfo(data.hrv?.status);
  const sleepVal = formatHm(data.sleep?.totalSeconds);
  const sleepSub =
    data.sleep?.score != null ? `Score ${Math.round(data.sleep.score)}` : "Sin score";
  const steps = data.stepsToday?.totalSteps || 0;
  const goal = data.stepsToday?.stepGoal || 10000;
  const pct = Math.min(100, Math.round((steps / goal) * 100));
  const workouts = data.workouts7d?.count ?? 0;
  const distKm = data.workouts7d?.totalDistanceKm ?? 0;

  const grid = w.addStack();
  grid.spacing = 8;

  const leftCol = grid.addStack();
  leftCol.layoutVertically();
  leftCol.spacing = 8;
  addMetricTile(leftCol, {
    dotColor: COLORS.green,
    label: "HRV nocturno",
    value: hrvVal,
    sub: hrvInfo.label,
    subColor: hrvInfo.color,
  });

  const rightCol = grid.addStack();
  rightCol.layoutVertically();
  rightCol.spacing = 8;
  addMetricTile(rightCol, {
    dotColor: COLORS.indigo,
    label: "Último sueño",
    value: sleepVal,
    sub: sleepSub,
    subColor: COLORS.indigo,
  });

  w.addSpacer(8);

  const footer = w.addStack();
  footer.centerAlignContent();
  const stepsLine = footer.addText(`👟 ${formatNum(steps)} pasos (${pct}%)`);
  stepsLine.font = Font.semiboldSystemFont(11);
  stepsLine.textColor = COLORS.cyan;
  footer.addSpacer();
  const workLine = footer.addText(`🔥 ${workouts} ent. · ${distKm} km`);
  workLine.font = Font.semiboldSystemFont(11);
  workLine.textColor = COLORS.amber;

  return w;
}

function buildLargeWidget(data, fromCache) {
  const w = new ListWidget();
  applyDarkGradient(w);
  w.setPadding(16, 16, 16, 16);

  const header = w.addStack();
  header.centerAlignContent();
  const title = header.addText("Garmin Pulse");
  title.font = Font.boldSystemFont(15);
  title.textColor = COLORS.text;
  header.addSpacer();
  const syncTime = data.syncedAt
    ? new Date(data.syncedAt).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })
    : "";
  const meta = header.addText(fromCache ? `Caché ${syncTime}` : `Actualizado ${syncTime}`);
  meta.font = Font.mediumSystemFont(11);
  meta.textColor = COLORS.dim;

  w.addSpacer(12);

  const hrvVal = data.hrv?.lastNightAvg != null ? `${Math.round(data.hrv.lastNightAvg)} ms` : "—";
  const hrvInfo = hrvStatusInfo(data.hrv?.status);
  const sleepVal = formatHm(data.sleep?.totalSeconds);
  const sleepSub =
    data.sleep?.score != null ? `Score ${Math.round(data.sleep.score)}` : "Sin score";
  const steps = data.stepsToday?.totalSteps || 0;
  const goal = data.stepsToday?.stepGoal || 10000;
  const pct = Math.min(100, Math.round((steps / goal) * 100));
  const workouts = data.workouts7d?.count ?? 0;
  const distKm = data.workouts7d?.totalDistanceKm ?? 0;

  const row1 = w.addStack();
  row1.spacing = 10;
  addMetricTile(row1, {
    dotColor: COLORS.green,
    label: "HRV nocturno",
    value: hrvVal,
    sub: `${hrvInfo.label} · 7d ${data.hrv?.weeklyAvg ? Math.round(data.hrv.weeklyAvg) : "—"} ms`,
    subColor: hrvInfo.color,
  });
  addMetricTile(row1, {
    dotColor: COLORS.cyan,
    label: "Pasos hoy",
    value: formatNum(steps),
    sub: `${pct}% de ${formatNum(goal)}`,
    subColor: COLORS.cyan,
  });

  w.addSpacer(10);

  const row2 = w.addStack();
  row2.spacing = 10;
  addMetricTile(row2, {
    dotColor: COLORS.indigo,
    label: "Último sueño",
    value: sleepVal,
    sub: `${sleepSub} · 7d ${formatHm(data.sleepAvg7dSec)}`,
    subColor: COLORS.indigo,
  });
  addMetricTile(row2, {
    dotColor: COLORS.amber,
    label: "Entrenos 7d",
    value: `${workouts} ses.`,
    sub: `${distKm} km · ${formatHm(data.workouts7d?.totalDurationSeconds)}`,
    subColor: COLORS.amber,
  });

  w.addSpacer(12);

  // Fases del último sueño
  const phasesBox = w.addStack();
  phasesBox.layoutVertically();
  phasesBox.backgroundColor = COLORS.card;
  phasesBox.cornerRadius = 12;
  phasesBox.setPadding(10, 12, 10, 12);

  const pTitle = phasesBox.addText("FASES DEL ÚLTIMO SUEÑO");
  pTitle.font = Font.semiboldSystemFont(9);
  pTitle.textColor = COLORS.muted;
  phasesBox.addSpacer(5);

  const pLine = phasesBox.addText(
    `Profundo ${formatHm(data.sleep?.deepSeconds)}  •  REM ${formatHm(data.sleep?.remSeconds)}  •  Ligero ${formatHm(data.sleep?.lightSeconds)}`
  );
  pLine.font = Font.mediumSystemFont(11);
  pLine.textColor = COLORS.text;
  pLine.minimumScaleFactor = 0.8;

  return w;
}

function buildErrorWidget(message) {
  const w = new ListWidget();
  applyDarkGradient(w);
  w.setPadding(14, 14, 14, 14);
  const t = w.addText("Garmin Pulse");
  t.font = Font.boldSystemFont(13);
  t.textColor = COLORS.rose;
  w.addSpacer(6);
  const msg = w.addText(message);
  msg.font = Font.mediumSystemFont(11);
  msg.textColor = COLORS.muted;
  return w;
}

const result = await fetchMetrics();
let widget;

if (result.error) {
  widget = buildErrorWidget(result.error);
} else {
  const family = config.widgetFamily || "medium";
  if (family === "accessoryRectangular") {
    widget = buildLockScreenWidget(result.data);
  } else if (family === "small") {
    widget = buildSmallWidget(result.data, result.fromCache);
  } else if (family === "large") {
    widget = buildLargeWidget(result.data, result.fromCache);
  } else {
    widget = buildMediumWidget(result.data, result.fromCache);
  }
}

const param = String(args.widgetParameter || "").trim().toLowerCase();
widget.url = param === "sueno" || param === "sleep" ? `${APP_URL}#sueno` : APP_URL;
widget.refreshAfterDate = new Date(Date.now() + 20 * 60 * 1000);

if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentMedium();
}
Script.complete();
