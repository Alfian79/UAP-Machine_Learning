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
from urllib.parse import quote
from uuid import uuid4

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


WORKSPACE_CACHE_DIR = BASE_DIR / "data" / "workspace-cache"
STORAGE_BUCKET = "equitylens-workspaces"
MAX_UPLOAD_BYTES = 50 * 1024 * 1024


def supabase_user_request(path: str, token: str, method: str = "GET", payload: Any = None,
                          body: bytes | None = None, content_type: str | None = None,
                          prefer: str | None = None) -> Any:
    """Call Supabase Data API or Storage using the current user's JWT and RLS."""
    if not SUPABASE_URL or not SUPABASE_PUBLISHABLE_KEY:
        raise HTTPException(status_code=503, detail="Supabase belum dikonfigurasi.")
    headers = {"apikey": SUPABASE_PUBLISHABLE_KEY, "Authorization": f"Bearer {token}"}
    data = body
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    elif content_type:
        headers["Content-Type"] = content_type
    if prefer:
        headers["Prefer"] = prefer
    request = urllib.request.Request(SUPABASE_URL + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=90) as response:
            raw = response.read()
            if not raw:
                return None
            if "application/json" in response.headers.get("Content-Type", ""):
                return json.loads(raw.decode("utf-8"))
            return raw
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        try:
            detail = json.loads(detail).get("message") or json.loads(detail).get("error") or detail
        except (ValueError, AttributeError):
            pass
        raise HTTPException(status_code=exc.code, detail=f"Supabase menolak operasi: {detail[:700]}") from exc
    except (urllib.error.URLError, TimeoutError) as exc:
        raise HTTPException(status_code=502, detail="Tidak dapat menghubungi layanan Supabase.") from exc


def get_user_token(authorization: str | None) -> str:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Sesi login diperlukan.")
    return authorization.split(" ", 1)[1].strip()


def get_user_workspace(user: dict[str, Any], token: str) -> dict[str, Any]:
    rows = supabase_user_request(
        "/rest/v1/workspaces?select=id,name,owner_id&order=created_at.asc&limit=1", token
    ) or []
    if rows:
        return rows[0]
    created = supabase_user_request(
        "/rest/v1/workspaces", token, method="POST",
        payload={"owner_id": user["id"], "name": "Workspace Utama"},
        prefer="return=representation",
    ) or []
    if not created:
        raise HTTPException(status_code=500, detail="Workspace pribadi belum dapat dibuat.")
    return created[0]


def _workspace_record(workspace_id: str, token: str) -> dict[str, Any] | None:
    rows = supabase_user_request(
        f"/rest/v1/workspace_datasets?workspace_id=eq.{quote(workspace_id)}&is_active=eq.true&select=*&limit=1",
        token,
    ) or []
    return rows[0] if rows else None


def _storage_object(path: str, token: str) -> bytes:
    safe_path = quote(path, safe="/")
    result = supabase_user_request(
        f"/storage/v1/object/{STORAGE_BUCKET}/{safe_path}", token
    )
    if not isinstance(result, bytes):
        raise HTTPException(status_code=502, detail="Supabase Storage mengembalikan file yang tidak valid.")
    return result


def _upload_storage_object(path: str, content: bytes, mime: str, token: str) -> None:
    safe_path = quote(path, safe="/")
    supabase_user_request(
        f"/storage/v1/object/{STORAGE_BUCKET}/{safe_path}", token,
        method="POST", body=content, content_type=mime, prefer="resolution=overwrite",
    )


def get_workspace_dataset_context(user: dict[str, Any], token: str) -> tuple[pd.DataFrame, dict[str, Any], dict[str, Any] | None, dict[str, Any]]:
    workspace = get_user_workspace(user, token)
    record = _workspace_record(workspace["id"], token)
    if not record:
        if not DEFAULT_DATASET.is_file():
            raise HTTPException(status_code=500, detail="Dataset dasar proyek tidak ditemukan.")
        frame = pd.read_csv(DEFAULT_DATASET)
        latest = pd.to_datetime(frame["date"], errors="coerce").max()
        metadata = {
            "dataset_name": "Dataset awal proyek",
            "des_period_label": "DES Periode I 2026 (dataset awal)",
            "source_type": "project_baseline",
            "rows": int(len(frame)),
            "total_tickers": int(frame["ticker"].nunique()),
            "latest_data_date": latest.strftime("%Y-%m-%d") if pd.notna(latest) else None,
            "note": "Dataset awal bersama bersifat read-only. Dataset yang diunggah disimpan terpisah pada workspace pribadi.",
        }
        return frame, metadata, None, workspace

    cache_dir = WORKSPACE_CACHE_DIR / workspace["id"]
    cache_dir.mkdir(parents=True, exist_ok=True)
    cache_file = cache_dir / f"{record['id']}.csv"
    if not cache_file.is_file():
        content = _storage_object(record["stock_object_path"], token)
        temp_file = cache_file.with_suffix(".csv.tmp")
        temp_file.write_bytes(content)
        os.replace(temp_file, cache_file)
    frame = pd.read_csv(cache_file)
    metadata = {
        **(record.get("metadata") or {}),
        "dataset_name": record.get("dataset_name"),
        "des_period_label": record.get("des_period_label"),
        "source_type": "workspace_upload",
        "rows": int(record.get("row_count") or len(frame)),
        "total_tickers": int(record.get("ticker_count") or frame["ticker"].nunique()),
        "latest_data_date": record.get("latest_data_date"),
        "dataset_id": record["id"],
        "activated_at": record.get("created_at"),
    }
    return frame, metadata, record, workspace


