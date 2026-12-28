"""Forward pass LSTM dan GRU dengan NumPy, memakai bobot hasil training Keras.

Server tidak perlu memuat TensorFlow sehingga hemat memori. Urutan bobot
mengikuti keras.layers.LSTM dan keras.layers.GRU (reset_after=True).
"""
from __future__ import annotations

from pathlib import Path

import numpy as np


def _sigmoid(x: np.ndarray) -> np.ndarray:
    return 1.0 / (1.0 + np.exp(-x))


class NumpyRecurrentModel:
    """Layer rekuren -> Dense ReLU -> Dense softplus (dropout hanya aktif saat training)."""

    def __init__(self, kind: str, weights: list[np.ndarray]) -> None:
        self.kind = kind
        (self.kernel, self.recurrent, self.bias,
         self.dense_w, self.dense_b, self.out_w, self.out_b) = weights

    def _lstm(self, x: np.ndarray) -> np.ndarray:
        units = self.recurrent.shape[0]
        h = np.zeros((len(x), units), dtype=np.float32)
        c = np.zeros_like(h)
        for t in range(x.shape[1]):
            z = x[:, t] @ self.kernel + h @ self.recurrent + self.bias
            i, f, candidate, o = np.split(z, 4, axis=1)
            c = _sigmoid(f) * c + _sigmoid(i) * np.tanh(candidate)
            h = _sigmoid(o) * np.tanh(c)
        return h

    def _gru(self, x: np.ndarray) -> np.ndarray:
        units = self.recurrent.shape[0]
        h = np.zeros((len(x), units), dtype=np.float32)
        input_bias, recurrent_bias = self.bias
        for t in range(x.shape[1]):
            inputs = x[:, t] @ self.kernel + input_bias
            gates = h @ self.recurrent[:, : 2 * units] + recurrent_bias[: 2 * units]
            z = _sigmoid(inputs[:, :units] + gates[:, :units])
            r = _sigmoid(inputs[:, units : 2 * units] + gates[:, units:])
            candidate = np.tanh(
                inputs[:, 2 * units :]
                + r * (h @ self.recurrent[:, 2 * units :] + recurrent_bias[2 * units :])
            )
            h = z * h + (1.0 - z) * candidate
        return h

    def predict(self, x: np.ndarray) -> np.ndarray:
        h = self._lstm(x) if self.kind == "lstm" else self._gru(x)
        hidden = np.maximum(h @ self.dense_w + self.dense_b, 0.0)
        return np.logaddexp(0.0, hidden @ self.out_w + self.out_b)


def load_numpy_models(path: Path) -> dict[str, NumpyRecurrentModel]:
    with np.load(path, allow_pickle=False) as data:
        return {
            kind: NumpyRecurrentModel(kind, [data[f"{kind}_{i}"] for i in range(7)])
            for kind in ("lstm", "gru")
        }
