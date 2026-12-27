"""FastAPI endpoints for the Shariah Stock Analytics dashboard.

Uploaded DES-filtered data becomes the active dashboard dataset. The original
project dataset is kept as a fallback and is never overwritten.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import tempfile
import threading
import urllib.error
import urllib.request
from datetime import datetime, timezone
from functools import lru_cache
from io import BytesIO
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from fastapi import FastAPI, File, Form, HTTPException, UploadFile, Header, Depends
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from scripts.filter_des import run_filter
from src.stock_risk.inference.predictor import (
    REQUIRED_COLUMNS,
    load_artifacts,
    predict_ticker,
)

BASE_DIR = Path(__file__).resolve().parents[3]
DEFAULT_DATASET = BASE_DIR / "data" / "interim" / "filtered-stock-features-des-periode-i-2026.csv"
ACTIVE_DIR = BASE_DIR / "data" / "active"
ACTIVE_DATASET = ACTIVE_DIR / "active-stock-features.csv"
ACTIVE_METADATA = ACTIVE_DIR / "active-dataset-metadata.json"
ACTIVE_REPORT = ACTIVE_DIR / "active-filter-report.json"
METRICS_FILE = BASE_DIR / "models" / "trained" / "comparison_metrics.json"
FRONTEND_DIR = BASE_DIR / "frontend"
DATA_LOCK = threading.RLock()

app = FastAPI(
    title="Shariah Stock Risk API",
    description="Penyaringan DES dan analisis risiko volatilitas saham menggunakan LSTM dan GRU.",
    version="0.3.0",
)
app.mount("/static", StaticFiles(directory=FRONTEND_DIR), name="static")

def load_local_env() -> None:
    """Load simple KEY=VALUE entries from the project .env without extra dependencies."""
    env_path = BASE_DIR / ".env"
    if not env_path.is_file():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


load_local_env()
SUPABASE_URL = os.getenv("SUPABASE_URL", "").rstrip("/")
SUPABASE_PUBLISHABLE_KEY = os.getenv("SUPABASE_PUBLISHABLE_KEY", "")


def require_supabase_user(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    """Validate the bearer token against Supabase Auth; never trust browser-supplied user IDs."""
    if not SUPABASE_URL or not SUPABASE_PUBLISHABLE_KEY:
        raise HTTPException(status_code=503, detail="Supabase belum dikonfigurasi pada server.")
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Silakan login untuk melanjutkan.")
    token = authorization.split(" ", 1)[1].strip()
    request = urllib.request.Request(
        f"{SUPABASE_URL}/auth/v1/user",
        headers={"apikey": SUPABASE_PUBLISHABLE_KEY, "Authorization": f"Bearer {token}"},
        method="GET",
    )
    try:
        with urllib.request.urlopen(request, timeout=12) as response:
            user = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise HTTPException(status_code=401, detail="Sesi login tidak valid atau sudah kedaluwarsa.") from exc
    except (urllib.error.URLError, TimeoutError) as exc:
        raise HTTPException(status_code=502, detail="Tidak dapat memverifikasi sesi ke Supabase.") from exc
    if not isinstance(user, dict) or not user.get("id"):
        raise HTTPException(status_code=401, detail="Identitas pengguna tidak dapat diverifikasi.")
    return user





def safe_filename(value: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", value.strip().lower()).strip("-")
    return slug or "des-upload"


def _write_json_atomic(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp_path = path.with_suffix(path.suffix + ".tmp")
    temp_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(temp_path, path)


def ensure_active_dataset() -> None:
    """Initialize the active workspace from the committed baseline once."""
    with DATA_LOCK:
        if ACTIVE_DATASET.is_file():
            return
        if not DEFAULT_DATASET.is_file():
            raise FileNotFoundError(f"Dataset awal tidak ditemukan: {DEFAULT_DATASET}")
        ACTIVE_DIR.mkdir(parents=True, exist_ok=True)
        temp_path = ACTIVE_DATASET.with_suffix(".csv.tmp")
        shutil.copyfile(DEFAULT_DATASET, temp_path)
        os.replace(temp_path, ACTIVE_DATASET)
        frame = pd.read_csv(ACTIVE_DATASET, usecols=["date", "ticker"])
        latest = pd.to_datetime(frame["date"], errors="coerce").max()
        metadata = {
            "dataset_name": "Dataset awal proyek",
            "des_period_label": "DES Periode I 2026 (dataset awal)",
            "source_type": "project_baseline",
            "activated_at": datetime.now(timezone.utc).isoformat(),
            "rows": int(len(frame)),
            "total_tickers": int(frame["ticker"].nunique()),
            "latest_data_date": latest.strftime("%Y-%m-%d") if pd.notna(latest) else None,
            "source_stock_file": DEFAULT_DATASET.name,
            "note": "Dataset awal proyek. Unggah CSV dan DES baru untuk menggantinya pada workspace aktif.",
        }
        _write_json_atomic(ACTIVE_METADATA, metadata)


@lru_cache(maxsize=2)
def _read_dataset_cached(path_string: str, modified_ns: int, file_size: int) -> pd.DataFrame:
    del modified_ns, file_size
    return pd.read_csv(path_string)


def load_active_dataset() -> pd.DataFrame:
    ensure_active_dataset()
    stat = ACTIVE_DATASET.stat()
    return _read_dataset_cached(str(ACTIVE_DATASET), stat.st_mtime_ns, stat.st_size).copy()


def load_active_metadata() -> dict[str, Any]:
    ensure_active_dataset()
    if not ACTIVE_METADATA.is_file():
        return {}
    return json.loads(ACTIVE_METADATA.read_text(encoding="utf-8"))


def activate_dataset(csv_path: Path, metadata: dict[str, Any], report: dict[str, Any]) -> None:
    """Atomically switch the active dataset only after validation succeeds."""
    ACTIVE_DIR.mkdir(parents=True, exist_ok=True)
    temp_path = ACTIVE_DIR / "active-stock-features.csv.tmp"
    shutil.copyfile(csv_path, temp_path)
    os.replace(temp_path, ACTIVE_DATASET)
    _write_json_atomic(ACTIVE_METADATA, metadata)
    _write_json_atomic(ACTIVE_REPORT, report)
    _read_dataset_cached.cache_clear()


def json_number(value: Any) -> float | None:
    if pd.isna(value):
        return None
    number = float(value)
    return number if np.isfinite(number) else None


def json_date(value: Any) -> str | None:
    parsed = pd.to_datetime(value, errors="coerce")
    return parsed.strftime("%Y-%m-%d") if pd.notna(parsed) else None


@app.get("/")
def root():
    return FileResponse(FRONTEND_DIR / "index.html")


@app.get("/api/config")
def get_public_config():
    return {"configured": bool(SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY), "url": SUPABASE_URL, "publishable_key": SUPABASE_PUBLISHABLE_KEY}


@app.get("/api/me")
def get_current_profile(user: dict[str, Any] = Depends(require_supabase_user)):
    return {"id": user["id"], "email": user.get("email"), "metadata": user.get("user_metadata", {}), "app_metadata": user.get("app_metadata", {})}


@app.get("/health")
def health():
    return {"status": "ok", "service": "shariah-stock-risk-api"}


@app.get("/api/data/active")
def get_active_dataset():
    try:
        metadata = load_active_metadata()
        frame = load_active_dataset()
        return {
            **metadata,
            "rows": int(len(frame)),
            "total_tickers": int(frame["ticker"].nunique()),
            "active": True,
        }
    except (FileNotFoundError, KeyError, ValueError) as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/data/report")
def get_active_report():
    ensure_active_dataset()
    if not ACTIVE_REPORT.is_file():
        return {"message": "Belum ada laporan filter DES pada sesi ini."}
    return json.loads(ACTIVE_REPORT.read_text(encoding="utf-8"))


@app.get("/api/data/download")
def download_active_dataset():
    ensure_active_dataset()
    return FileResponse(
        ACTIVE_DATASET,
        media_type="text/csv",
        filename="active-stock-features.csv",
    )


@app.get("/api/stocks")
def get_stocks():
    try:
        frame = load_active_dataset()
        tickers = sorted(frame["ticker"].dropna().astype(str).str.strip().str.upper().unique().tolist())
        latest_date = pd.to_datetime(frame["date"], errors="coerce").max()
        return {
            "total_tickers": len(tickers),
            "total_rows": int(len(frame)),
            "latest_data_date": latest_date.strftime("%Y-%m-%d") if pd.notna(latest_date) else None,
            "dataset": load_active_metadata(),
            "tickers": tickers,
        }
    except (FileNotFoundError, KeyError) as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/stocks/{ticker}/history")
def get_stock_history(ticker: str, limit: int = 180):
    selected = ticker.strip().upper()
    if not re.fullmatch(r"[A-Z0-9]{2,6}", selected):
        raise HTTPException(status_code=400, detail="Format kode saham tidak valid.")
    frame = load_active_dataset()
    data = frame[frame["ticker"].astype(str).str.strip().str.upper() == selected].copy()
    if data.empty:
        raise HTTPException(status_code=404, detail=f"Kode saham {selected} tidak ditemukan dalam dataset aktif.")
    data["date"] = pd.to_datetime(data["date"], errors="coerce")
    data = data.dropna(subset=["date"]).sort_values("date").tail(max(30, min(limit, 500)))
    columns = ["close", "volume", "vol_20d", "rsi_14", "sma_20", "sma_50", "sma_200", "ret_1d"]
    for column in columns:
        if column not in data:
            data[column] = np.nan
        data[column] = pd.to_numeric(data[column], errors="coerce")
    records = []
    for _, row in data.iterrows():
        records.append({
            "date": row["date"].strftime("%Y-%m-%d"),
            **{column: json_number(row[column]) for column in columns},
        })
    latest = data.iloc[-1]
    return {
        "ticker": selected,
        "records": records,
        "summary": {
            "observations": int(len(data)),
            "first_date": records[0]["date"] if records else None,
            "latest_date": records[-1]["date"] if records else None,
            "latest_close": json_number(latest["close"]),
            "latest_volume": json_number(latest["volume"]),
            "volatility_20d": json_number(latest["vol_20d"]),
            "rsi_14": json_number(latest["rsi_14"]),
            "return_1d": json_number(latest["ret_1d"]),
            "sma_20": json_number(latest["sma_20"]),
            "sma_50": json_number(latest["sma_50"]),
            "sma_200": json_number(latest["sma_200"]),
        },
    }


@app.get("/api/market/overview")
def get_market_overview():
    frame = load_active_dataset()
    data = frame.copy()
    data["date"] = pd.to_datetime(data["date"], errors="coerce")
    data["ticker"] = data["ticker"].astype(str).str.strip().str.upper()
    data["vol_20d"] = pd.to_numeric(data.get("vol_20d"), errors="coerce")
    latest = (
        data.dropna(subset=["date"])
        .sort_values("date")
        .groupby("ticker", as_index=False)
        .tail(1)
        .dropna(subset=["vol_20d"])
    )
    report_path = BASE_DIR / "data" / "processed" / "preprocessing-report.json"
    thresholds = {"low_upper": 0.24155668, "medium_upper": 0.41610334}
    if report_path.is_file():
        try:
            thresholds.update(json.loads(report_path.read_text(encoding="utf-8")).get("risk_thresholds", {}))
        except (ValueError, OSError):
            pass
    def label(value: float) -> str:
        if value <= float(thresholds["low_upper"]):
            return "Rendah"
        if value <= float(thresholds["medium_upper"]):
            return "Sedang"
        return "Tinggi"
    latest["risk_label"] = latest["vol_20d"].map(label)
    top = latest.nlargest(10, "vol_20d")
    return {
        "total_tickers": int(data["ticker"].nunique()),
        "total_rows": int(len(data)),
        "latest_date": json_date(data["date"].max()),
        "median_volatility": json_number(latest["vol_20d"].median()),
        "mean_volatility": json_number(latest["vol_20d"].mean()),
        "risk_distribution": latest["risk_label"].value_counts().reindex(["Rendah", "Sedang", "Tinggi"], fill_value=0).to_dict(),
        "top_volatility": [
            {"ticker": str(row["ticker"]), "volatility": json_number(row["vol_20d"]), "date": json_date(row["date"])}
            for _, row in top.iterrows()
        ],
        "thresholds": thresholds,
        "interpretation": "Klasifikasi pada ringkasan ini menggunakan volatilitas historis 20 hari terakhir per ticker, bukan hasil prediksi model.",
    }


@app.get("/api/models/metrics")
def get_model_metrics():
    if not METRICS_FILE.is_file():
        raise HTTPException(status_code=404, detail="File metrik model belum ditemukan.")
    return json.loads(METRICS_FILE.read_text(encoding="utf-8"))


@app.post("/api/predict")
async def predict_stock(
    ticker: str = Form(..., description="Kode saham, misalnya BBCA atau TLKM"),
    stock_csv: UploadFile | None = File(default=None, description="CSV opsional untuk analisis sekali pakai."),
):
    selected_ticker = ticker.strip().upper()
    if not selected_ticker:
        raise HTTPException(status_code=400, detail="Ticker tidak boleh kosong.")
    try:
        if stock_csv is not None:
            if not stock_csv.filename or Path(stock_csv.filename).suffix.lower() != ".csv":
                raise HTTPException(status_code=400, detail="File dataset harus berformat .csv.")
            content = await stock_csv.read()
            if not content:
                raise HTTPException(status_code=400, detail="File CSV kosong.")
            frame = pd.read_csv(BytesIO(content))
            source = "uploaded_csv_one_time"
        else:
            frame = load_active_dataset()
            source = "active_dataset"
        artifacts = load_artifacts()
        result = predict_ticker(frame, selected_ticker, artifacts)
        result["data_source"] = source
        result["dataset"] = load_active_metadata() if source == "active_dataset" else {"dataset_name": stock_csv.filename}
        return result
    except HTTPException:
        raise
    except (ValueError, FileNotFoundError, KeyError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Gagal menjalankan prediksi: {exc}") from exc


@app.post("/api/data/filter")
async def filter_uploaded_data(
    stock_csv: UploadFile = File(..., description="Dataset saham mentah berformat CSV"),
    des_excel: UploadFile = File(..., description="Dokumen DES OJK berformat XLSX/XLS"),
    des_period: str = Form(..., description="Label periode dokumen DES"),
):
    if not stock_csv.filename or Path(stock_csv.filename).suffix.lower() != ".csv":
        raise HTTPException(status_code=400, detail="Dataset saham harus berformat .csv.")
    if not des_excel.filename or Path(des_excel.filename).suffix.lower() not in {".xlsx", ".xls"}:
        raise HTTPException(status_code=400, detail="Dokumen DES harus berformat .xlsx atau .xls.")
    if not des_period.strip():
        raise HTTPException(status_code=400, detail="Label periode DES tidak boleh kosong.")

    prefix = safe_filename(des_period)
    with tempfile.TemporaryDirectory(prefix="des_filter_") as temp:
        root = Path(temp)
        input_csv = root / "uploaded-stock-data.csv"
        input_des = root / f"uploaded-des{Path(des_excel.filename).suffix.lower()}"
        output_dir = root / "processed"
        report_dir = root / "reports"
        input_csv.write_bytes(await stock_csv.read())
        input_des.write_bytes(await des_excel.read())
        if input_csv.stat().st_size == 0 or input_des.stat().st_size == 0:
            raise HTTPException(status_code=400, detail="Salah satu file yang diunggah kosong.")
        try:
            report = run_filter(
                csv_path=input_csv,
                des_path=input_des,
                output_dir=output_dir,
                report_dir=report_dir,
                des_label=des_period.strip(),
                output_prefix=prefix,
            )
            filtered_path = output_dir / f"filtered-stock-features-{prefix}.csv"
            filtered = pd.read_csv(filtered_path)
            missing = sorted(set(REQUIRED_COLUMNS) - set(filtered.columns))
            if missing:
                raise ValueError(
                    "Dataset hasil filter belum kompatibel dengan model. Kolom yang belum tersedia: "
                    + ", ".join(missing)
                )
            if filtered.empty or filtered["ticker"].nunique() == 0:
                raise ValueError("Tidak ada saham yang cocok antara dataset dan dokumen DES.")
            latest_date = pd.to_datetime(filtered["date"], errors="coerce").max()
            metadata = {
                "dataset_name": f"Dataset {des_period.strip()}",
                "des_period_label": des_period.strip(),
                "source_type": "user_upload",
                "activated_at": datetime.now(timezone.utc).isoformat(),
                "source_stock_file": stock_csv.filename,
                "source_des_file": des_excel.filename,
                "rows": int(len(filtered)),
                "total_tickers": int(filtered["ticker"].nunique()),
                "latest_data_date": latest_date.strftime("%Y-%m-%d") if pd.notna(latest_date) else None,
                "matched_tickers": int(report["filter"]["matched_tickers"]),
                "unmatched_tickers": int(report["filter"]["unmatched_tickers"]),
                "note": "Dataset ini menjadi sumber aktif untuk daftar saham, grafik, dan prediksi dashboard. Model tetap memakai bobot hasil training yang tersedia; unggah data tidak melatih ulang model.",
                "historical_membership_warning": report["historical_membership_warning"],
            }
            activate_dataset(filtered_path, metadata, report)
            return {
                "success": True,
                "message": "Dataset berhasil difilter dan langsung diaktifkan pada dashboard.",
                "dataset": metadata,
                "filter_report": report,
                "download_url": "/api/data/download",
            }
        except (ValueError, FileNotFoundError, KeyError) as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"Gagal memproses file: {exc}") from exc
