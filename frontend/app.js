const $ = (id) => document.getElementById(id);

let metricsData = null;
let marketData = null;
let activeTickers = [];
let marketChart = null;
let priceChart = null;
let volatilityChart = null;
let rsiChart = null;
let errorChart = null;
let classificationChart = null;
let activePage = "overview";

const PAGE_COPY = {
  overview: ["Ringkasan Pasar", "Pantau cakupan universe saham, kondisi volatilitas, dan pembaruan data aktif."],
  analysis: ["Analisis Saham", "Telusuri riwayat harga, indikator teknikal, dan estimasi risiko volatilitas."],
  models: ["Evaluasi Model", "Pahami kekuatan dan keterbatasan model LSTM dan GRU pada data pengujian."],
  data: ["Data Workspace", "Kelola universe saham dan aktifkan hasil filter DES secara langsung."]
};

const number = (value, digits = 2) => {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  return Number(value).toLocaleString("id-ID", { minimumFractionDigits: digits, maximumFractionDigits: digits });
};
const integer = (value) => Number(value || 0).toLocaleString("id-ID");
const percent = (value) => value === null || value === undefined ? "—" : `${(Number(value) * 100).toFixed(2)}%`;
const rupiah = (value) => value === null || value === undefined ? "—" : `Rp ${Number(value).toLocaleString("id-ID", { maximumFractionDigits: 0 })}`;
const shortDate = (value) => {
  if (!value) return "—";
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("id-ID", { day: "2-digit", month: "short", year: "numeric" }).format(date);
};

function setMessage(element, message, type = "") {
  element.textContent = message;
  element.className = `message ${type}`;
}

async function fetchJSON(url, options = {}) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail || data.message || `HTTP ${response.status}`);
  return data;
}

function navigate(page) {
  if (!PAGE_COPY[page]) return;
  activePage = page;
  document.querySelectorAll(".page-section").forEach(section => section.classList.toggle("hidden", section.id !== page));
  document.querySelectorAll(".topnav-link").forEach(item => item.classList.toggle("active", item.dataset.page === page));
  $("page-title").textContent = PAGE_COPY[page][0];
  $("page-subtitle").textContent = PAGE_COPY[page][1];
  history.replaceState(null, "", `#${page}`);
  window.scrollTo({ top: 0, behavior: "smooth" });
  if (page === "models" && metricsData) renderModelCharts(metricsData);
  if (page === "overview" && marketData) renderMarketOverview(marketData);
  if (page === "analysis") $("ticker-input").focus({ preventScroll: true });
}

document.querySelectorAll(".topnav-link").forEach(item => {
  item.addEventListener("click", event => {
    event.preventDefault();
    navigate(item.dataset.page);
  });
});
document.querySelectorAll("[data-page-link]").forEach(item => {
  item.addEventListener("click", event => {
    event.preventDefault();
    navigate(item.dataset.pageLink);
  });
});

const accountTrigger = $("account-trigger");
const accountMenu = $("account-menu");
if (accountTrigger && accountMenu) {
  accountTrigger.addEventListener("click", event => {
    event.stopPropagation();
    const isOpen = accountTrigger.getAttribute("aria-expanded") === "true";
    accountTrigger.setAttribute("aria-expanded", String(!isOpen));
    accountMenu.classList.toggle("hidden", isOpen);
  });
  document.addEventListener("click", event => {
    if (!event.target.closest(".account-menu-wrap")) {
      accountTrigger.setAttribute("aria-expanded", "false");
      accountMenu.classList.add("hidden");
    }
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      accountTrigger.setAttribute("aria-expanded", "false");
      accountMenu.classList.add("hidden");
      accountTrigger.focus();
    }
  });
}


