const $ = (id) => document.getElementById(id);

let metricsData = null;
let activeTickers = [];
let marketChart = null;
let priceChart = null;
let volatilityChart = null;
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
  document.querySelectorAll(".nav-item").forEach(item => item.classList.toggle("active", item.dataset.page === page));
  $("page-title").textContent = PAGE_COPY[page][0];
  $("page-subtitle").textContent = PAGE_COPY[page][1];
  history.replaceState(null, "", `#${page}`);
  window.scrollTo({ top: 0, behavior: "smooth" });
  if (page === "models" && metricsData) renderModelCharts(metricsData);
  if (page === "analysis") $("ticker-input").focus({ preventScroll: true });
}

document.querySelectorAll(".nav-item").forEach(item => {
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

function setChartDefaults() {
  if (!window.Chart) return;
  Chart.defaults.color = "#a5b2c4";
  Chart.defaults.font.family = "'Plus Jakarta Sans', sans-serif";
  Chart.defaults.font.size = 11;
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
    plugins: {
      legend: { position: "bottom", labels: { color: "#aab7c8" } },
      tooltip: { callbacks: { label: context => `${context.dataset.label}: ${formatter(context.parsed.y)}` } }
    },
    scales: {
      x: { grid: { display: false }, ticks: { maxTicksLimit: 8, maxRotation: 0 } },
      y: { grid: { color: "rgba(148,163,184,.12)" }, ticks: { callback: formatter } }
    }
  };
}

async function loadWorkspace() {
  const [active, stocks, market] = await Promise.all([
    fetchJSON("/api/data/active"),
    fetchJSON("/api/stocks"),
    fetchJSON("/api/market/overview")
  ]);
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
  renderMarketOverview(market);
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
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: context => `Volatilitas: ${percent(context.parsed.x)}` } } },
      scales: { x: { beginAtZero: true, grid: { color: "rgba(148,163,184,.12)" }, ticks: { callback: value => `${(value * 100).toFixed(0)}%` } }, y: { grid: { display: false } } }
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
  const labels = rows.map(row => shortDate(row.date));
  priceChart = new Chart($("priceChart"), {
    type: "line",
    data: { labels, datasets: [
      { label: "Harga penutupan", data: rows.map(row => row.close), borderColor: "#5bc6a5", backgroundColor: "rgba(91,198,165,.12)", fill: true, pointRadius: 0, borderWidth: 2, tension: .22, spanGaps: true },
      { label: "SMA 20", data: rows.map(row => row.sma_20), borderColor: "#e2ae69", pointRadius: 0, borderWidth: 1.4, tension: .2, spanGaps: true },
      { label: "SMA 50", data: rows.map(row => row.sma_50), borderColor: "#829bd7", pointRadius: 0, borderWidth: 1.4, tension: .2, spanGaps: true }
    ]},
    options: commonLineOptions(value => rupiah(value))
  });
  volatilityChart = new Chart($("volatilityChart"), {
    type: "line",
    data: { labels, datasets: [{ label: "Volatilitas 20D", data: rows.map(row => row.vol_20d), borderColor: "#dca56a", backgroundColor: "rgba(220,165,106,.12)", fill: true, pointRadius: 0, borderWidth: 2, tension: .2, spanGaps: true }] },
    options: commonLineOptions(value => percent(value))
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
  const cells = [["AKTUAL / PREDIKSI", ...labels], ...matrix.map((row, index) => [labels[index], ...row])];
  cells.forEach((row, rowIndex) => row.forEach((value, columnIndex) => {
    const cell = document.createElement("div");
    cell.className = "matrix-cell";
    if (rowIndex === 0) cell.classList.add("header");
    else if (columnIndex === 0) cell.classList.add("row-label");
    else if (rowIndex - 1 === columnIndex - 1) cell.classList.add("diagonal");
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
