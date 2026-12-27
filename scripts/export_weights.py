"""Ekspor bobot model .keras ke .npz untuk inference tanpa TensorFlow.

Jalankan setiap selesai training: python scripts/export_weights.py
"""
from pathlib import Path

import numpy as np
import tensorflow as tf

MODEL_DIR = Path(__file__).resolve().parents[1] / "models" / "trained"

arrays = {}
for kind in ("lstm", "gru"):
    model = tf.keras.models.load_model(MODEL_DIR / f"{kind}_volatility.keras", compile=False)
    for index, weight in enumerate(model.get_weights()):
        arrays[f"{kind}_{index}"] = weight
np.savez_compressed(MODEL_DIR / "inference_weights.npz", **arrays)
print("Tersimpan:", MODEL_DIR / "inference_weights.npz")