function setChartDefaults() {
  if (!window.Chart) return;
  Chart.register({
    id: "equityLensCrosshair",
    afterDraw(chart) {
      const active = chart.tooltip?.getActiveElements?.();
      if (!active || !active.length) return;
      const x = active[0].element.x;
      const area = chart.chartArea;
      const ctx = chart.ctx;
      ctx.save();
      ctx.beginPath();
      ctx.setLineDash([4, 5]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = "rgba(180, 205, 220, .48)";
      ctx.moveTo(x, area.top);
      ctx.lineTo(x, area.bottom);
      ctx.stroke();
      ctx.restore();
    }
  });
  Chart.defaults.color = "#a5b2c4";
  Chart.defaults.font.family = "'Inter', sans-serif";
  Chart.defaults.font.size = 12;
  Chart.defaults.borderColor = "rgba(148, 163, 184, .12)";
  Chart.defaults.plugins.legend.labels.usePointStyle = true;
  Chart.defaults.plugins.legend.labels.boxWidth = 8;
  Chart.defaults.plugins.legend.labels.padding = 18;
}

function commonLineOptions(formatter = value => number(value, 0)) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    animation: { duration: 420, easing: "easeOutQuart" },
    plugins: {
      legend: { position: "bottom", labels: { color: "#c1ced7", padding: 18, usePointStyle: true } },
      tooltip: {
        mode: "index",
        intersect: false,
        backgroundColor: "rgba(9, 19, 30, .96)",
        borderColor: "rgba(153, 187, 205, .28)",
        borderWidth: 1,
        titleColor: "#f1f6f8",
        bodyColor: "#d0dce3",
        padding: 12,
        displayColors: true,
        callbacks: { label: context => `${context.dataset.label}: ${formatter(context.parsed.y)}` }
      }
    },
    scales: {
      x: { grid: { display: false }, ticks: { color: "#aebfca", maxTicksLimit: 8, maxRotation: 0 } },
      y: { grid: { color: "rgba(148,163,184,.13)" }, ticks: { color: "#aebfca", callback: formatter } }
    }
  };
}

function chartAreaGradient(chart, topColor, bottomColor) {
  const area = chart.chartArea;
  if (!area) return topColor;
  const gradient = chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
  gradient.addColorStop(0, topColor);
  gradient.addColorStop(1, bottomColor);
  return gradient;
}

function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function volatilityAnomalyFlags(values) {
  const valid = values.filter(value => Number.isFinite(value));
  const center = median(valid);
  const mad = median(valid.map(value => Math.abs(value - center)));
  const threshold = center + Math.max(3 * 1.4826 * mad, 0.05);
  return values.map(value => Number.isFinite(value) && value > threshold);
}

async function loadWorkspace() {
  const [active, stocks, market] = await Promise.all([
    fetchJSON("/api/data/active"),
    fetchJSON("/api/stocks"),
    fetchJSON("/api/market/overview")
  ]);
  marketData = market;
  activeTickers = stocks.tickers || [];
  $("ticker-options").innerHTML = activeTickers.map(ticker => `<option value="${ticker}"></option>`).join("");

  $("total-stocks").textContent = integer(stocks.total_tickers);
  $("total-rows").textContent = integer(stocks.total_rows);
  $("median-vol").textContent = percent(market.median_volatility);
  $("latest-date").textContent = shortDate(stocks.latest_data_date);
  $("overview-date").textContent = `DATA AS OF ${stocks.latest_data_date || "—"}`;
  $("last-updated").textContent = `Data terakhir ${shortDate(stocks.latest_data_date)}`;
  $("active-dataset-name").textContent = active.dataset_name || "Dataset aktif";
  $("active-dataset-period").textContent = active.des_period_label || "—";
  $("active-dataset-name-card").textContent = active.dataset_name || "Dataset aktif";
  $("active-dataset-period-card").textContent = active.des_period_label || "—";
  $("active-tickers").textContent = integer(active.total_tickers);
  $("active-rows").textContent = integer(active.rows);
  $("active-date").textContent = shortDate(active.latest_data_date);
  $("data-status-label").textContent = "Workspace aktif";
  if (activePage === "overview") renderMarketOverview(marketData);
}

