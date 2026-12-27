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

let supabaseClient = null;
let authSession = null;
let authUser = null;
let userProfile = null;
let authMode = "signin";
let authReady = false;

async function fetchJSON(url, options = {}) {
  const headers = new Headers(options.headers || {});
  if (authSession?.access_token) headers.set("Authorization", "Bearer " + authSession.access_token);
  const response = await fetch(url, { ...options, headers });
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
const accountMenuWrap = $("account-menu-wrap");
function closeTopMenus() { accountMenuWrap?.removeAttribute("open"); }
document.addEventListener("click", event => {
  if (!event.target.closest("#account-menu-wrap")) closeTopMenus();
});
document.addEventListener("keydown", event => { if (event.key === "Escape") closeTopMenus(); });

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
    // Tampilkan area dulu agar Chart.js mendapat ukuran kanvas yang benar.
    $("stock-workspace").classList.remove("hidden");
    renderStockHistory(history);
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
  renderImportance(result.feature_importance);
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

function renderHistoryCharts(history) {
  ["lstm", "gru"].forEach(name => {
    const item = history[name];
    new Chart($(name + "HistoryChart"), {
      type: "line",
      data: {
        labels: item.loss.map((_, i) => i + 1),
        datasets: [
          { label: "Training loss", data: item.loss, borderColor: "#77d5b3", pointRadius: 2 },
          { label: "Validation loss", data: item.val_loss, borderColor: "#e3b36f", pointRadius: 2 }
        ]
      },
      options: { responsive: true, maintainAspectRatio: false, scales: { x: { title: { display: true, text: "Epoch" } } } }
    });
  });
}

const FEATURE_LABELS = {
  ret_1d: "Return 1 hari", ret_5d: "Return 5 hari", ret_20d: "Return 20 hari",
  vol_20d: "Volatilitas 20 hari", rsi_14: "RSI 14 hari", drawdown: "Drawdown",
  beta_60d: "Beta 60 hari", corr_60d: "Korelasi IHSG 60 hari", rel_strength_20d: "Kekuatan relatif 20 hari",
  close_sma20_ratio: "Harga terhadap SMA 20", close_sma50_ratio: "Harga terhadap SMA 50",
  close_sma200_ratio: "Harga terhadap SMA 200", log_volume: "Volume transaksi",
  log_avg_value_20d: "Rata-rata nilai transaksi 20 hari"
};

function renderImportance(importance) {
  ["lstm", "gru"].forEach(name => {
    const list = $(name + "-importance");
    list.innerHTML = "";
    (importance?.[name] || []).forEach(item => {
      const row = document.createElement("div");
      const label = document.createElement("span");
      const value = document.createElement("strong");
      label.textContent = FEATURE_LABELS[item.feature] || item.feature;
      // Satuan poin persentase agar sama dengan angka prediksi.
      value.textContent = (item.effect >= 0 ? "+" : "−") + Math.abs(item.effect * 100).toFixed(2) + " poin";
      row.append(label, value);
      list.appendChild(row);
    });
  });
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
  fetchJSON("/api/models/history").then(renderHistoryCharts).catch(console.error);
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

document.addEventListener("click", async event => {
  const link = event.target.closest("#download-active, #filter-result a[href='/api/data/download']");
  if (!link) return;
  event.preventDefault();
  try {
    const response = await fetch("/api/data/download", { headers: authSession?.access_token ? { Authorization: "Bearer " + authSession.access_token } : {} });
    if (!response.ok) throw new Error("Unduhan gagal (HTTP " + response.status + ").");
    const objectUrl = URL.createObjectURL(await response.blob());
    const anchor = document.createElement("a"); anchor.href = objectUrl; anchor.download = "active-stock-features.csv";
    document.body.append(anchor); anchor.click(); anchor.remove(); URL.revokeObjectURL(objectUrl);
  } catch (error) { setMessage($("filter-message"), error.message, "error"); }
});


function showAuthMessage(message, type = "") {
  const element = $("auth-message");
  element.textContent = message;
  element.className = "auth-message " + type;
}
function setAuthMode(mode) {
  authMode = mode;
  const signup = mode === "signup";
  $("auth-title").textContent = signup ? "Buat akun EquityLens" : "Selamat datang kembali";
  $("auth-subtitle").textContent = signup ? "Daftarkan akun untuk memulai workspace riset pribadi." : "Masuk untuk membuka workspace dan analisis saham Anda.";
  $("auth-name-wrap").classList.toggle("hidden", !signup);
  $("auth-name").required = signup;
  $("auth-password").autocomplete = signup ? "new-password" : "current-password";
  $("auth-submit").innerHTML = signup ? "Buat akun <span>→</span>" : "Masuk ke EquityLens <span>→</span>";
  $("auth-mode-toggle").innerHTML = signup ? "Sudah punya akun? <strong>Masuk</strong>" : "Belum punya akun? <strong>Daftar</strong>";
  $("forgot-password").classList.toggle("hidden", signup);
  showAuthMessage("");
}
function initials(name) {
  return String(name || "Pengguna").trim().split(/\s+/).slice(0,2).map(part=>part[0]||"").join("").toUpperCase() || "U";
}
function getAvatarUrl(user, profile) {
  const metadata = user?.user_metadata || {};
  const googleIdentity = (user?.identities || []).find(identity => identity.provider === "google");
  const identityData = googleIdentity?.identity_data || {};
  const candidates = [
    profile?.avatar_url,
    metadata.avatar_url, metadata.picture, metadata.photo_url,
    identityData.picture, identityData.avatar_url
  ];
  return candidates.find(value => typeof value === "string" && /^https:\/\//i.test(value.trim())) || "";
}
function applyAvatar(element, name, user, profile) {
  if (!element) return;
  const fallback = initials(name);
  const avatarUrl = getAvatarUrl(user, profile);
  element.replaceChildren();
  element.textContent = fallback;
  element.classList.remove("has-photo");
  element.style.backgroundImage = "none";
  element.setAttribute("aria-label", `Inisial ${fallback}`);
  if (!avatarUrl) return;

  const photo = document.createElement("img");
  photo.className = "avatar-photo";
  photo.alt = `Foto profil ${name}`;
  photo.referrerPolicy = "no-referrer";
  photo.onload = () => {
    element.textContent = "";
    element.append(photo);
    element.classList.add("has-photo");
    element.setAttribute("aria-label", `Foto profil ${name}`);
  };
  photo.onerror = () => {
    photo.remove();
    element.textContent = fallback;
    element.classList.remove("has-photo");
    element.setAttribute("aria-label", `Inisial ${fallback}`);
  };
  photo.src = avatarUrl;
}
function renderAccount(profile, user) {
  const name = user?.user_metadata?.full_name || user?.user_metadata?.name || profile?.display_name || user?.email?.split("@")[0] || "Pengguna";
  applyAvatar($("account-trigger").querySelector(".account-avatar"), name, user, profile);
  applyAvatar($("account-menu").querySelector(".account-menu-avatar"), name, user, profile);
  applyAvatar($("profile-avatar-preview"), name, user, profile);
  $("account-trigger").querySelector(".account-trigger-copy strong").textContent = name;
  $("account-trigger").querySelector(".account-trigger-copy small").textContent = user?.app_metadata?.provider === "google" ? "Google terhubung" : "Akun terhubung";
  $("menu-user-name").textContent = name;
  $("menu-user-email").textContent = user?.email || "—";
}
async function loadUserProfile() {
  const result = await supabaseClient.from("profiles").select("id,display_name,avatar_url,created_at,updated_at").eq("id", authUser.id).maybeSingle();
  if (result.error) throw result.error;
  userProfile = result.data || { id: authUser.id };
  const providerAvatar = getAvatarUrl(authUser, userProfile);
  if (providerAvatar && !userProfile.avatar_url) {
    const saved = await supabaseClient.from("profiles").update({ avatar_url: providerAvatar, updated_at: new Date().toISOString() }).eq("id", authUser.id);
    if (saved.error) console.warn("Foto profil tetap memakai metadata Google; sinkronisasi profil gagal:", saved.error.message);
    else userProfile.avatar_url = providerAvatar;
  }
  userProfile.display_name = userProfile.display_name || authUser.user_metadata?.full_name || authUser.user_metadata?.name || authUser.email?.split("@")[0] || "Pengguna";
  renderAccount(userProfile, authUser);
}
async function onAuthenticated(session) {
  authSession = session;
  authUser = session.user;
  if (!authUser) return;
  try {
    const verified = await fetchJSON("/api/me");
    if (verified.id !== authUser.id) throw new Error("Identitas akun tidak cocok.");
    await loadUserProfile();
    $("auth-gate").classList.add("hidden");
    $("profile-email").value = authUser.email || "";
    $("profile-display-name").value = userProfile.display_name || "";
    if (!authReady) { authReady = true; initializeDashboard(); }
  } catch (error) {
    showAuthMessage("Gagal memverifikasi akun: " + error.message, "error");
    $("auth-gate").classList.remove("hidden");
  }
}
async function initializeAuth() {
  try {
    const config = await fetchJSON("/api/config");
    if (!config.configured) {
      showAuthMessage("Konfigurasi Supabase belum lengkap. Periksa SUPABASE_URL dan SUPABASE_PUBLISHABLE_KEY pada file .env.", "error");
      $("auth-submit").disabled = true;
      $("google-login").disabled = true;
      return;
    }
    if (!window.supabase?.createClient) {
      showAuthMessage("Pustaka Supabase belum berhasil dimuat. Periksa koneksi internet atau pemblokir CDN, lalu muat ulang halaman.", "error");
      $("auth-submit").disabled = true;
      $("google-login").disabled = true;
      return;
    }
    supabaseClient = window.supabase.createClient(config.url, config.publishable_key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
    const { data: { session } } = await supabaseClient.auth.getSession();
    if (session) await onAuthenticated(session);
    else $("auth-gate").classList.remove("hidden");
    supabaseClient.auth.onAuthStateChange((event, sessionNow) => {
      if (sessionNow) {
        authSession = sessionNow; authUser = sessionNow.user;
        window.setTimeout(() => onAuthenticated(sessionNow), 0);
      } else if (event === "SIGNED_OUT") {
        authSession = null; authUser = null; userProfile = null; authReady = false;
        closeTopMenus();
        $("auth-gate").classList.remove("hidden");
        $("profile-modal").classList.add("hidden");
        $("sign-out").disabled = false;
        $("sign-out").innerHTML = 'Keluar dari akun <span>↗</span>';
      }
    });
  } catch (error) {
    showAuthMessage("Tidak dapat menghubungkan ke Supabase: " + error.message, "error");
  }
}
$("auth-form").addEventListener("submit", async event => {
  event.preventDefault();
  const button = $("auth-submit"); button.disabled = true;
  showAuthMessage(authMode === "signup" ? "Membuat akun..." : "Memeriksa akun...");
  try {
    const email = $("auth-email").value.trim(), password = $("auth-password").value;
    if (authMode === "signup") {
      const fullName = $("auth-name").value.trim();
      const { data, error } = await supabaseClient.auth.signUp({ email, password, options: { data: { full_name: fullName } } });
      if (error) throw error;
      if (data.session) await onAuthenticated(data.session);
      else showAuthMessage("Pendaftaran berhasil. Periksa email Anda untuk konfirmasi sebelum masuk.", "success");
    } else {
      const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
      if (error) throw error;
      await onAuthenticated(data.session);
    }
  } catch (error) { showAuthMessage(error.message || "Autentikasi gagal. Silakan coba kembali.", "error"); }
  finally { button.disabled = false; }
});
$("auth-mode-toggle").addEventListener("click", () => setAuthMode(authMode === "signin" ? "signup" : "signin"));
$("google-login").addEventListener("click", async () => {
  try {
    showAuthMessage("Mengalihkan ke Google...");
    const { error } = await supabaseClient.auth.signInWithOAuth({ provider: "google", options: { redirectTo: window.location.origin + window.location.pathname } });
    if (error) throw error;
  } catch (error) { showAuthMessage(error.message, "error"); }
});
$("forgot-password").addEventListener("click", async () => {
  const email = $("auth-email").value.trim();
  if (!email) { showAuthMessage("Masukkan alamat email terlebih dahulu.", "error"); return; }
  try {
    const { error } = await supabaseClient.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin + window.location.pathname });
    if (error) throw error;
    showAuthMessage("Tautan pemulihan kata sandi telah dikirim jika email terdaftar.", "success");
  } catch (error) { showAuthMessage(error.message, "error"); }
});
$("open-profile").addEventListener("click", () => {
  closeTopMenus();
  if (!authUser) { showAuthMessage("Silakan masuk kembali untuk mengelola profil.", "error"); return; }
  $("profile-display-name").value = userProfile?.display_name || authUser.user_metadata?.full_name || authUser.email?.split("@")[0] || "";
  $("profile-email").value = authUser.email || "";
  applyAvatar($("profile-avatar-preview"), $("profile-display-name").value, authUser, userProfile);
  $("profile-message").textContent = "";
  $("profile-message").className = "auth-message";
  $("profile-avatar-file").value = "";
  $("profile-file-note").textContent = "PNG, JPG, atau WEBP · maks. 2 MB";
  $("profile-modal").classList.remove("hidden");
  $("profile-modal").style.display = "grid";
  $("profile-display-name").focus();
});
$("profile-close").addEventListener("click", () => { $("profile-modal").classList.add("hidden"); $("profile-modal").style.display = "none"; });
$("profile-modal").addEventListener("click", event => { if (event.target === $("profile-modal")) { $("profile-modal").classList.add("hidden"); $("profile-modal").style.display = "none"; } });
const AVATAR_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

function showProfileMessage(text, type) {
  $("profile-message").textContent = text;
  $("profile-message").className = "auth-message " + type;
}

// Memilih foto hanya menampilkan pratinjau; unggah dilakukan saat tombol Simpan ditekan.
$("profile-avatar-file").addEventListener("change", () => {
  const input = $("profile-avatar-file");
  const file = input.files?.[0];
  if (!file) return;
  if (!AVATAR_TYPES[file.type] || file.size > 2 * 1024 * 1024) {
    input.value = "";
    showProfileMessage("Foto harus JPG, PNG, atau WEBP dengan ukuran maksimal 2 MB.", "error");
    return;
  }
  const photo = document.createElement("img");
  photo.className = "avatar-photo";
  photo.alt = "Pratinjau foto profil";
  photo.src = URL.createObjectURL(file);
  $("profile-avatar-preview").replaceChildren(photo);
  $("profile-avatar-preview").classList.add("has-photo");
  $("profile-file-note").textContent = file.name;
  showProfileMessage("Foto siap diunggah. Tekan Simpan perubahan.", "");
});

async function uploadAvatar(file) {
  const path = `${authUser.id}/profile.${AVATAR_TYPES[file.type]}`;
  const bucket = supabaseClient.storage.from("equitylens-avatars");
  const { error } = await bucket.upload(path, file, { contentType: file.type, cacheControl: "3600", upsert: true });
  if (error) throw new Error("Gagal mengunggah foto: " + error.message);
  const avatarUrl = bucket.getPublicUrl(path).data.publicUrl + "?v=" + Date.now();
  const { data: saved, error: saveError } = await supabaseClient.from("profiles")
    .update({ avatar_url: avatarUrl, updated_at: new Date().toISOString() })
    .eq("id", authUser.id)
    .select("id,display_name,avatar_url,created_at,updated_at")
    .maybeSingle();
  if (saveError) throw new Error("Foto terunggah, tetapi profil gagal diperbarui: " + saveError.message);
  if (!saved) throw new Error("Data profil tidak ditemukan. Muat ulang lalu coba kembali.");
  userProfile = saved;
  $("profile-avatar-file").value = "";
  $("profile-file-note").textContent = "PNG, JPG, atau WEBP · maks. 2 MB";
}

$("profile-form").addEventListener("submit", async event => {
  event.preventDefault();
  const button = $("profile-save");
  button.disabled = true;
  button.textContent = "Menyimpan…";
  try {
    if (!authUser?.id) throw new Error("Sesi akun tidak ditemukan. Silakan login kembali.");
    const display_name = $("profile-display-name").value.trim();
    if (display_name.length < 2) throw new Error("Nama tampilan minimal 2 karakter.");
    const photoFile = $("profile-avatar-file").files?.[0];
    if (photoFile) await uploadAvatar(photoFile);
    // Simpan nama pada metadata Auth agar tetap tersimpan meskipun baris profiles belum dibuat.
    const { data: authResult, error: authError } = await supabaseClient.auth.updateUser({
      data: { ...(authUser.user_metadata || {}), full_name: display_name }
    });
    if (authError) throw authError;
    authUser = authResult.user || authUser;

    // Sinkronkan tabel profiles jika baris milik pengguna sudah tersedia.
    const { data: profileRow, error: profileError } = await supabaseClient.from("profiles")
      .update({ display_name, avatar_url: getAvatarUrl(authUser, userProfile) || userProfile?.avatar_url || null, updated_at: new Date().toISOString() })
      .eq("id", authUser.id)
      .select("id,display_name,avatar_url,created_at,updated_at")
      .maybeSingle();
    if (profileError) console.warn("Metadata Auth tersimpan; sinkronisasi profiles dilewati:", profileError.message);
    userProfile = profileRow || { ...(userProfile || {}), id: authUser.id, display_name, avatar_url: getAvatarUrl(authUser, userProfile) };
    renderAccount(userProfile, authUser);
    $("profile-message").textContent = "Perubahan profil berhasil disimpan.";
    $("profile-message").className = "auth-message success";
  } catch (error) {
    $("profile-message").textContent = error.message;
    $("profile-message").className = "auth-message error";
  } finally {
    button.disabled = false;
    button.innerHTML = 'Simpan perubahan <span>→</span>';
  }
});
$("sign-out").addEventListener("click", async () => {
  const button = $("sign-out");
  button.disabled = true;
  button.textContent = "Keluar…";
  try {
    const { error } = await supabaseClient.auth.signOut({ scope: "local" });
    if (error) throw error;
    // Muat ulang agar tidak ada data pengguna sebelumnya yang tertinggal di layar.
    window.location.replace(window.location.pathname);
  } catch (error) {
    button.disabled = false;
    button.innerHTML = 'Keluar dari akun <span>↗</span>';
    $("profile-message").textContent = "Gagal keluar: " + error.message;
    $("profile-message").className = "auth-message error";
  }
});
setAuthMode("signin");

const requestedPage = window.location.hash.replace("#", "");
navigate(PAGE_COPY[requestedPage] ? requestedPage : "overview");
initializeAuth();


/* Cinematic synthetic market backdrop. All effects follow the active candle phase. */
(function initAmbientCandles(){
 const canvas=document.getElementById("market-candle-ambient");if(!canvas)return;
 const ctx=canvas.getContext("2d");if(!ctx)return;
 const reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
 const s={w:0,h:0,start:0,direction:"down",arrows:[],lights:[],particles:[],streaks:[]};
 const phaseMs=9200;let candles=[],count=0;
 const rand=(a,b)=>a+Math.random()*(b-a);
 const palette=()=>s.direction==="down"
  ?{main:"#ff294f",bright:"#ff9ba9",hot:"#fff0f1",glow:"rgba(255,24,65,.96)",grid:"rgba(255,53,86,.22)"}
  :{main:"#19e99a",bright:"#a5ffd9",hot:"#effff8",glow:"rgba(18,245,151,.96)",grid:"rgba(34,255,171,.19)"};
 function seedEffects(){
  const hue=s.direction;
  s.arrows=Array.from({length:Math.max(15,Math.round(s.w/92))},()=>({
   x:rand(-s.w*.1,s.w*1.1),y:rand(-s.h*.15,s.h*1.1),size:rand(32,94),
   speed:rand(24,66),drift:rand(-15,15),angle:rand(-.12,.12),alpha:rand(.25,.57),phase:rand(0,6.28)
  }));
  s.lights=Array.from({length:9},()=>({
   x:rand(-s.w,s.w),y:rand(0,s.h),length:rand(90,330),speed:rand(45,145),
   angle:rand(-.24,.24),alpha:rand(.16,.4),phase:rand(0,6.28)
  }));
  s.particles=Array.from({length:Math.max(45,Math.round(s.w/17))},()=>({
   x:rand(0,s.w),y:rand(0,s.h),r:rand(.7,3.3),alpha:rand(.12,.58),twinkle:rand(1,4),phase:rand(0,6.28)
  }));
  s.streaks=Array.from({length:12},()=>({
   x:rand(-s.w,s.w),y:rand(0,s.h),w:rand(35,150),speed:rand(100,280),alpha:rand(.3,.8),phase:rand(0,6.28)
  }));
 }
 function resize(){
  const dpr=Math.min(window.devicePixelRatio||1,2);s.w=innerWidth;s.h=innerHeight;
  canvas.width=Math.round(s.w*dpr);canvas.height=Math.round(s.h*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);
  seedEffects();
 }
 function makeCandles(dir){
  const top=dir==="down"?s.h*.025:s.h*.975,bottom=dir==="down"?s.h*.975:s.h*.025;
  return Array.from({length:count},(_,i)=>{
   const t=i/(count-1);
   const trend=top+(bottom-top)*t;
   const center=trend+Math.sin(i*.73)*s.h*.048+Math.sin(i*1.91)*s.h*.018+rand(-s.h*.018,s.h*.018);
   const body=rand(Math.max(26,s.h*.042),Math.max(46,s.h*.105));
   const up=dir==="up"?Math.random()>.24:Math.random()<.24;
   const open=center+(up?body*.53:-body*.53),close=center+(up?-body*.53:body*.53);
   const wick=rand(s.h*.025,s.h*.075);
   return{open,close,high:Math.min(open,close)-wick,low:Math.max(open,close)+wick};
  });
 }
 function begin(now){
  s.direction=s.direction==="down"?"up":"down";s.start=now;
  count=Math.max(24,Math.min(64,Math.round(s.w/25)));
  candles=makeCandles(s.direction);seedEffects();
 }
 function drawGrid(p){
  ctx.save();ctx.strokeStyle=p.grid;ctx.lineWidth=1;
  for(let i=0;i<=10;i++){
   const y=s.h*i/10;ctx.globalAlpha=i%2===0?.72:.35;
   ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(s.w,y);ctx.stroke();
  }
  for(let i=0;i<=12;i++){
   const x=s.w*i/12;ctx.globalAlpha=i%3===0?.65:.28;
   ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,s.h);ctx.stroke();
  }
  // Perspective diagonals and fine technical chart grid.
  ctx.globalAlpha=.35;ctx.beginPath();ctx.moveTo(0,s.h*.08);ctx.lineTo(s.w,s.h*.32);ctx.moveTo(0,s.h*.68);ctx.lineTo(s.w,s.h*.92);ctx.stroke();
  ctx.restore();
 }
 function drawAmbientParticles(p,now){
  ctx.save();
  s.particles.forEach(d=>{
   const pulse=.35+.65*(.5+.5*Math.sin(now/360+d.phase*d.twinkle));
   ctx.globalAlpha=d.alpha*pulse;ctx.fillStyle=p.bright;ctx.shadowColor=p.main;ctx.shadowBlur=8;
   ctx.beginPath();ctx.arc(d.x,d.y,d.r*(.7+pulse*.5),0,Math.PI*2);ctx.fill();
  });
  s.streaks.forEach(d=>{
   const x=((d.x+now/1000*d.speed)%(s.w+d.w*2))-d.w;
   const g=ctx.createLinearGradient(x-d.w,0,x+d.w,0);
   g.addColorStop(0,"rgba(255,255,255,0)");g.addColorStop(.5,p.glow);g.addColorStop(1,"rgba(255,255,255,0)");
   ctx.globalAlpha=d.alpha*(.55+.45*Math.sin(now/250+d.phase));ctx.fillStyle=g;ctx.shadowColor=p.main;ctx.shadowBlur=18;
   ctx.fillRect(x-d.w,d.y,2*d.w,rand(2,5));
  });
  ctx.restore();
 }
 function drawBeams(p,now){
  ctx.save();
  s.lights.forEach(l=>{
   const x=((l.x+now/1000*l.speed)%(s.w+l.length*2))-l.length;
   const pulse=.55+.45*Math.sin(now/470+l.phase);
   ctx.save();ctx.translate(x,l.y);ctx.rotate(l.angle);
   const g=ctx.createLinearGradient(-l.length,0,l.length,0);
   g.addColorStop(0,"rgba(255,255,255,0)");g.addColorStop(.48,p.glow);g.addColorStop(.52,p.hot);g.addColorStop(1,"rgba(255,255,255,0)");
   ctx.globalAlpha=l.alpha*pulse;ctx.fillStyle=g;ctx.shadowColor=p.main;ctx.shadowBlur=38;
   ctx.fillRect(-l.length,-3,l.length*2,6);ctx.restore();
  });
  ctx.restore();
 }
 function drawCandleArrow(x,y,size,angle,p,alpha){
  ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.globalAlpha=alpha;
  ctx.shadowColor=p.main;ctx.shadowBlur=size*.75;ctx.fillStyle=p.main;
  // Broad, solid arrow silhouette with a wide triangular head.
  ctx.beginPath();
  if(s.direction==="down"){
   ctx.moveTo(-size*.17,-size*.46);ctx.lineTo(size*.17,-size*.46);
   ctx.lineTo(size*.17,size*.05);ctx.lineTo(size*.43,size*.05);
   ctx.lineTo(0,size*.49);ctx.lineTo(-size*.43,size*.05);
   ctx.lineTo(-size*.17,size*.05);ctx.closePath();
  }else{
   ctx.moveTo(-size*.17,size*.46);ctx.lineTo(size*.17,size*.46);
   ctx.lineTo(size*.17,-size*.05);ctx.lineTo(size*.43,-size*.05);
   ctx.lineTo(0,-size*.49);ctx.lineTo(-size*.43,-size*.05);
   ctx.lineTo(-size*.17,-size*.05);ctx.closePath();
  }
  ctx.fill();
  ctx.globalAlpha=alpha*.42;ctx.strokeStyle=p.hot;ctx.lineWidth=Math.max(1.5,size*.035);ctx.stroke();
  ctx.restore();
 }
 function drawArrowField(dt,now,p){
  ctx.save();
  s.arrows.forEach(a=>{
   a.y+=a.speed*dt*(s.direction==="down"?1:-1);a.x+=a.drift*dt;
   if(s.direction==="down"&&a.y>s.h+110){a.y=-rand(40,s.h*.35);a.x=rand(0,s.w)}
   if(s.direction==="up"&&a.y< -110){a.y=s.h+rand(40,s.h*.35);a.x=rand(0,s.w)}
   if(a.x<-120)a.x=s.w+80;if(a.x>s.w+120)a.x=-80;
   const float=Math.sin(now/530+a.phase)*.045;
   drawCandleArrow(a.x,a.y,a.size,a.angle+float,p,a.alpha);
  });
  ctx.restore();
 }
 function drawCandles(progress,p){
  const visible=Math.max(1,Math.ceil(progress*count)),spacing=s.w/count;
  const bodyW=Math.max(11,Math.min(28,spacing*.76)),pts=[];
  const down=s.direction==="down";
  for(let i=0;i<visible;i++){
   const c=candles[i],x=i*spacing+spacing*.5;
   const reveal=Math.min(1,Math.max(0,progress*count-i));
   const offset=(1-reveal)*(down?-s.h*.10:s.h*.10);
   const o=c.open+offset,cl=c.close+offset,hi=c.high+offset,lo=c.low+offset;
   pts.push({x,y:cl});
   ctx.save();ctx.globalAlpha=.86+.14*reveal;ctx.strokeStyle=p.main;ctx.fillStyle=p.main;
   ctx.shadowColor=p.main;ctx.shadowBlur=25;ctx.lineWidth=Math.max(2.5,bodyW*.2);
   ctx.beginPath();ctx.moveTo(x,hi);ctx.lineTo(x,lo);ctx.stroke();
   const top=Math.min(o,cl),bh=Math.max(12,Math.abs(cl-o));
   ctx.fillRect(x-bodyW/2,top,bodyW,bh);
   ctx.globalAlpha*=.34;ctx.shadowBlur=42;ctx.fillRect(x-bodyW*.92,top-3,bodyW*1.84,bh+6);
   ctx.globalAlpha=.72;ctx.fillStyle=p.hot;ctx.fillRect(x-bodyW*.18,top+2,Math.max(1,bodyW*.12),Math.max(4,bh-4));
   ctx.restore();
  }
  if(pts.length>1){
   // A smooth, irregular glowing price trace layered across the candle bodies.
   ctx.save();ctx.beginPath();ctx.moveTo(pts[0].x,pts[0].y);
   for(let i=1;i<pts.length;i++){
    const prev=pts[i-1],cur=pts[i],mid=(prev.x+cur.x)/2;
    ctx.quadraticCurveTo(mid,prev.y+Math.sin(i*2.1)*s.h*.025,cur.x,cur.y);
   }
   ctx.strokeStyle=p.bright;ctx.lineWidth=2.5;ctx.shadowColor=p.main;ctx.shadowBlur=22;ctx.globalAlpha=.92;ctx.stroke();
   ctx.restore();
  }
 }
 function render(now){
  ctx.clearRect(0,0,s.w,s.h);
  const p=palette();
  const bg=ctx.createLinearGradient(0,0,s.w,s.h);
  bg.addColorStop(0,s.direction==="down"?"rgba(75,3,19,.28)":"rgba(2,61,42,.24)");
  bg.addColorStop(.55,"rgba(5,10,18,.08)");
  bg.addColorStop(1,s.direction==="down"?"rgba(28,1,13,.25)":"rgba(1,30,24,.22)");
  ctx.fillStyle=bg;ctx.fillRect(0,0,s.w,s.h);
  drawGrid(p);drawAmbientParticles(p,now);drawBeams(p,now);
  const progress=reduced?1:Math.min(1,(now-s.start)/phaseMs);
  drawCandles(progress,p);drawArrowField(1/60,now,p);
  // Bright phase-matched flare washes the outer edges, leaving center content legible.
  const edge=ctx.createLinearGradient(0,0,s.w,0);
  edge.addColorStop(0,p.glow);edge.addColorStop(.22,"rgba(0,0,0,0)");edge.addColorStop(.78,"rgba(0,0,0,0)");edge.addColorStop(1,p.glow);
  ctx.save();ctx.globalAlpha=.09;ctx.fillStyle=edge;ctx.fillRect(0,0,s.w,s.h);ctx.restore();
 }
 function animate(now){
  if(!s.start)begin(now);
  if(!reduced&&now-s.start>phaseMs+650)begin(now);
  render(now);if(!reduced)requestAnimationFrame(animate);
 }
 resize();
 window.addEventListener("resize",resize,{passive:true});
 if(reduced){s.direction="down";count=Math.max(24,Math.min(64,Math.round(s.w/25)));candles=makeCandles("down");render(0)}
 else requestAnimationFrame(animate);
})();