def get_workspace_report(record: dict[str, Any] | None, token: str) -> dict[str, Any]:
    if not record:
        return {"message": "Dataset awal proyek belum memiliki laporan filter DES."}
    report_path = (record.get("metadata") or {}).get("report_object_path")
    if not report_path:
        return {"message": "Laporan filter untuk dataset ini tidak tersedia."}
    return json.loads(_storage_object(report_path, token).decode("utf-8"))


def store_workspace_dataset(
    user: dict[str, Any], token: str, filtered_path: Path, raw_stock: bytes, des_file: bytes,
    des_extension: str, metadata: dict[str, Any], report: dict[str, Any],
) -> dict[str, Any]:
    workspace = get_user_workspace(user, token)
    dataset_id = str(uuid4())
    base = f"{workspace['id']}/{dataset_id}"
    filtered_object = f"{base}/filtered-stock-features.csv"
    raw_object = f"{base}/source-stock-data.csv"
    des_object = f"{base}/source-des{des_extension}"
    report_object = f"{base}/filter-report.json"

    # Upload every object before changing the active pointer. A failed upload leaves the old dataset active.
    _upload_storage_object(filtered_object, filtered_path.read_bytes(), "text/csv", token)
    _upload_storage_object(raw_object, raw_stock, "text/csv", token)
    des_mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" if des_extension == ".xlsx" else "application/vnd.ms-excel"
    _upload_storage_object(des_object, des_file, des_mime, token)
    _upload_storage_object(report_object, json.dumps(report, ensure_ascii=False).encode("utf-8"), "application/json", token)

    previous = _workspace_record(workspace["id"], token)
    if previous:
        supabase_user_request(
            f"/rest/v1/workspace_datasets?id=eq.{quote(previous['id'])}",
            token, method="PATCH", payload={"is_active": False}, prefer="return=minimal",
        )
    record_metadata = {
        **metadata,
        "raw_stock_object_path": raw_object,
        "report_object_path": report_object,
        "source_stock_file": metadata.get("source_stock_file"),
        "source_des_file": metadata.get("source_des_file"),
    }
    try:
        inserted = supabase_user_request(
            "/rest/v1/workspace_datasets", token, method="POST",
            payload={
                "id": dataset_id, "workspace_id": workspace["id"], "uploaded_by": user["id"],
                "dataset_name": metadata["dataset_name"], "des_period_label": metadata["des_period_label"],
                "stock_object_path": filtered_object, "des_object_path": des_object, "is_active": True,
                "row_count": metadata["rows"], "ticker_count": metadata["total_tickers"],
                "latest_data_date": metadata["latest_data_date"], "metadata": record_metadata,
            },
            prefer="return=representation",
        ) or []
        if not inserted:
            raise HTTPException(status_code=500, detail="Metadata dataset tidak berhasil disimpan.")
        return {**record_metadata, "dataset_id": dataset_id, "workspace_id": workspace["id"]}
    except Exception:
        if previous:
            supabase_user_request(
                f"/rest/v1/workspace_datasets?id=eq.{quote(previous['id'])}",
                token, method="PATCH", payload={"is_active": True}, prefer="return=minimal",
            )
        raise


def _workspace_file_response(frame: pd.DataFrame, filename: str) -> FileResponse:
    raise RuntimeError("Gunakan cache file workspace untuk mengunduh dataset.")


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


@app.get("/api/workspace/current")
def get_current_workspace(user: dict[str, Any] = Depends(require_supabase_user), authorization: str | None = Header(default=None)):
    token = get_user_token(authorization)
    workspace = get_user_workspace(user, token)
    return {"id": workspace["id"], "name": workspace.get("name", "Workspace Utama")}


@app.get("/api/data/active")
def get_active_dataset(user: dict[str, Any] = Depends(require_supabase_user), authorization: str | None = Header(default=None)):
    token = get_user_token(authorization)
    frame, metadata, _record, workspace = get_workspace_dataset_context(user, token)
    return {**metadata, "rows": int(len(frame)), "total_tickers": int(frame["ticker"].nunique()), "active": True, "workspace_id": workspace["id"]}


