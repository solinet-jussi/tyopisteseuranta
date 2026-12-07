"use strict";

const ui = Object.fromEntries([...document.querySelectorAll("[id]")].map(node => [node.id, node]));
const clockFormat = new Intl.DateTimeFormat("fi-FI", { hour: "2-digit", minute: "2-digit" });
const dateFormat = new Intl.DateTimeFormat("fi-FI", { day: "numeric", month: "numeric" });
const headingFormat = new Intl.DateTimeFormat("fi-FI", { weekday: "long", day: "numeric", month: "long" });
const decimalFormat = new Intl.NumberFormat("fi-FI", { maximumFractionDigits: 1 });
const timeLabel = time => clockFormat.format(time);
function updateText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}
const theme = getComputedStyle(document.documentElement);
const primary = theme.getPropertyValue("--bs-primary").trim();
const success = theme.getPropertyValue("--bs-success").trim();

let mode = "demo";
let readings = [];
let lastDevice;
let control = { desired: false, changedAt: 0 };
let demoOutput = false;
let demoStart = Date.now();
let error = "";
let requestVersion = 0;
let loading = false;
let changingOutput = false;

function duration(ms) {
  const minutes = Math.floor(ms / MINUTE);
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
}

function durationExact(ms) {
  return ms < MINUTE ? `${Math.floor(ms / 1000)} s` : duration(ms);
}

async function getJson(url, options = {}) {
  const response = await fetch(url, { signal: AbortSignal.timeout(8000), ...options });
  if (!response.ok) throw new Error("Yhteys paikalliseen palvelimeen epäonnistui.");
  return response.json();
}

function setControl(next) {
  if (next.changedAt >= control.changedAt) control = next;
}

async function refresh() {
  if (mode === "demo" || loading) return;
  const version = requestVersion;
  loading = true;
  try {
    const after = readings.at(-1)?.id ?? 0;
    const payload = await getJson(`/api/state?after=${after}`);
    if (version !== requestVersion) return;
    const cutoff = localMidnight(Date.now(), 1 - MAX_HISTORY_DAYS) - DATA_GAP;
    readings = readings.concat(payload.readings)
      .filter(reading => reading.time >= cutoff)
      .sort((a, b) => a.id - b.id);
    lastDevice = payload.device;
    setControl(payload.control);
    error = "";
  } catch (problem) {
    if (version === requestVersion) error = problem.message;
  } finally {
    if (version === requestVersion) {
      loading = false;
      render(true);
    }
  }
}

function openMode(next) {
  requestVersion += 1;
  mode = next;
  readings = [];
  lastDevice = null;
  control = { desired: false, changedAt: 0 };
  demoStart = Date.now();
  loading = false;
  changingOutput = false;
  error = "";
  ui.sourceMode.value = mode;
  void refresh();
  render(true);
}

function renderTable(summary) {
  const sessions = summary.sessions;
  const rows = sessions.slice(0, 30).map(session => {
    const row = document.createElement("tr");
    const start = session.start < summary.today.start ? `${dateFormat.format(session.start)} ${timeLabel(session.start)}` : timeLabel(session.start);
    const end = session.ongoing ? "Käynnissä" : session.interrupted ? "Yhteys katkesi" : timeLabel(session.end);
    for (const text of [start, end, `${session.partial ? "≥ " : ""}${durationExact(session.end - session.start)}`]) {
      row.insertCell().textContent = text;
    }
    return row;
  });
  if (!rows.length) {
    const row = document.createElement("tr");
    const cell = row.insertCell();
    cell.colSpan = 3;
    cell.textContent = "Tänään ei ole havaittu läsnäolojaksoja.";
    cell.className = "text-body-secondary";
    rows.push(row);
  }
  ui.sessions.replaceChildren(...rows);
}

