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


/* Decorative synthetic candles and independent neon arrow/light layers. */
(function initAmbientCandles(){
 const canvas=document.getElementById("market-candle-ambient");if(!canvas)return;
 const ctx=canvas.getContext("2d");if(!ctx)return;
 const reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
 const s={w:0,h:0,start:0,direction:"down",arrows:[],lights:[]};
 const cycle=7800;let candles=[],count=0;
 function rand(a,b){return a+Math.random()*(b-a)}
 function resize(){
  const dpr=Math.min(window.devicePixelRatio||1,2);s.w=innerWidth;s.h=innerHeight;
  canvas.width=Math.round(s.w*dpr);canvas.height=Math.round(s.h*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);
  s.arrows=Array.from({length:Math.max(16,Math.round(s.w/82))},()=>({x:rand(-s.w*.1,s.w*1.1),y:rand(-s.h,s.h),size:rand(22,68),speed:rand(28,90),drift:rand(-24,24),angle:rand(-.25,.25),hue:Math.random()>.5?"red":"green",alpha:rand(.28,.76)}));
  s.lights=Array.from({length:7},()=>({x:rand(-s.w,s.w),y:rand(0,s.h),width:rand(130,330),speed:rand(65,155),angle:rand(-.48,.48),hue:Math.random()>.5?"red":"green",alpha:rand(.18,.38)}));
 }
 function makeCandles(dir){
  const first=dir==="down"?s.h*.035:s.h*.965,last=dir==="down"?s.h*.965:s.h*.035;
  return Array.from({length:count},(_,i)=>{
   const center=first+(last-first)*i/(count-1)+Math.sin(i*.9)*s.h*.045+rand(-s.h*.018,s.h*.018);
   const body=rand(Math.max(22,s.h*.035),Math.max(40,s.h*.09));
   const green=dir==="up"?Math.random()>.22:Math.random()<.22;
   const open=center+(green?body*.5:-body*.5),close=center+(green?-body*.5:body*.5),wick=rand(s.h*.02,s.h*.06);
   return{open,close,high:Math.min(open,close)-wick,low:Math.max(open,close)+wick};
  });
 }
 function begin(now){s.direction=s.direction==="down"?"up":"down";s.start=now;count=Math.max(25,Math.min(72,Math.round(s.w/23)));candles=makeCandles(s.direction)}
 function arrow(x,y,size,angle,hue,alpha){
  const color=hue==="red"?"#ff244d":"#20f5a0";ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.globalAlpha=alpha;
  ctx.strokeStyle=color;ctx.fillStyle=color;ctx.lineWidth=Math.max(3,size*.13);ctx.lineCap="round";ctx.lineJoin="round";ctx.shadowColor=color;ctx.shadowBlur=size*.85;
  ctx.beginPath();ctx.moveTo(0,-size*.48);ctx.lineTo(0,size*.17);ctx.stroke();
  ctx.beginPath();ctx.moveTo(-size*.36,-size*.06);ctx.lineTo(0,size*.36);ctx.lineTo(size*.36,-size*.06);ctx.closePath();ctx.fill();ctx.restore();
 }
 function background(now){
  const pulse=.7+.3*Math.sin(now/430);
  const wash=ctx.createRadialGradient(s.w*.5,s.h*.5,0,s.w*.5,s.h*.5,s.w*.8);
  wash.addColorStop(0,"rgba(22,55,67,.13)");wash.addColorStop(1,"rgba(3,9,17,0)");ctx.fillStyle=wash;ctx.fillRect(0,0,s.w,s.h);
  s.lights.forEach(l=>{
   const x=((l.x+now/1000*l.speed)%(s.w+l.width*2))-l.width;
   const c=l.hue==="red"?"rgba(255,28,65,"+(l.alpha*pulse)+")":"rgba(20,255,153,"+(l.alpha*pulse)+")";
   ctx.save();ctx.translate(x,l.y);ctx.rotate(l.angle);
   const g=ctx.createLinearGradient(-l.width,0,l.width,0);g.addColorStop(0,"rgba(255,255,255,0)");g.addColorStop(.5,c);g.addColorStop(1,"rgba(255,255,255,0)");
   ctx.fillStyle=g;ctx.shadowColor=l.hue==="red"?"#ff244d":"#20f5a0";ctx.shadowBlur=42;ctx.fillRect(-l.width,-3,l.width*2,7);ctx.restore();
  });
 }
 function drawCandles(progress){
  const visible=Math.max(1,Math.ceil(progress*count)),spacing=s.w/count,bodyW=Math.max(9,Math.min(24,spacing*.72)),down=s.direction==="down";
  const color=down?"#ff244d":"#20f5a0",glow=down?"rgba(255,28,65,.98)":"rgba(20,255,153,.98)",pts=[];
  for(let i=0;i<visible;i++){
   const c=candles[i],x=i*spacing+spacing*.5,reveal=Math.min(1,Math.max(0,progress*count-i)),offset=(1-reveal)*(down?-s.h*.12:s.h*.12);
   const o=c.open+offset,cl=c.close+offset,hi=c.high+offset,lo=c.low+offset;pts.push({x,y:cl});
   ctx.save();ctx.globalAlpha=.82+.18*reveal;ctx.strokeStyle=color;ctx.fillStyle=color;ctx.shadowColor=glow;ctx.shadowBlur=30;ctx.lineWidth=Math.max(2.5,bodyW*.22);
   ctx.beginPath();ctx.moveTo(x,hi);ctx.lineTo(x,lo);ctx.stroke();
   const top=Math.min(o,cl),bh=Math.max(11,Math.abs(cl-o));ctx.fillRect(x-bodyW/2,top,bodyW,bh);
   ctx.globalAlpha*=.24;ctx.shadowBlur=42;ctx.fillRect(x-bodyW*.95,top-3,bodyW*1.9,bh+6);ctx.restore();
  }
  if(pts.length>1){ctx.save();ctx.beginPath();pts.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.strokeStyle=down?"rgba(255,100,125,.98)":"rgba(111,255,190,.98)";ctx.lineWidth=3.8;ctx.shadowColor=color;ctx.shadowBlur=32;ctx.stroke();ctx.restore()}
 }
 function drawArrows(dt,now){
  s.arrows.forEach(a=>{a.y+=a.speed*dt;a.x+=a.drift*dt;if(a.y>s.h+100){a.y=-rand(50,s.h*.4);a.x=rand(0,s.w)}if(a.x<-100)a.x=s.w+70;if(a.x>s.w+100)a.x=-70;
   arrow(a.x,a.y,a.size,a.angle+Math.sin(now/620+a.x)*.08,a.hue,a.alpha)
  });
 }
 function render(now){
  ctx.clearRect(0,0,s.w,s.h);background(now);
  const progress=reduced?1:Math.min(1,(now-s.start)/cycle);drawCandles(progress);drawArrows(1/60,now);
 }
 function animate(now){if(!s.start)begin(now);if(!reduced&&now-s.start>cycle+550)begin(now);render(now);if(!reduced)requestAnimationFrame(animate)}
 resize();window.addEventListener("resize",resize,{passive:true});
 if(reduced){count=Math.max(25,Math.min(72,Math.round(s.w/23)));candles=makeCandles("down");render(0)}
 else requestAnimationFrame(animate);
})();
