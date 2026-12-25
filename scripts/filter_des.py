"""
Filter IDX stock-feature data using stock codes from an uploaded OJK DES workbook.

The same function is used by the command-line script and the FastAPI upload endpoint.
The source CSV is never modified. A DES snapshot must not be treated as historical
membership for dates outside its effective period.
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Any

import pandas as pd

REQUIRED_COLUMNS = {"date", "ticker"}
OUTPUT_DIR = Path("data/processed")
REPORT_DIR = Path("reports")


def normalize_ticker(value: Any) -> str | None:
    """Normalize a ticker for matching; return None for empty/non-text values."""
    if pd.isna(value):
        return None
    ticker = str(value).strip().upper()
    if not ticker or ticker in {"NAN", "NONE"}:
        return None
    return ticker


def extract_des_tickers(workbook_path: Path, sheet_name: str | int = 0) -> set[str]:
    """Extract ticker codes from column C where column B contains a row number."""
    sheet = pd.read_excel(workbook_path, sheet_name=sheet_name, header=None)
    if sheet.shape[1] < 3:
        raise ValueError("Sheet DES tidak memiliki minimal tiga kolom.")
    serial = pd.to_numeric(sheet.iloc[:, 1], errors="coerce")
    codes = sheet.loc[serial.notna(), sheet.columns[2]].map(normalize_ticker)
    tickers = {code for code in codes if code}
    if not tickers:
        raise ValueError(
            "Tidak ada kode saham yang ditemukan. Periksa format/struktur workbook DES."
        )
    return tickers


def run_filter(
    csv_path: Path,
    des_path: Path,
    output_dir: Path = OUTPUT_DIR,
    report_dir: Path = REPORT_DIR,
    sheet_name: str | int = 0,
    des_label: str = "DES yang diunggah",
    output_prefix: str = "des-upload",
) -> dict[str, Any]:
    """Validate, filter, and save an auditable set of outputs."""
    if not csv_path.exists():
        raise FileNotFoundError(f"CSV tidak ditemukan: {csv_path}")
    if not des_path.exists():
        raise FileNotFoundError(f"File DES tidak ditemukan: {des_path}")

    raw = pd.read_csv(csv_path)
    missing_required = REQUIRED_COLUMNS - set(raw.columns)
    if missing_required:
        raise ValueError(f"Kolom wajib tidak ditemukan: {sorted(missing_required)}")

    raw_rows, raw_columns = raw.shape
    normalized_tickers = raw["ticker"].map(normalize_ticker)
    parsed_dates = pd.to_datetime(raw["date"], errors="coerce")
    source_tickers = set(normalized_tickers.dropna().unique())

    des_tickers = extract_des_tickers(des_path, sheet_name)
    matched_tickers = sorted(source_tickers & des_tickers)
    unmatched_tickers = sorted(source_tickers - des_tickers)

    filtered = raw.loc[normalized_tickers.isin(des_tickers)].copy()
    duplicate_frame = pd.DataFrame({
        "_ticker": filtered["ticker"].map(normalize_ticker),
        "_date": pd.to_datetime(filtered["date"], errors="coerce"),
    })
    duplicate_pairs = int(duplicate_frame.duplicated(["_ticker", "_date"]).sum())

    output_dir.mkdir(parents=True, exist_ok=True)
    report_dir.mkdir(parents=True, exist_ok=True)
    output_prefix = re.sub(r"[^a-zA-Z0-9-]+", "-", output_prefix.lower()).strip("-") or "des-upload"

    filtered_path = output_dir / f"filtered-stock-features-{output_prefix}.csv"
    matched_path = report_dir / f"{output_prefix}-matched-tickers.csv"
    unmatched_path = report_dir / f"{output_prefix}-unmatched-tickers.csv"
    report_path = report_dir / f"{output_prefix}-filter-report.json"

    filtered.to_csv(filtered_path, index=False)
    pd.DataFrame({"ticker": matched_tickers}).to_csv(matched_path, index=False)
    pd.DataFrame({"ticker": unmatched_tickers}).to_csv(unmatched_path, index=False)

    report = {
        "des_period_label": des_label,
        "filter_basis": f"Ticker ditemukan pada dokumen {des_label} yang diunggah",
        "historical_membership_warning": (
            "Hasil ini hanya menunjukkan kecocokan dengan snapshot DES yang diunggah. "
            "Ini tidak membuktikan status syariah ticker pada seluruh tanggal historis. "
            "Untuk klasifikasi historis diperlukan arsip DES beserta tanggal efektifnya."
        ),
        "raw": {
            "rows": int(raw_rows),
            "columns": int(raw_columns),
            "unique_tickers": int(len(source_tickers)),
            "date_min": str(parsed_dates.min().date()) if parsed_dates.notna().any() else None,
            "date_max": str(parsed_dates.max().date()) if parsed_dates.notna().any() else None,
            "invalid_ticker_rows": int(normalized_tickers.isna().sum()),
            "invalid_date_rows": int(parsed_dates.isna().sum()),
        },
        "des": {"unique_tickers_extracted": int(len(des_tickers))},
        "filter": {
            "matched_tickers": int(len(matched_tickers)),
            "unmatched_tickers": int(len(unmatched_tickers)),
            "matched_ticker_list": matched_tickers,
            "unmatched_ticker_list": unmatched_tickers,
        },
        "filtered": {
            "rows": int(len(filtered)),
            "columns": int(filtered.shape[1]),
            "unique_tickers": int(filtered["ticker"].map(normalize_ticker).nunique()),
            "duplicate_date_ticker_pairs": duplicate_pairs,
            "missing_values_by_column": {
                str(col): int(count)
                for col, count in filtered.isna().sum().items()
                if int(count) > 0
            },
        },
        "outputs": {
            "filtered_csv": filtered_path.name,
            "matched_tickers_csv": matched_path.name,
            "unmatched_tickers_csv": unmatched_path.name,
            "report_json": report_path.name,
        },
    }
    report_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")

    print("=== AUDIT FILTER DES OJK ===")
    print(f"Label DES          : {des_label}")
    print(f"Data mentah        : {raw_rows:,} baris x {raw_columns} kolom")
    print(f"Ticker mentah      : {len(source_tickers)}")
    print(f"Kode DES terbaca   : {len(des_tickers)}")
    print(f"Ticker cocok       : {len(matched_tickers)}")
    print(f"Ticker tidak cocok : {len(unmatched_tickers)}")
    print(f"Hasil filter       : {len(filtered):,} baris x {filtered.shape[1]} kolom")
    print(f"Duplikat date/ticker: {duplicate_pairs}")
    print(f"CSV hasil          : {filtered_path}")
    print(f"Laporan JSON       : {report_path}")
    print("\nPERHATIAN: kecocokan hanya terhadap dokumen DES yang diunggah.")
    return report


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Filter dataset saham IDX berdasarkan daftar ticker pada file DES OJK."
    )
    parser.add_argument("--input", required=True, help="Path CSV dataset mentah.")
    parser.add_argument("--des", required=True, help="Path Excel lampiran DES OJK.")
    parser.add_argument("--output-dir", default=str(OUTPUT_DIR))
    parser.add_argument("--report-dir", default=str(REPORT_DIR))
    parser.add_argument("--sheet", default="0", help="Nama sheet atau indeks sheet (default: 0).")
    parser.add_argument("--label", default="DES yang diunggah", help="Label periode dokumen DES.")
    parser.add_argument("--prefix", default="des-upload", help="Awalan nama file output.")
    args = parser.parse_args()
    sheet: str | int = int(args.sheet) if re.fullmatch(r"\d+", args.sheet) else args.sheet
    run_filter(
        csv_path=Path(args.input),
        des_path=Path(args.des),
        output_dir=Path(args.output_dir),
        report_dir=Path(args.report_dir),
        sheet_name=sheet,
        des_label=args.label,
        output_prefix=args.prefix,
    )


if __name__ == "__main__":
    main()