function renderMarketOverview(data) {
  const distribution = data.risk_distribution || {};
  const low = Number(distribution.Rendah || 0);
  const medium = Number(distribution.Sedang || 0);
  const high = Number(distribution.Tinggi || 0);
  const total = Math.max(1, low + medium + high);
  $("risk-low").textContent = integer(low);
  $("risk-medium").textContent = integer(medium);
  $("risk-high").textContent = integer(high);
  $("risk-bar").innerHTML = `<span class="low-segment" style="width:${low / total * 100}%"></span><span class="medium-segment" style="width:${medium / total * 100}%"></span><span class="high-segment" style="width:${high / total * 100}%"></span>`;
  $("risk-note").textContent = `${integer(total)} saham dikelompokkan berdasarkan volatilitas historis 20 hari. ${data.interpretation || ""}`;

  if (marketChart) marketChart.destroy();
  const leaders = data.top_volatility || [];
  marketChart = new Chart($("marketVolChart"), {
    type: "bar",
    data: {
      labels: leaders.map(item => item.ticker),
      datasets: [{ label: "Volatilitas historis", data: leaders.map(item => item.volatility), backgroundColor: leaders.map((_, index) => index < 3 ? "#e3a65e" : "#6889a6"), borderRadius: 5, maxBarThickness: 26 }]
    },
    options: {
      indexAxis: "y", responsive: true, maintainAspectRatio: false,
      animation: { duration: 480, easing: "easeOutQuart" },
      interaction: { mode: "nearest", intersect: true },
      plugins: {
        legend: { display: false },
        tooltip: { backgroundColor: "rgba(9,19,30,.96)", borderColor: "rgba(153,187,205,.28)", borderWidth: 1, padding: 12, callbacks: { label: context => `Volatilitas historis: ${percent(context.parsed.x)}`, afterLabel: context => context.dataIndex < 3 ? "Termasuk tiga volatilitas tertinggi pada universe aktif." : "" } }
      },
      onClick: (_event, elements) => {
        if (!elements.length) return;
        const ticker = leaders[elements[0].index]?.ticker;
        if (!ticker) return;
        navigate("analysis");
        $("ticker-input").value = ticker;
        runStockAnalysis();
      },
      scales: { x: { beginAtZero: true, grid: { color: "rgba(148,163,184,.13)" }, ticks: { color: "#aebfca", callback: value => `${(value * 100).toFixed(0)}%` } }, y: { grid: { display: false }, ticks: { color: "#c5d1d9" } } }
    }
  });
}

function riskClass(risk) {
  const value = String(risk || "").toLowerCase();
  if (value.includes("tinggi") || value.includes("high")) return "high";
  if (value.includes("sedang") || value.includes("medium")) return "medium";
  return "low";
}

function setRiskPill(element, risk) {
  element.textContent = risk || "—";
  element.className = `risk-pill ${riskClass(risk)}`;
}

async function runStockAnalysis() {
  const ticker = $("ticker-input").value.trim().toUpperCase();
  $("ticker-input").value = ticker;
  if (!ticker) {
    setMessage($("prediction-message"), "Masukkan kode saham terlebih dahulu.", "error");
    $("ticker-input").focus();
    return;
  }
  if (!activeTickers.includes(ticker)) {
    $("stock-workspace").classList.add("hidden");
    setMessage($("prediction-message"), `Kode saham ${ticker} tidak ditemukan dalam dataset aktif. Periksa kembali ticker atau perbarui universe pada Data Workspace.`, "error");
    return;
  }

  const button = $("predict-btn");
  button.disabled = true;
  button.innerHTML = '<span class="button-spinner"></span> Menganalisis…';
  $("stock-workspace").classList.add("hidden");
  setMessage($("prediction-message"), `Mengambil riwayat dan menghitung estimasi risiko ${ticker}…`);

  try {
    const history = await fetchJSON(`/api/stocks/${encodeURIComponent(ticker)}/history?limit=180`);
    renderStockHistory(history);
    $("stock-workspace").classList.remove("hidden");
    try {
      const body = new FormData();
      body.append("ticker", ticker);
      const prediction = await fetchJSON("/api/predict", { method: "POST", body });
      renderPrediction(prediction);
      setMessage($("prediction-message"), `Analisis ${ticker} selesai. Riwayat ${integer(history.summary.observations)} observasi berhasil dimuat.`, "success");
    } catch (predictionError) {
      $("forecast-interpretation").textContent = `Riwayat dan indikator berhasil dimuat, tetapi model belum dapat menghasilkan prediksi: ${predictionError.message}`;
      $("lstm-value").textContent = "—";
      $("gru-value").textContent = "—";
      $("lstm-risk").textContent = "Belum tersedia";
      $("gru-risk").textContent = "Belum tersedia";
      setMessage($("prediction-message"), `Riwayat ${ticker} berhasil dimuat, tetapi prediksi belum tersedia: ${predictionError.message}`, "error");
    }
  } catch (error) {
    $("stock-workspace").classList.add("hidden");
    setMessage($("prediction-message"), error.message, "error");
  } finally {
    button.disabled = false;
    button.innerHTML = 'Analisis saham <span>→</span>';
  }
}