const chartBase = { responsive: true, maintainAspectRatio: false, animation: false };
const historyChart = new Chart(ui.historyChart, {
  type: "bar",
  data: { labels: [], datasets: [{ data: [], backgroundColor: primary, maxBarThickness: 36 }] },
  options: {
    ...chartBase,
    plugins: {
      legend: { display: false },
      tooltip: { callbacks: { label: item => duration(Math.round(item.raw * 60) * MINUTE) } },
    },
    scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 10 } }, y: { beginAtZero: true, suggestedMax: 1, ticks: { callback: value => `${decimalFormat.format(value)} h` } } },
  },
});

const conditionsChart = new Chart(ui.conditionsChart, {
  type: "line",
  data: {
    datasets: [
      { label: "Lämpötila (°C)", yAxisID: "temperature", borderColor: primary, backgroundColor: primary, data: [] },
      { label: "Ilmankosteus (%)", yAxisID: "humidity", borderColor: success, backgroundColor: success, data: [] },
    ],
  },
  options: {
    ...chartBase,
    parsing: false,
    elements: { point: { radius: 2, hoverRadius: 4 }, line: { borderWidth: 2 } },
    spanGaps: DATA_GAP,
    plugins: {
      legend: { labels: { usePointStyle: true, boxWidth: 8 } },
      tooltip: { callbacks: { title: items => timeLabel(items[0].parsed.x) } },
    },
    scales: {
      x: { type: "linear", ticks: { callback: timeLabel, maxTicksLimit: 5 }, grid: { display: false } },
      temperature: { position: "left", ticks: { callback: value => `${decimalFormat.format(value)}°` } },
      humidity: { position: "right", ticks: { callback: value => `${decimalFormat.format(value)} %` }, grid: { drawOnChartArea: false } },
    },
  },
});

function renderCharts(summary, samples, now) {
  const days = summary.days;
  historyChart.data.labels = days.map(({ start }) => dateFormat.format(start));
  historyChart.data.datasets[0].data = days.map(({ duration }) => duration === null ? null : duration / (60 * MINUTE));
  const historyAvailable = days.some(day => day.duration !== null);
  ui.historyEmpty.hidden = historyAvailable;
  ui.historyChart.style.visibility = historyAvailable ? "visible" : "hidden";
  ui.historyValues.replaceChildren(...days.map(day => {
    const item = document.createElement("li");
    item.textContent = `${dateFormat.format(day.start)} ${day.duration === null ? "ei mittauksia" : duration(day.duration)}`;
    return item;
  }));
  historyChart.update();

  const start = now - 6 * 60 * MINUTE;
  const recent = samples.filter(sample => sample.time >= start && sample.time <= now);
  const latest = [];
  for (const [index, field] of ["temperature", "humidity"].entries()) {
    const minuteValues = new Map();
    for (const sample of recent) {
      if (Number.isFinite(sample[field])) {
        minuteValues.set(Math.floor(sample.time / MINUTE), { x: sample.time, y: sample[field] });
      }
    }
    const points = [...minuteValues.values()];
    latest.push(points.at(-1)?.y ?? null);
    conditionsChart.data.datasets[index].data = points;
    conditionsChart.options.scales[field].display = points.length > 0;
  }
  conditionsChart.options.scales.x.min = start;
  conditionsChart.options.scales.x.max = now;
  const available = latest.some(value => value !== null);
  ui.conditionsEmpty.hidden = available;
  ui.conditionsChart.style.visibility = available ? "visible" : "hidden";
  const values = latest.map((value, index) => value === null ? null : `${decimalFormat.format(value)} ${["°C", "%"][index]}`).filter(Boolean);
  ui.conditions.textContent = available ? `Viimeiset 6 tuntia · viimeksi ${values.join(" / ")}` : "Viimeiset 6 tuntia";
  conditionsChart.update();
}

function renderOutput(deviceFresh) {
  ui.output.disabled = changingOutput;
  if (mode === "demo") {
    ui.output.checked = demoOutput;
    updateText(ui.outputStatus, demoOutput ? "Demovalo palaa" : "Demovalo on sammutettu");
    return;
  }
  if (!changingOutput) ui.output.checked = control.desired;
  if (!deviceFresh || lastDevice.output !== control.desired) {
    updateText(ui.outputStatus, "Odotetaan ESP32:n vahvistusta");
  } else {
    updateText(ui.outputStatus, lastDevice.output ? "Merkkivalo palaa" : "Merkkivalo on sammutettu");
  }
}

