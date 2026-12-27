const $ = (id) => document.getElementById(id);
let metricsData = null;
let modelChart = null;
let errorChart = null;
let classificationChart = null;

const formatNumber = (value, digits = 4) =>
    Number(value).toLocaleString("id-ID", {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits
    });

const formatPercent = (value) =>
    `${(Number(value) * 100).toFixed(2)}%`;

function setMessage(element, message, type = "") {
    element.textContent = message;
    element.className = `message ${type}`;
}

async function fetchJSON(url, options = {}) {
    const response = await fetch(url, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(data.detail || `HTTP ${response.status}`);
    }
    return data;
}

async function loadStocks() {
    const data = await fetchJSON("/api/stocks");
    $("total-stocks").textContent = data.total_tickers;

    const select = $("ticker-select");
    select.innerHTML = '<option value="">Pilih kode saham...</option>';

    data.tickers.forEach((ticker) => {
        const option = document.createElement("option");
        option.value = ticker;
        option.textContent = ticker;
        select.appendChild(option);
    });
}

function chartDefaults() {
    Chart.defaults.color = "#91a1b8";
    Chart.defaults.font.family = "DM Sans";
    Chart.defaults.font.size = 10;
    Chart.defaults.borderColor = "#26364c";
}

function renderModelCharts(data) {
    const lstm = data.lstm.test;
    const gru = data.gru.test;

    if (modelChart) modelChart.destroy();
    if (errorChart) errorChart.destroy();
    if (classificationChart) classificationChart.destroy();

    modelChart = new Chart($("modelChart"), {
        type: "bar",
        data: {
            labels: ["MAE", "RMSE", "Accuracy", "Macro F1"],
            datasets: [
                {
                    label: "LSTM",
                    data: [
                        lstm.regression.mae,
                        lstm.regression.rmse,
                        lstm.risk_classification.accuracy,
                        lstm.risk_classification.f1_macro
                    ],
                    backgroundColor: "#6c9cff",
                    borderRadius: 4
                },
                {
                    label: "GRU",
                    data: [
                        gru.regression.mae,
                        gru.regression.rmse,
                        gru.risk_classification.accuracy,
                        gru.risk_classification.f1_macro
                    ],
                    backgroundColor: "#36d6a0",
                    borderRadius: 4
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                x: { grid: { display: false } },
                y: { beginAtZero: true, grid: { color: "#26364c" } }
            }
        }
    });

    errorChart = new Chart($("errorChart"), {
        type: "bar",
        data: {
            labels: ["MAE", "RMSE"],
            datasets: [
                { label: "LSTM", data: [lstm.regression.mae, lstm.regression.rmse], backgroundColor: "#6c9cff", borderRadius: 5 },
                { label: "GRU", data: [gru.regression.mae, gru.regression.rmse], backgroundColor: "#36d6a0", borderRadius: 5 }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { position: "bottom" } },
            scales: { x: { grid: { display: false } }, y: { beginAtZero: true } }
        }
    });

    classificationChart = new Chart($("classificationChart"), {
        type: "bar",
        data: {
            labels: ["Accuracy", "Macro Precision", "Macro Recall", "Macro F1"],
            datasets: [
                {
                    label: "LSTM",
                    data: [
                        lstm.risk_classification.accuracy,
                        lstm.risk_classification.precision_macro,
                        lstm.risk_classification.recall_macro,
                        lstm.risk_classification.f1_macro
                    ],
                    backgroundColor: "#6c9cff",
                    borderRadius: 4
                },
                {
                    label: "GRU",
                    data: [
                        gru.risk_classification.accuracy,
                        gru.risk_classification.precision_macro,
                        gru.risk_classification.recall_macro,
                        gru.risk_classification.f1_macro
                    ],
                    backgroundColor: "#36d6a0",
                    borderRadius: 4
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { position: "bottom" } },
            scales: {
                x: { grid: { display: false } },
                y: { beginAtZero: true, max: 1 }
            }
        }
    });

    renderConfusionMatrix();
}

function renderConfusionMatrix() {
    if (!metricsData) return;

    const model = $("matrix-model").value;
    const matrix = metricsData[model].test.risk_classification.confusion_matrix;
    const labels = ["Low", "Medium", "High"];

    let html = '<div class="matrix-grid"><div class="matrix-cell header">Aktual / Prediksi</div>';
    labels.forEach(label => {
        html += `<div class="matrix-cell header">${label}</div>`;
    });

    matrix.forEach((row, i) => {
        html += `<div class="matrix-cell row-label">${labels[i]}</div>`;
        row.forEach((value, j) => {
            html += `<div class="matrix-cell ${i === j ? "diagonal" : ""}">${Number(value).toLocaleString("id-ID")}</div>`;
        });
    });

    html += "</div>";
    $("confusion-matrix").innerHTML = html;
}

async function loadMetrics() {
    metricsData = await fetchJSON("/api/models/metrics");
    renderModelCharts(metricsData);
}

function riskClass(risk) {
    const value = String(risk || "").toLowerCase();
    if (value.includes("tinggi") || value.includes("high")) return "high";
    if (value.includes("sedang") || value.includes("medium")) return "medium";
    return "";
}

async function runPrediction() {
    const ticker = $("ticker-select").value;
    if (!ticker) {
        setMessage($("prediction-message"), "Silakan pilih kode saham terlebih dahulu.", "error");
        return;
    }

    const button = $("predict-btn");
    button.disabled = true;
    button.textContent = "Memproses...";
    $("prediction-result").classList.add("hidden");
    setMessage($("prediction-message"), "Model sedang menganalisis data saham...");

    try {
        const body = new FormData();
        body.append("ticker", ticker);

        const result = await fetchJSON("/api/predict", {
            method: "POST",
            body
        });

        $("result-ticker").textContent = result.ticker;
        $("result-date").textContent = result.as_of_date;
        $("result-price").textContent = `Rp ${Number(result.latest_close).toLocaleString("id-ID")}`;
        $("result-historical").textContent = formatNumber(result.latest_historical_volatility);
        $("result-risk").textContent = result.predictions.lstm.risk;
        $("result-risk").className = `risk-pill ${riskClass(result.predictions.lstm.risk)}`;

        $("lstm-value").textContent = formatNumber(result.predictions.lstm.volatility);
        $("gru-value").textContent = formatNumber(result.predictions.gru.volatility);
        $("lstm-risk").textContent = `Risiko ${result.predictions.lstm.risk}`;
        $("gru-risk").textContent = `Risiko ${result.predictions.gru.risk}`;

        $("prediction-result").classList.remove("hidden");
        setMessage($("prediction-message"), "Analisis berhasil diselesaikan.", "success");
    } catch (error) {
        setMessage($("prediction-message"), error.message, "error");
    } finally {
        button.disabled = false;
        button.innerHTML = 'Analisis <span>→</span>';
    }
}

async function processFilter(event) {
    event.preventDefault();

    const stock = $("stock-file").files[0];
    const des = $("des-file").files[0];
    const period = $("des-period").value.trim();

    if (!stock || !des || !period) {
        setMessage($("filter-message"), "Lengkapi seluruh input terlebih dahulu.", "error");
        return;
    }

    const button = $("filter-btn");
    button.disabled = true;
    button.textContent = "Memproses file...";
    setMessage($("filter-message"), "Dataset sedang disaring berdasarkan dokumen DES.");

    try {
        const body = new FormData();
        body.append("stock_csv", stock);
        body.append("des_excel", des);
        body.append("des_period", period);

        const response = await fetch("/api/data/filter", {
            method: "POST",
            body
        });

        if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            throw new Error(error.detail || `HTTP ${response.status}`);
        }

        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `hasil-filter-${period.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.zip`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);

        setMessage($("filter-message"), "Penyaringan berhasil. File ZIP hasil proses telah diunduh.", "success");
    } catch (error) {
        setMessage($("filter-message"), error.message, "error");
    } finally {
        button.disabled = false;
        button.textContent = "Proses Penyaringan →";
    }
}

async function initializeDashboard() {
    chartDefaults();

    try {
        await fetchJSON("/health");
        $("api-status").textContent = "API Connected";
    } catch (error) {
        $("api-status").textContent = "API Offline";
        $("api-status").style.color = "#fb7185";
    }

    try {
        await Promise.all([loadStocks(), loadMetrics()]);
    } catch (error) {
        console.error(error);
        setMessage($("prediction-message"), `Gagal memuat data dashboard: ${error.message}`, "error");
    }
}

$("predict-btn").addEventListener("click", runPrediction);
$("matrix-model").addEventListener("change", renderConfusionMatrix);
$("filter-form").addEventListener("submit", processFilter);

initializeDashboard();