function renderStockHistory(payload) {
  const summary = payload.summary;
  const rows = payload.records || [];
  $("result-ticker").textContent = payload.ticker;
  $("result-risk").textContent = "Menunggu prediksi";
  $("result-risk").className = "risk-pill";
  $("lstm-value").textContent = "—";
  $("gru-value").textContent = "—";
  $("lstm-risk").textContent = "Menunggu prediksi";
  $("gru-risk").textContent = "Menunggu prediksi";
  $("stock-meta").textContent = `${shortDate(summary.first_date)} — ${shortDate(summary.latest_date)} · dataset aktif`;
  $("result-date").textContent = shortDate(summary.latest_date);
  $("result-price").textContent = rupiah(summary.latest_close);
  $("result-historical").textContent = percent(summary.volatility_20d);
  $("result-rsi").textContent = number(summary.rsi_14, 1);
  $("result-return").textContent = percent(summary.return_1d);
  $("rsi-context").textContent = summary.rsi_14 === null ? "Data RSI tidak tersedia" : summary.rsi_14 >= 70 ? "Momentum relatif kuat" : summary.rsi_14 <= 30 ? "Momentum relatif lemah" : "Momentum berada di rentang tengah";
  $("ind-rsi").textContent = number(summary.rsi_14, 2);
  $("ind-sma20").textContent = rupiah(summary.sma_20);
  $("ind-sma50").textContent = rupiah(summary.sma_50);
  $("ind-sma200").textContent = rupiah(summary.sma_200);
  $("ind-volume").textContent = integer(summary.latest_volume);
  $("ind-observations").textContent = integer(summary.observations);

  if (priceChart) priceChart.destroy();
  if (volatilityChart) volatilityChart.destroy();
  if (rsiChart) rsiChart.destroy();
  const labels = rows.map(row => shortDate(row.date));
  const closeValues = rows.map(row => row.close);
  const volatilityValues = rows.map(row => row.vol_20d);
  const rsiValues = rows.map(row => row.rsi_14);
  const anomalies = volatilityAnomalyFlags(volatilityValues);
  priceChart = new Chart($("priceChart"), {
    type: "line",
    data: { labels, datasets: [
      { label: "Harga penutupan", data: closeValues, borderColor: "#72dfb7", backgroundColor: context => chartAreaGradient(context.chart, "rgba(105,218,174,.28)", "rgba(105,218,174,.015)"), fill: true, pointRadius: 0, pointHoverRadius: 4, pointHoverBackgroundColor: "#b2f3d8", borderWidth: 2.2, tension: .2, spanGaps: true },
      { label: "SMA 20", data: rows.map(row => row.sma_20), borderColor: "#efbd72", pointRadius: 0, pointHoverRadius: 3, borderWidth: 1.5, tension: .2, spanGaps: true },
      { label: "SMA 50", data: rows.map(row => row.sma_50), borderColor: "#9bbbe8", pointRadius: 0, pointHoverRadius: 3, borderWidth: 1.5, tension: .2, spanGaps: true }
    ]},
    options: commonLineOptions(value => rupiah(value))
  });
  volatilityChart = new Chart($("volatilityChart"), {
    type: "line",
    data: { labels, datasets: [{ label: "Volatilitas 20D", data: volatilityValues, borderColor: "#efbd72", backgroundColor: context => chartAreaGradient(context.chart, "rgba(239,189,114,.25)", "rgba(239,189,114,.015)"), fill: true, pointRadius: context => anomalies[context.dataIndex] ? 4 : 0, pointHoverRadius: 5, pointBackgroundColor: context => anomalies[context.dataIndex] ? "#ef9187" : "#efbd72", pointBorderColor: "#101d2a", pointBorderWidth: 1.5, borderWidth: 2, tension: .2, spanGaps: true }] },
    options: commonLineOptions(value => percent(value))
  });
  rsiChart = new Chart($("rsiChart"), {
    type: "line",
    data: { labels, datasets: [
      { label: "RSI 14", data: rsiValues, borderColor: "#72dfb7", backgroundColor: "rgba(114,223,183,.08)", fill: false, pointRadius: context => Number.isFinite(context.raw) && (context.raw >= 70 || context.raw <= 30) ? 3 : 0, pointHoverRadius: 5, pointBackgroundColor: context => context.raw >= 70 ? "#efbd72" : context.raw <= 30 ? "#9bbbe8" : "#72dfb7", borderWidth: 2, tension: .18, spanGaps: true },
      { label: "Batas overbought (70)", data: labels.map(() => 70), borderColor: "rgba(239,189,114,.72)", borderDash: [5, 5], pointRadius: 0, borderWidth: 1, fill: { target: 2, above: "rgba(239,189,114,.08)", below: "rgba(239,189,114,.08)" } },
      { label: "Batas oversold (30)", data: labels.map(() => 30), borderColor: "rgba(155,187,232,.72)", borderDash: [5, 5], pointRadius: 0, borderWidth: 1 }
    ]},
    options: {
      ...commonLineOptions(value => number(value, 0)),
      scales: {
        ...commonLineOptions(value => number(value, 0)).scales,
        y: { min: 0, max: 100, grid: { color: "rgba(148,163,184,.13)" }, ticks: { stepSize: 20, color: "#aebfca" } }
      },
      plugins: {
        ...commonLineOptions(value => number(value, 0)).plugins,
        tooltip: { ...commonLineOptions(value => number(value, 0)).plugins.tooltip, callbacks: { label: context => `${context.dataset.label}: ${context.parsed.y === null ? "—" : number(context.parsed.y, 1)}` } }
      }
    }
  });
}

