"""Buat grafik perbandingan model untuk dokumentasi: python scripts/plot_results.py"""
import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt

ROOT = Path(__file__).resolve().parents[1]
TRAINED = ROOT / "models" / "trained"
OUTPUT = ROOT / "docs" / "images"
OUTPUT.mkdir(parents=True, exist_ok=True)
metrics = json.loads((TRAINED / "comparison_metrics.json").read_text())

fig, axes = plt.subplots(1, 2, figsize=(10, 4))
for axis, (title, group, keys) in zip(axes, [
    ("Error regresi (lebih rendah lebih baik)", "regression", ["mae", "rmse"]),
    ("Klasifikasi risiko (lebih tinggi lebih baik)", "risk_classification", ["accuracy", "f1_macro"]),
]):
    for offset, name in ((-0.2, "lstm"), (0.2, "gru")):
        values = [metrics[name]["test"][group][key] for key in keys]
        bars = axis.bar([i + offset for i in range(len(keys))], values, 0.4, label=name.upper())
        axis.bar_label(bars, fmt="%.3f")
    axis.set_xticks(range(len(keys)), keys)
    axis.set_title(title, fontsize=10)
    axis.legend()
fig.tight_layout()
fig.savefig(OUTPUT / "model_comparison.png", dpi=130)

fig, axes = plt.subplots(1, 2, figsize=(10, 4))
for axis, name in zip(axes, ("lstm", "gru")):
    history = json.loads((TRAINED / f"{name}_history.json").read_text())
    epochs = range(1, len(history["loss"]) + 1)
    axis.plot(epochs, history["loss"], label="Training")
    axis.plot(epochs, history["val_loss"], label="Validation")
    axis.set_title(f"Loss {name.upper()}")
    axis.set_xlabel("Epoch")
    axis.legend()
fig.tight_layout()
fig.savefig(OUTPUT / "training_curves.png", dpi=130)
