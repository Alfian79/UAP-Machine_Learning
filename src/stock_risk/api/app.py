"""FastAPI endpoints for uploading raw stock data and an OJK DES workbook."""
from __future__ import annotations

import re
import tempfile
import zipfile
from io import BytesIO
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import StreamingResponse

from scripts.filter_des import run_filter

app = FastAPI(
    title="Shariah Stock Risk API",
    description="API untuk validasi dan penyaringan dataset saham berdasarkan dokumen DES OJK.",
    version="0.1.0",
)


def safe_filename(value: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", value.strip().lower()).strip("-")
    return slug or "des-upload"


@app.get("/health")
def health():
    return {"status": "ok", "service": "shariah-stock-risk-api"}


@app.post("/api/data/filter")
async def filter_uploaded_data(
    stock_csv: UploadFile = File(..., description="Dataset saham mentah berformat CSV"),
    des_excel: UploadFile = File(..., description="Dokumen DES OJK berformat XLSX/XLS"),
    des_period: str = Form(..., description="Label periode dokumen DES, misalnya DES Periode II 2026"),
):
    """Filter uploaded CSV and return filtered data plus audit files in a ZIP."""
    if not stock_csv.filename or Path(stock_csv.filename).suffix.lower() != ".csv":
        raise HTTPException(status_code=400, detail="File dataset harus berformat .csv.")
    if not des_excel.filename or Path(des_excel.filename).suffix.lower() not in {".xlsx", ".xls"}:
        raise HTTPException(status_code=400, detail="Dokumen DES harus berformat .xlsx atau .xls.")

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
            raise HTTPException(status_code=500, detail=f"Gagal memproses file: {exc}") from exc

        archive = BytesIO()
        files = [
            output_dir / f"filtered-stock-features-{prefix}.csv",
            report_dir / f"{prefix}-matched-tickers.csv",
            report_dir / f"{prefix}-unmatched-tickers.csv",
            report_dir / f"{prefix}-filter-report.json",
        ]
        with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as zipped:
            for path in files:
                zipped.write(path, arcname=path.name)
        archive.seek(0)

    headers = {"Content-Disposition": f'attachment; filename="hasil-filter-{prefix}.zip"'}
    return StreamingResponse(archive, media_type="application/zip", headers=headers)
