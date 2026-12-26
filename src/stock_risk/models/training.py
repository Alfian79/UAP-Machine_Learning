"""Training and evaluation utilities for volatility forecasting."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
import tensorflow as tf
from sklearn.metrics import accuracy_score, confusion_matrix, f1_score
from sklearn.metrics import mean_absolute_error, mean_squared_error, precision_score, recall_score

from .architectures import build_gru_model, build_lstm_model


def _risk_metrics(y_true: np.ndarray, y_pred: np.ndarray, low_upper: float, medium_upper: float) -> dict[str, Any]:
    true_classes = np.digitize(y_true, [low_upper, medium_upper])
    predicted_classes = np.digitize(y_pred, [low_upper, medium_upper])
    return {
        "accuracy": float(accuracy_score(true_classes, predicted_classes)),
        "precision_macro": float(precision_score(true_classes, predicted_classes, labels=[0, 1, 2], average="macro", zero_division=0)),
        "recall_macro": float(recall_score(true_classes, predicted_classes, labels=[0, 1, 2], average="macro", zero_division=0)),
        "f1_macro": float(f1_score(true_classes, predicted_classes, labels=[0, 1, 2], average="macro", zero_division=0)),
        "confusion_matrix": confusion_matrix(true_classes, predicted_classes, labels=[0, 1, 2]).tolist(),
    }


def evaluate_regressor(model: tf.keras.Model, X: np.ndarray, y: np.ndarray, risk_thresholds: dict[str, float]) -> dict[str, Any]:
    predictions = model.predict(X, batch_size=512, verbose=0).reshape(-1)
    return {
        "regression": {
            "mae": float(mean_absolute_error(y, predictions)),
            "rmse": float(np.sqrt(mean_squared_error(y, predictions))),
        },
        "risk_classification": _risk_metrics(y, predictions, risk_thresholds["low_upper"], risk_thresholds["medium_upper"]),
    }


def train_model(
    model_name: str,
    X_train: np.ndarray, y_train: np.ndarray,
    X_validation: np.ndarray, y_validation: np.ndarray,
    X_test: np.ndarray, y_test: np.ndarray,
    risk_thresholds: dict[str, float],
    output_dir: str | Path,
    epochs: int = 40, batch_size: int = 256, patience: int = 6, seed: int = 42,
) -> dict[str, Any]:
    """Select the best epoch on validation data and evaluate the test set."""
    builders = {"lstm": build_lstm_model, "gru": build_gru_model}
    key = model_name.lower()
    if key not in builders:
        raise ValueError("model_name harus 'lstm' atau 'gru'.")
    if epochs < 1 or batch_size < 1 or patience < 1:
        raise ValueError("epochs, batch_size, dan patience harus minimal 1.")

    tf.keras.utils.set_random_seed(seed)
    model = builders[key](X_train.shape[1], X_train.shape[2])
    destination = Path(output_dir)
    destination.mkdir(parents=True, exist_ok=True)
    model_path = destination / f"{key}_volatility.keras"
    history_path = destination / f"{key}_history.json"
    callbacks = [
        tf.keras.callbacks.ModelCheckpoint(str(model_path), monitor="val_loss", save_best_only=True, verbose=1),
        tf.keras.callbacks.EarlyStopping(monitor="val_loss", patience=patience, restore_best_weights=True, verbose=1),
        tf.keras.callbacks.ReduceLROnPlateau(monitor="val_loss", factor=0.5, patience=max(2, patience // 2), min_lr=1e-6, verbose=1),
    ]
    history = model.fit(
        X_train, y_train, validation_data=(X_validation, y_validation),
        epochs=epochs, batch_size=batch_size, callbacks=callbacks, shuffle=True, verbose=2,
    )
    best_model = tf.keras.models.load_model(model_path)
    predictions = best_model.predict(X_test, batch_size=512, verbose=0).reshape(-1)
    metrics = {
        "regression": {
            "mae": float(mean_absolute_error(y_test, predictions)),
            "rmse": float(np.sqrt(mean_squared_error(y_test, predictions))),
        },
        "risk_classification": _risk_metrics(
            y_test, predictions, risk_thresholds["low_upper"], risk_thresholds["medium_upper"]
        ),
    }
    history_payload = {name: [float(v) for v in values] for name, values in history.history.items()}
    history_path.write_text(json.dumps(history_payload, indent=2), encoding="utf-8")
    return {
        "model": key, "model_path": str(model_path), "history_path": str(history_path),
        "best_epoch": int(np.argmin(history.history["val_loss"]) + 1),
        "epochs_completed": len(history.history["loss"]),
        "best_validation_loss": float(np.min(history.history["val_loss"])),
        "test": metrics,
    }
