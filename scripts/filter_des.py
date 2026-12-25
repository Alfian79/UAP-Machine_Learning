"""
Filter IDX stock-feature data using the stock codes in an OJK DES workbook.

Important:
- This script applies the DES list supplied by the user (currently DES Period II 2026).
- It does NOT prove that a ticker was Shariah-compliant throughout the full historical
  period. Historical membership requires DES snapshots and effective dates by period.
- The source CSV is never modified.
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
    """
    Extract DES stock codes from the workbook's 'Kode Saham' column.

    The supplied OJK workbook is a formatted attachment rather than a simple table.
    In this layout, stock codes are in column C and numbered entries have a numeric
    serial number in column B. Requiring both prevents section headings from being
    interpreted as ticker codes.
    """
    sheet = pd.read_excel(workbook_path, sheet_name=sheet_name, header=None)
    if sheet.shape[1] < 3:
        raise ValueError("Sheet DES tidak memiliki minimal tiga kolom.")

    serial = pd.to_numeric(sheet.iloc[:, 1], errors="coerce")
    codes = sheet.loc[serial.notna(), sheet.columns[2]].map(normalize_ticker)
    tickers = {code for code in codes if code}

    if not tickers:
        raise ValueError(
            "Tidak ada kode saham yang ditemukan. Periksa format file Excel DES."
        )
    return tickers


def run_filter(
    csv_path: Path,
    des_path: Path,
    output_dir: Path = OUTPUT_DIR,
    report_dir: Path = REPORT_DIR,
    sheet_name: str | int = 0,
) -> dict[str, Any]:
    """Validate source data, filter tickers against DES, and write audit outputs."""
    if not csv_path.exists():
        raise FileNotFoundError(f"CSV tidak ditemukan: {csv_path}")
    if not des_path.exists():
        raise FileNotFoundError(f"File DES tidak ditemukan: {des_path}")

    raw = pd.read_csv(csv_path)
    missing_required = REQUIRED_COLUMNS - set(raw.columns)
    if missing_required:
        raise ValueError(f"Kolom wajib tidak ditemukan: {sorted(missing_required)}")

    raw_rows, raw_columns = raw.shape
    raw["ticker_normalized"] = raw["ticker"].map(normalize_ticker)
    raw["date_parsed"] = pd.to_datetime(raw["date"], errors="coerce")

    invalid_ticker_rows = int(raw["ticker_normalized"].isna().sum())
    invalid_date_rows = int(raw["date_parsed"].isna().sum())

    des_tickers = extract_des_tickers(des_path, sheet_name)
    source_tickers = {
        ticker for ticker in raw["ticker_normalized"].dropna().unique()
    }
    matched_tickers = sorted(source_tickers & des_tickers)
    unmatched_tickers = sorted(source_tickers - des_tickers)

    filtered = raw[raw["ticker_normalized"].isin(des_tickers)].copy()
    # Preserve original source columns and values; helper columns are only for audit.
    filtered = filtered.loc[:, raw.columns.difference(
        ["ticker_normalized", "date_parsed"], sort=False
    )]
    filtered = filtered[raw.columns.difference(
        ["ticker_normalized", "date_parsed"], sort=False
    )]

    duplicate_pairs = int(
        filtered.assign(_ticker=filtered["ticker"].map(normalize_ticker),
                        _date=pd.to_datetime(filtered["date"], errors="coerce"))
        .duplicated(["_ticker", "_date"]).sum()
    )

    output_dir.mkdir(parents=True, exist_ok=True)
    report_dir.mkdir(parents=True, exist_ok=True)

    filtered_path = output_dir / "idx-stock-features-des-p2-2026.csv"
    matched_path = report_dir / "des-p2-2026-matched-tickers.csv"
    unmatched_path = report_dir / "des-p2-2026-unmatched-tickers.csv"
    report_path = report_dir / "des-p2-2026-filter-report.json"

    filtered.to_csv(filtered_path, index=False)
    pd.DataFrame({"ticker": matched_tickers}).to_csv(matched_path, index=False)
    pd.DataFrame({"ticker": unmatched_tickers}).to_csv(unmatched_path, index=False)

    report = {
        "source_csv": str(csv_path),
        "des_workbook": str(des_path),
        "des_sheet": str(sheet_name),
        "filter_basis": "Ticker appears in supplied OJK DES Period II 2026 workbook",
        "historical_membership_warning": (
            "This is a cross-sectional filter using DES Period II 2026. "
            "It does not establish DES membership on every historical trading date."
        ),
        "raw": {
            "rows": int(raw_rows),
            "columns": int(raw_columns),
            "unique_tickers": int(len(source_tickers)),
            "date_min": str(raw["date_parsed"].min().date()) if raw["date_parsed"].notna().any() else None,
            "date_max": str(raw["date_parsed"].max().date()) if raw["date_parsed"].notna().any() else None,
            "invalid_ticker_rows": invalid_ticker_rows,
            "invalid_date_rows": invalid_date_rows,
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
            "filtered_csv": str(filtered_path),
            "matched_tickers_csv": str(matched_path),
            "unmatched_tickers_csv": str(unmatched_path),
            "report_json": str(report_path),
        },
    }

    report_path.write_text(
        json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    print("=== AUDIT FILTER DES OJK ===")
    print(f"Data mentah       : {raw_rows:,} baris x {raw_columns} kolom")
    print(f"Ticker mentah     : {len(source_tickers)}")
    print(f"Kode DES terbaca  : {len(des_tickers)}")
    print(f"Ticker cocok      : {len(matched_tickers)}")
    print(f"Ticker tidak cocok: {len(unmatched_tickers)}")
    print(f"Hasil filter      : {len(filtered):,} baris x {filtered.shape[1]} kolom")
    print(f"Duplikat date/ticker: {duplicate_pairs}")
    print(f"CSV hasil         : {filtered_path}")
    print(f"Laporan JSON      : {report_path}")
    print("\nPERHATIAN: filter ini memakai DES Periode II 2026, bukan histori DES per tanggal.")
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
    args = parser.parse_args()

    sheet: str | int = int(args.sheet) if re.fullmatch(r"\d+", args.sheet) else args.sheet
    run_filter(
        csv_path=Path(args.input),
        des_path=Path(args.des),
        output_dir=Path(args.output_dir),
        report_dir=Path(args.report_dir),
        sheet_name=sheet,
    )


if __name__ == "__main__":
    main()