function renderPrediction(result) {
  const lstm = result.predictions.lstm;
  const gru = result.predictions.gru;
  setRiskPill($("result-risk"), lstm.risk);
  $("lstm-value").textContent = percent(lstm.volatility);
  $("gru-value").textContent = percent(gru.volatility);
  $("lstm-risk").textContent = `Risiko ${lstm.risk}`;
  $("gru-risk").textContent = `Risiko ${gru.risk}`;
  $("forecast-interpretation").textContent = lstm.risk === gru.risk
    ? `Kedua model memberikan kategori risiko ${lstm.risk.toLowerCase()}. Kesamaan kategori memperkuat konsistensi klasifikasi pada saham ini, tetapi nilai prediksi tetap merupakan estimasi.`
    : `LSTM dan GRU menghasilkan kategori berbeda (${lstm.risk} vs ${gru.risk}). Perbedaan ini menunjukkan ketidakpastian model; periksa kembali volatilitas historis dan konteks tren sebelum menarik kesimpulan.`;
}

function renderModelCharts(data) {
  if (!window.Chart) return;
  const lstm = data.lstm.test;
  const gru = data.gru.test;
  if (errorChart) errorChart.destroy();
  if (classificationChart) classificationChart.destroy();
  errorChart = new Chart($("errorChart"), {
    type: "bar",
    data: { labels: ["MAE", "RMSE"], datasets: [
      { label: "LSTM", data: [lstm.regression.mae, lstm.regression.rmse], backgroundColor: "#7799c5", borderRadius: 5 },
      { label: "GRU", data: [gru.regression.mae, gru.regression.rmse], backgroundColor: "#5bc6a5", borderRadius: 5 }
    ]},
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: "bottom" } }, scales: { x: { grid: { display: false } }, y: { beginAtZero: true, grid: { color: "rgba(148,163,184,.12)" } } } }
  });
  classificationChart = new Chart($("classificationChart"), {
    type: "bar",
    data: { labels: ["Accuracy", "Macro Precision", "Macro Recall", "Macro F1"], datasets: [
      { label: "LSTM", data: [lstm.risk_classification.accuracy, lstm.risk_classification.precision_macro, lstm.risk_classification.recall_macro, lstm.risk_classification.f1_macro], backgroundColor: "#7799c5", borderRadius: 5 },
      { label: "GRU", data: [gru.risk_classification.accuracy, gru.risk_classification.precision_macro, gru.risk_classification.recall_macro, gru.risk_classification.f1_macro], backgroundColor: "#5bc6a5", borderRadius: 5 }
    ]},
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: "bottom" } }, scales: { x: { grid: { display: false } }, y: { beginAtZero: true, max: 1, ticks: { callback: value => `${(value * 100).toFixed(0)}%` }, grid: { color: "rgba(148,163,184,.12)" } } } }
  });
  renderConfusionMatrix();
}