function render(withCharts = false) {
  const now = Date.now();
  const isDemo = mode === "demo";
  const samples = isDemo ? demoReadings(demoStart, now) : readings;
  const summary = summarize(samples, now, withCharts ? Number(ui.historyRange.value) : 1);
  const current = summary.current;
  const currentDuration = current ? current.end - current.start : 0;
  const remaining = Number(ui.interval.value) * MINUTE - currentDuration;
  const deviceFresh = lastDevice && now - lastDevice.time <= DATA_GAP;
  const due = !!current && remaining <= 0;
  const latest = samples.at(-1);

  ui.date.textContent = headingFormat.format(now);
  updateText(ui.source, isDemo ? "Demodata" : deviceFresh ? "ESP32 yhteydessä" : "Odotetaan ESP32:ta");
  ui.source.classList.toggle("text-bg-secondary", isDemo);
  ui.source.classList.toggle("text-bg-success", !isDemo && deviceFresh);
  ui.source.classList.toggle("text-bg-warning", !isDemo && !deviceFresh);
  ui.updated.textContent = isDemo ? "Simuloitu työpisteen mittaus" :
    latest ? `Viimeisin mittaus klo ${timeLabel(latest.time)}${deviceFresh ? "" : " · yhteys katkesi"}` :
      loading ? "Ladataan mittauksia…" : "Ei vielä ESP32-mittauksia";
  updateText(ui.message, error);
  ui.message.hidden = !error;
  ui.presence.textContent = summary.present === null ? "Ei tuoretta tietoa" : summary.present ? "Paikalla" : "Poissa";
  ui.currentSession.textContent = current ? `Läsnäolojakso ${current.partial ? "≥ " : ""}${durationExact(currentDuration)}` : "–";
  ui.total.textContent = summary.today.duration === null ? "–" : duration(summary.today.duration);
  ui.breaks.textContent = summary.today.duration === null ? "–" : `${summary.breaks} ${summary.breaks === 1 ? "päättynyt poissaolojakso" : "päättynyttä poissaolojaksoa"}`;
  ui.reminderLabel.textContent = due ? "Taukomuistutus" : "Seuraava taukomuistutus";
  ui.reminder.textContent = current ? (due ? "Tauon aika" : `${Math.ceil(remaining / MINUTE)} min`) : "–";
  ui.reminderCard.classList.toggle("border-warning", due);
  ui.reminder.classList.toggle("text-warning-emphasis", due);
  ui.intervalSummary.textContent = `Taukoväli ${ui.interval.value} min`;
  renderOutput(deviceFresh);
  if (withCharts) renderCharts(summary, samples, now);
  renderTable(summary);
}

ui.historyRange.addEventListener("change", () => render(true));
ui.settingsButton.addEventListener("click", () => ui.settings.showModal());
ui.sourceMode.addEventListener("change", () => openMode(ui.sourceMode.value));
ui.interval.addEventListener("change", () => {
  localStorage.setItem("workstation.breakMinutes", ui.interval.value);
  render();
});
const savedInterval = localStorage.getItem("workstation.breakMinutes");
if ([...ui.interval.options].some(option => option.value === savedInterval)) ui.interval.value = savedInterval;

ui.output.addEventListener("change", async () => {
  const desired = ui.output.checked;
  if (mode === "demo") {
    demoOutput = desired;
    render();
    return;
  }
  const version = requestVersion;
  changingOutput = true;
  render();
  try {
    const payload = await getJson("/api/output", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: desired }),
    });
    if (version === requestVersion) {
      setControl(payload);
      error = "";
    }
  } catch (problem) {
    if (version === requestVersion) error = problem.message;
  } finally {
    if (version === requestVersion) {
      changingOutput = false;
      render();
    }
  }
});

if (new URLSearchParams(location.search).get("source") === "esp32") openMode("live");
else render(true);
setInterval(() => mode === "demo" ? render(true) : refresh(), 5000);
setInterval(() => render(), 1000);
