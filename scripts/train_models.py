"""Train and compare LSTM and GRU volatility forecasters."""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from src.stock_risk.models.training import train_model


def main() -> None:
    parser = argparse.ArgumentParser(description="Train LSTM and GRU models on prepared time-series arrays.")
    parser.add_argument("--input", default="data/processed/stock_time_series.npz")
    parser.add_argument("--report", default="data/processed/preprocessing-report.json")
    parser.add_argument("--output-dir", default="models/trained")
    parser.add_argument("--epochs", type=int, default=40)
    parser.add_argument("--batch-size", type=int, default=256)
    parser.add_argument("--patience", type=int, default=6)
    args = parser.parse_args()

    input_path, report_path = Path(args.input), Path(args.report)
    if not input_path.is_file():
        raise FileNotFoundError(f"File dataset hasil preprocessing tidak ditemukan: {input_path}")
    if not report_path.is_file():
        raise FileNotFoundError(f"Laporan preprocessing tidak ditemukan: {report_path}")

    with np.load(input_path, allow_pickle=False) as data:
        arrays = {name: data[name] for name in data.files}
    thresholds = json.loads(report_path.read_text(encoding="utf-8"))["risk_thresholds"]

    results = {}
    for name in ("lstm", "gru"):
        print(f"\\nMemulai pelatihan {name.upper()}...")
        results[name] = train_model(
            model_name=name,
            X_train=arrays["X_train"], y_train=arrays["y_train"],
            X_validation=arrays["X_validation"], y_validation=arrays["y_validation"],
            X_test=arrays["X_test"], y_test=arrays["y_test"],
            risk_thresholds=thresholds, output_dir=args.output_dir,
            epochs=args.epochs, batch_size=args.batch_size, patience=args.patience,
        )
        print(json.dumps(results[name], indent=2))

    output_path = Path(args.output_dir) / "comparison_metrics.json"
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(results, indent=2), encoding="utf-8")
    print(f"\\nPerbandingan model tersimpan di: {output_path}")


if __name__ == "__main__":
    main()