function renderConfusionMatrix() {
  if (!metricsData) return;
  const model = $("matrix-model").value;
  const matrix = metricsData[model].test.risk_classification.confusion_matrix;
  const labels = ["Rendah", "Sedang", "Tinggi"];
  const grid = document.createElement("div");
  grid.className = "matrix-grid";
  const maxValue = Math.max(1, ...matrix.flat().map(value => Number(value) || 0));
  const cells = [["AKTUAL / PREDIKSI", ...labels], ...matrix.map((row, index) => [labels[index], ...row])];
  cells.forEach((row, rowIndex) => row.forEach((value, columnIndex) => {
    const cell = document.createElement("div");
    cell.className = "matrix-cell";
    if (rowIndex === 0) cell.classList.add("header");
    else if (columnIndex === 0) cell.classList.add("row-label");
    else {
      const actualIndex = rowIndex - 1;
      const predictedIndex = columnIndex - 1;
      const count = Number(value) || 0;
      const rowTotal = matrix[actualIndex].reduce((sum, item) => sum + Number(item || 0), 0);
      const rowShare = rowTotal ? count / rowTotal * 100 : 0;
      const intensity = Math.sqrt(count / maxValue);
      const alpha = (0.12 + intensity * 0.48).toFixed(3);
      const isCorrect = actualIndex === predictedIndex;
      cell.classList.toggle("diagonal", isCorrect);
      cell.style.backgroundColor = isCorrect
        ? `rgba(72, 190, 143, ${alpha})`
        : `rgba(224, 157, 91, ${alpha})`;
      cell.title = `Aktual: ${labels[actualIndex]} → Prediksi: ${labels[predictedIndex]} · ${integer(count)} data · ${rowShare.toFixed(1)}% dari kelas aktual`;
      cell.setAttribute("aria-label", cell.title);
    }
    cell.textContent = rowIndex === 0 || columnIndex === 0 ? value : integer(value);
    grid.appendChild(cell);
  }));
  $("confusion-matrix").replaceChildren(grid);
}

async function loadMetrics() {
  metricsData = await fetchJSON("/api/models/metrics");
  renderModelCharts(metricsData);
}

function renderFilterResult(data) {
  const report = data.filter_report || {};
  const filter = report.filter || {};
  $("filter-result").classList.remove("hidden");
  $("filter-result").innerHTML = `
    <div class="filter-result-heading"><strong>Dataset berhasil diaktifkan</strong><span>✓ ACTIVE</span></div>
    <div class="filter-result-grid">
      <div><small>TICKER COCOK</small><b>${integer(filter.matched_tickers)}</b></div>
      <div><small>TIDAK COCOK</small><b>${integer(filter.unmatched_tickers)}</b></div>
      <div><small>BARIS AKTIF</small><b>${integer(report.filtered?.rows)}</b></div>
      <div><small>KOLOM</small><b>${integer(report.filtered?.columns)}</b></div>
    </div>
    <p>Daftar ticker dan grafik telah diperbarui. <a href="/api/data/download">Unduh hasil filter (CSV)</a></p>
  `;
}

