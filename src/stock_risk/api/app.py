"""FastAPI endpoints for Shariah stock volatility forecasting."""
from __future__ import annotations

import re
import tempfile
import zipfile
from functools import lru_cache
from io import BytesIO
from pathlib import Path

import pandas as pd
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from scripts.filter_des import run_filter
from src.stock_risk.inference.predictor import load_artifacts, predict_ticker


BASE_DIR = Path(__file__).resolve().parents[3]
DEFAULT_DATASET = (
    BASE_DIR / "data" / "interim"
    / "filtered-stock-features-des-periode-i-2026.csv"
)
METRICS_FILE = BASE_DIR / "models" / "trained" / "comparison_metrics.json"

app = FastAPI(
    title="Shariah Stock Risk API",
    description=(
        "API untuk penyaringan saham berdasarkan DES OJK "
        "dan prediksi volatilitas menggunakan LSTM dan GRU."
    ),
    version="0.2.0",
)

FRONTEND_DIR = BASE_DIR / "frontend"
app.mount(
    "/static",
    StaticFiles(directory=FRONTEND_DIR),
    name="static",
)


def safe_filename(value: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", value.strip().lower()).strip("-")
    return slug or "des-upload"


@lru_cache(maxsize=1)
def load_default_dataset() -> pd.DataFrame:
    """Load the project's prepared Shariah stock dataset once."""
    if not DEFAULT_DATASET.is_file():
        raise FileNotFoundError(
            f"Dataset default tidak ditemukan: {DEFAULT_DATASET}"
        )
    return pd.read_csv(DEFAULT_DATASET)


def get_prediction_data(uploaded_frame: pd.DataFrame | None) -> pd.DataFrame:
    if uploaded_frame is not None:
        return uploaded_frame
    return load_default_dataset()


@app.get("/")
def root():
    """Serve the dashboard homepage."""
    return FileResponse(FRONTEND_DIR / "index.html")


@app.get("/health")
def health():
    return {"status": "ok", "service": "shariah-stock-risk-api"}


@app.get("/api/stocks")
def get_stocks():
    """Return available ticker symbols from the default dataset."""
    try:
        frame = load_default_dataset()
        tickers = sorted(
            frame["ticker"].dropna().astype(str).str.strip().str.upper().unique().tolist()
        )
        latest_date = pd.to_datetime(frame["date"], errors="coerce").max()

        return {
            "total_tickers": len(tickers),
            "latest_data_date": (
                latest_date.strftime("%Y-%m-%d")
                if pd.notna(latest_date) else None
            ),
            "tickers": tickers,
        }
    except (FileNotFoundError, KeyError) as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/models/metrics")
def get_model_metrics():
    """Return saved LSTM and GRU evaluation results."""
    if not METRICS_FILE.is_file():
        raise HTTPException(
            status_code=404,
            detail="File perbandingan metrik model belum ditemukan.",
        )

    import json

    return json.loads(METRICS_FILE.read_text(encoding="utf-8"))


@app.post("/api/predict")
async def predict_stock(
    ticker: str = Form(..., description="Kode saham, misalnya BBCA atau TLKM"),
    stock_csv: UploadFile | None = File(
        default=None,
        description="CSV saham opsional. Kosongkan untuk memakai dataset bawaan.",
    ),
):
    """Forecast five-trading-day volatility for one ticker."""
    selected_ticker = ticker.strip().upper()
    if not selected_ticker:
        raise HTTPException(status_code=400, detail="Ticker tidak boleh kosong.")

    uploaded_frame = None

    if stock_csv is not None:
        if (
            not stock_csv.filename
            or Path(stock_csv.filename).suffix.lower() != ".csv"
        ):
            raise HTTPException(
                status_code=400,
                detail="File dataset harus berformat .csv.",
            )

        content = await stock_csv.read()
        if not content:
            raise HTTPException(status_code=400, detail="File CSV kosong.")

        try:
            uploaded_frame = pd.read_csv(BytesIO(content))
        except Exception as exc:
            raise HTTPException(
                status_code=422,
                detail=f"Gagal membaca CSV: {exc}",
            ) from exc

    try:
        frame = get_prediction_data(uploaded_frame)
        artifacts = load_artifacts()
        result = predict_ticker(frame, selected_ticker, artifacts)
        result["data_source"] = (
            "uploaded_csv" if uploaded_frame is not None else "project_dataset"
        )
        return result

    except (ValueError, FileNotFoundError, KeyError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Gagal menjalankan prediksi: {exc}",
        ) from exc


@app.post("/api/data/filter")
async def filter_uploaded_data(
    stock_csv: UploadFile = File(
        ..., description="Dataset saham mentah berformat CSV"
    ),
    des_excel: UploadFile = File(
        ..., description="Dokumen DES OJK berformat XLSX/XLS"
    ),
    des_period: str = Form(
        ..., description="Label periode dokumen DES, misalnya DES Periode II 2026"
    ),
):
    """Filter uploaded CSV and return filtered data plus audit files in a ZIP."""
    if (
        not stock_csv.filename
        or Path(stock_csv.filename).suffix.lower() != ".csv"
    ):
        raise HTTPException(
            status_code=400,
            detail="File dataset harus berformat .csv.",
        )

    if (
        not des_excel.filename
        or Path(des_excel.filename).suffix.lower() not in {".xlsx", ".xls"}
    ):
        raise HTTPException(
            status_code=400,
            detail="Dokumen DES harus berformat .xlsx atau .xls.",
        )

    prefix = safe_filename(des_period)

    with tempfile.TemporaryDirectory(prefix="des_filter_") as temp:
        root = Path(temp)
        input_csv = root / "uploaded-stock-data.csv"
        input_des = root / "uploaded-des.xlsx"
        output_dir = root / "processed"
        report_dir = root / "reports"

        input_csv.write_bytes(await stock_csv.read())
        input_des.write_bytes(await des_excel.read())

        try:
            run_filter(
                csv_path=input_csv,
                des_path=input_des,
                output_dir=output_dir,
                report_dir=report_dir,
                des_label=des_period,
                output_prefix=prefix,
            )
        except (ValueError, FileNotFoundError, KeyError) as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(
                status_code=500,
                detail=f"Gagal memproses file: {exc}",
            ) from exc

        archive = BytesIO()
        files = [
            output_dir / f"filtered-stock-features-{prefix}.csv",
            report_dir / f"{prefix}-matched-tickers.csv",
            report_dir / f"{prefix}-unmatched-tickers.csv",
            report_dir / f"{prefix}-filter-report.json",
        ]

        with zipfile.ZipFile(
            archive, "w", compression=zipfile.ZIP_DEFLATED
        ) as zipped:
            for path in files:
                zipped.write(path, arcname=path.name)

        archive.seek(0)

    headers = {
        "Content-Disposition": f'attachment; filename="hasil-filter-{prefix}.zip"'
    }
    return StreamingResponse(
        archive,
        media_type="application/zip",
        headers=headers,
    )