@app.get("/api/data/report")
def get_active_report(user: dict[str, Any] = Depends(require_supabase_user), authorization: str | None = Header(default=None)):
    token = get_user_token(authorization)
    _frame, _metadata, record, _workspace = get_workspace_dataset_context(user, token)
    return get_workspace_report(record, token)


@app.get("/api/data/download")
def download_active_dataset(user: dict[str, Any] = Depends(require_supabase_user), authorization: str | None = Header(default=None)):
    token = get_user_token(authorization)
    frame, _metadata, record, workspace = get_workspace_dataset_context(user, token)
    if record:
        path = WORKSPACE_CACHE_DIR / workspace["id"] / f"{record['id']}.csv"
    else:
        path = DEFAULT_DATASET
    return FileResponse(path, media_type="text/csv", filename="active-stock-features.csv")


@app.get("/api/stocks")
def get_stocks(user: dict[str, Any] = Depends(require_supabase_user), authorization: str | None = Header(default=None)):
    frame, metadata, _record, _workspace = get_workspace_dataset_context(user, get_user_token(authorization))
    tickers = sorted(frame["ticker"].dropna().astype(str).str.strip().str.upper().unique().tolist())
    latest_date = pd.to_datetime(frame["date"], errors="coerce").max()
    return {
        "total_tickers": len(tickers), "total_rows": int(len(frame)),
        "latest_data_date": latest_date.strftime("%Y-%m-%d") if pd.notna(latest_date) else None,
        "dataset": metadata, "tickers": tickers,
    }


@app.get("/api/stocks/{ticker}/history")
def get_stock_history(ticker: str, limit: int = 180, user: dict[str, Any] = Depends(require_supabase_user), authorization: str | None = Header(default=None)):
    selected = ticker.strip().upper()
    if not re.fullmatch(r"[A-Z0-9]{2,6}", selected):
        raise HTTPException(status_code=400, detail="Format kode saham tidak valid.")
    frame, _metadata, _record, _workspace = get_workspace_dataset_context(user, get_user_token(authorization))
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
def get_market_overview(user: dict[str, Any] = Depends(require_supabase_user), authorization: str | None = Header(default=None)):
    frame, _metadata, _record, _workspace = get_workspace_dataset_context(user, get_user_token(authorization))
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
    user: dict[str, Any] = Depends(require_supabase_user),
    authorization: str | None = Header(default=None),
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
            frame, active_metadata, _record, _workspace = get_workspace_dataset_context(user, get_user_token(authorization))
            source = "workspace_active_dataset"
        artifacts = load_artifacts()
        result = predict_ticker(frame, selected_ticker, artifacts)
        result["data_source"] = source
        result["dataset"] = active_metadata if source == "workspace_active_dataset" else {"dataset_name": stock_csv.filename}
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
    user: dict[str, Any] = Depends(require_supabase_user),
    authorization: str | None = Header(default=None),
):
    if not stock_csv.filename or Path(stock_csv.filename).suffix.lower() != ".csv":
        raise HTTPException(status_code=400, detail="Dataset saham harus berformat .csv.")
    if not des_excel.filename or Path(des_excel.filename).suffix.lower() not in {".xlsx", ".xls"}:
        raise HTTPException(status_code=400, detail="Dokumen DES harus berformat .xlsx atau .xls.")
    if not des_period.strip():
        raise HTTPException(status_code=400, detail="Label periode DES tidak boleh kosong.")

    raw_stock_bytes = await stock_csv.read()
    des_bytes = await des_excel.read()
    if len(raw_stock_bytes) > MAX_UPLOAD_BYTES or len(des_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Ukuran setiap file maksimal 50 MB.")
    if not raw_stock_bytes or not des_bytes:
        raise HTTPException(status_code=400, detail="Salah satu file yang diunggah kosong.")
    prefix = safe_filename(des_period)
    with tempfile.TemporaryDirectory(prefix="des_filter_") as temp:
        root = Path(temp)
        input_csv = root / "uploaded-stock-data.csv"
        input_des = root / f"uploaded-des{Path(des_excel.filename).suffix.lower()}"
        output_dir = root / "processed"
        report_dir = root / "reports"
        input_csv.write_bytes(raw_stock_bytes)
        input_des.write_bytes(des_bytes)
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
            stored = store_workspace_dataset(
                user=user,
                token=get_user_token(authorization),
                filtered_path=filtered_path,
                raw_stock=raw_stock_bytes,
                des_file=des_bytes,
                des_extension=Path(des_excel.filename).suffix.lower(),
                metadata=metadata,
                report=report,
            )
            return {
                "success": True,
                "message": "Dataset berhasil disimpan pada workspace akun ini dan diaktifkan.",
                "dataset": {**metadata, **stored},
                "filter_report": report,
                "download_url": "/api/data/download",
            }
        except (ValueError, FileNotFoundError, KeyError) as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"Gagal memproses file: {exc}") from exc
