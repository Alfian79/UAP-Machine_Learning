"""Run the time-series preprocessing pipeline on a filtered stock CSV."""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from src.stock_risk.preprocessing.pipeline import prepare_time_series


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Prepare leakage-safe LSTM/GRU time-series arrays from a filtered CSV."
    )
    parser.add_argument("--input", required=True, help="Path to filtered stock CSV.")
    parser.add_argument("--output-dir", default="data/processed", help="Output directory.")
    parser.add_argument("--window", type=int, default=30, help="Historical window size.")
    parser.add_argument("--horizon", type=int, default=5, help="Future target horizon.")
    args = parser.parse_args()

    input_path = Path(args.input)
    if not input_path.is_file():
        raise FileNotFoundError(f"File input tidak ditemukan: {input_path}")

    output_dir = Path(args.output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    frame = pd.read_csv(input_path)
    prepared = prepare_time_series(
        frame,
        window_size=args.window,
        horizon=args.horizon,
    )

    arrays_path = output_dir / "stock_time_series.npz"
    npz_payload = {
        "X_train": prepared.X_train,
        "y_train": prepared.y_train,
        "X_validation": prepared.X_validation,
        "y_validation": prepared.y_validation,
        "X_test": prepared.X_test,
        "y_test": prepared.y_test,
        "risk_train": prepared.risk_train,
        "risk_validation": prepared.risk_validation,
        "risk_test": prepared.risk_test,
        "train_tickers": prepared.train_tickers,
        "validation_tickers": prepared.validation_tickers,
        "test_tickers": prepared.test_tickers,
        "train_dates": prepared.train_dates,
        "validation_dates": prepared.validation_dates,
        "test_dates": prepared.test_dates,
        "feature_names": prepared.feature_names,
        "scaler_mean": prepared.feature_scaler.mean_,
        "scaler_scale": prepared.feature_scaler.scale_,
    }
    import numpy as np
    np.savez_compressed(arrays_path, **npz_payload)

    report = {
        "input_file": input_path.name,
        "arrays_file": arrays_path.name,
        "feature_names": prepared.feature_names,
        "risk_thresholds": prepared.risk_thresholds,
        "split_dates": prepared.split_dates,
        "audit": prepared.audit,
    }
    report_path = output_dir / "preprocessing-report.json"
    report_path.write_text(
        json.dumps(report, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    print(f"Preprocessing selesai: {arrays_path}")
    print(f"Laporan audit: {report_path}")
    print(json.dumps(report["audit"], indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