async function processFilter(event) {
  event.preventDefault();
  const stock = $("stock-file").files[0];
  const des = $("des-file").files[0];
  const period = $("des-period").value.trim();
  if (!stock || !des || !period) {
    setMessage($("filter-message"), "Lengkapi dataset CSV, dokumen DES, dan nama periode terlebih dahulu.", "error");
    return;
  }
  const button = $("filter-btn");
  button.disabled = true;
  button.innerHTML = '<span class="button-spinner"></span> Memvalidasi & memproses…';
  $("filter-result").classList.add("hidden");
  setMessage($("filter-message"), "File sedang diperiksa. Dataset aktif lama tetap aman sampai proses baru berhasil.", "");
  try {
    const body = new FormData();
    body.append("stock_csv", stock);
    body.append("des_excel", des);
    body.append("des_period", period);
    const result = await fetchJSON("/api/data/filter", { method: "POST", body });
    renderFilterResult(result);
    await loadWorkspace();
    $("filter-form").reset();
    setMessage($("filter-message"), "Berhasil. Dataset baru sekarang digunakan oleh ringkasan pasar, daftar ticker, grafik, dan analisis saham.", "success");
  } catch (error) {
    setMessage($("filter-message"), error.message, "error");
  } finally {
    button.disabled = false;
    button.innerHTML = 'Filter dan aktifkan dataset <span>→</span>';
  }
}

async function initializeDashboard() {
  setChartDefaults();
  try {
    await fetchJSON("/health");
    $("api-status").textContent = "API terhubung";
    await Promise.all([loadWorkspace(), loadMetrics()]);
  } catch (error) {
    console.error(error);
    $("api-status").textContent = "API bermasalah";
    $("api-status").style.color = "#e28b7f";
    setMessage($("prediction-message"), `Gagal memuat dashboard: ${error.message}`, "error");
  }
}

$("predict-btn").addEventListener("click", runStockAnalysis);
$("ticker-input").addEventListener("keydown", event => { if (event.key === "Enter") runStockAnalysis(); });
$("matrix-model").addEventListener("change", renderConfusionMatrix);
$("filter-form").addEventListener("submit", processFilter);

const requestedPage = window.location.hash.replace("#", "");
navigate(PAGE_COPY[requestedPage] ? requestedPage : "overview");
initializeDashboard();


/* Synthetic candle animation for visual atmosphere only; never represents IHSG or a ticker. */
(function initAmbientCandles() {
  const canvas = document.getElementById("market-candle-ambient");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let width = 0;
  let height = 0;
  let frameId = 0;
  let lastTime = 0;
  const phaseDuration = 6200;
  const pauseDuration = 650;
  const candleCount = 34;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = Math.max(1, rect.width);
    height = Math.max(1, rect.height);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function makeCandles(direction) {
    let close = height * (direction === "up" ? .68 : .27);
    const step = height * .009;
    return Array.from({ length: candleCount }, (_, index) => {
      const wave = Math.sin(index * 1.73) * height * .025;
      const drift = (direction === "up" ? -1 : 1) * step * (0.75 + (index % 5) * .22);
      const open = close + (Math.sin(index * 2.31) * height * .025);
      close = Math.max(height * .12, Math.min(height * .86, close + drift + wave * .16));
      const high = Math.min(open, close) - height * (.018 + (index % 4) * .006);
      const low = Math.max(open, close) + height * (.018 + (index % 3) * .007);
      return { x: index, open, close, high, low };
    });
  }

  let candles = [];
  let phase = "down";
  let phaseStarted = 0;
  let cycleStarted = 0;
  let phaseIndex = 0;
  function resetPhase(now) {
    phase = phaseIndex % 2 === 0 ? "down" : "up";
    candles = makeCandles(phase);
    phaseStarted = now;
    phaseIndex += 1;
  }

  function drawArrow(x, y, color, direction) {
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 22;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    if (direction === "down") {
      ctx.moveTo(x, y - 24); ctx.lineTo(x, y + 12);
      ctx.moveTo(x - 8, y + 3); ctx.lineTo(x, y + 12); ctx.lineTo(x + 8, y + 3);
    } else {
      ctx.moveTo(x, y + 24); ctx.lineTo(x, y - 12);
      ctx.moveTo(x - 8, y - 3); ctx.lineTo(x, y - 12); ctx.lineTo(x + 8, y - 3);
    }
    ctx.stroke();
    ctx.restore();
  }

  function draw(now) {
    if (!width || !height) resize();
    ctx.clearRect(0, 0, width, height);
    const elapsed = now - phaseStarted;
    const progress = reducedMotion ? 1 : Math.min(1, elapsed / phaseDuration);
    const visible = Math.max(1, Math.ceil(progress * candleCount));
    const color = phase === "down" ? "#ff405b" : "#35e39a";
    const glow = phase === "down" ? "rgba(255,45,78,.55)" : "rgba(42,239,158,.55)";
    const left = width * .035;
    const usable = width * .93;
    const spacing = usable / candleCount;
    const candleWidth = Math.max(3, Math.min(10, spacing * .48));
    const points = [];

    // Very subtle horizontal guide lines.
    ctx.save();
    ctx.strokeStyle = "rgba(160,185,205,.055)";
    ctx.lineWidth = 1;
    for (let row = 1; row < 5; row++) {
      const y = height * row / 5;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
    }
    ctx.restore();

    for (let i = 0; i < visible; i++) {
      const candle = candles[i];
      const x = left + i * spacing + spacing / 2;
      const reveal = Math.min(1, Math.max(0, progress * candleCount - i));
      const yOffset = (1 - reveal) * (phase === "down" ? -height * .08 : height * .08);
      const open = candle.open + yOffset;
      const close = candle.close + yOffset;
      const high = candle.high + yOffset;
      const low = candle.low + yOffset;
      points.push({ x, y: close });

      ctx.save();
      ctx.shadowColor = glow;
      ctx.shadowBlur = i === visible - 1 ? 24 : 11;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.globalAlpha = .78 + reveal * .22;
      ctx.lineWidth = Math.max(1.2, candleWidth * .22);
      ctx.beginPath(); ctx.moveTo(x, high); ctx.lineTo(x, low); ctx.stroke();
      const bodyTop = Math.min(open, close);
      const bodyHeight = Math.max(3, Math.abs(close - open));
      ctx.fillRect(x - candleWidth / 2, bodyTop, candleWidth, bodyHeight);
      ctx.restore();
    }

    if (points.length > 1) {
      ctx.save();
      ctx.beginPath();
      points.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y));
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.shadowColor = glow;
      ctx.shadowBlur = 15;
      ctx.globalAlpha = .9;
      ctx.stroke();
      ctx.restore();

      const tip = points[points.length - 1];
      const pulse = .65 + Math.sin(now / 170) * .25;
      ctx.save();
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 4 + pulse * 3, 0, Math.PI * 2);
      ctx.fillStyle = "#fff";
      ctx.shadowColor = color;
      ctx.shadowBlur = 24;
      ctx.globalAlpha = pulse;
      ctx.fill();
      ctx.restore();

      if (progress > .88) {
        const arrowY = phase === "down" ? Math.min(height * .88, tip.y + 42) : Math.max(height * .12, tip.y - 42);
        drawArrow(tip.x, arrowY, color, phase);
      }
    }

    // A soft scanning flare follows the newest candle from left to right.
    if (!reducedMotion && points.length) {
      const tip = points[points.length - 1];
      const beam = ctx.createLinearGradient(tip.x - 70, 0, tip.x + 16, 0);
      beam.addColorStop(0, "rgba(255,255,255,0)");
      beam.addColorStop(.8, glow);
      beam.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = beam;
      ctx.globalAlpha = .28;
      ctx.fillRect(tip.x - 70, 0, 86, height);
      ctx.globalAlpha = 1;
    }
  }

  function animate(now) {
    if (!phaseStarted) resetPhase(now);
    if (!reducedMotion && now - phaseStarted > phaseDuration + pauseDuration) resetPhase(now);
    draw(now);
    if (!reducedMotion) frameId = window.requestAnimationFrame(animate);
  }

  resize();
  window.addEventListener("resize", resize, { passive: true });
  if (reducedMotion) {
    resetPhase(0);
    draw(0);
  } else {
    frameId = window.requestAnimationFrame(animate);
  }
})();
