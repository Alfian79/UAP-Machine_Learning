"""Inference utilities for trained LSTM and GRU volatility models."""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from .numpy_models import load_numpy_models

BASE_DIR = Path(__file__).resolve().parents[3]


REQUIRED_COLUMNS = [
    "date", "ticker", "close", "volume", "vol_20d",
    "sma_20", "sma_50", "sma_200",
    "ret_1d", "ret_5d", "ret_20d", "rsi_14",
    "drawdown", "beta_60d", "corr_60d",
    "rel_strength_20d", "avg_value_20d_idr",
]

RISK_LABELS = {
    0: "Rendah",
    1: "Sedang",
    2: "Tinggi",
}


@lru_cache(maxsize=1)
def load_artifacts(
    model_dir: str = str(BASE_DIR / "models" / "trained"),
    processed_dir: str = str(BASE_DIR / "data" / "processed"),
) -> dict[str, Any]:
    """Load trained models and preprocessing artifacts once."""
    model_root = Path(model_dir)
    processed_root = Path(processed_dir)

    arrays_path = processed_root / "stock_time_series.npz"
    report_path = processed_root / "preprocessing-report.json"

    required_files = [
        model_root / "inference_weights.npz",
        arrays_path,
        report_path,
    ]
    missing = [str(path) for path in required_files if not path.is_file()]
    if missing:
        raise FileNotFoundError(
            "Artefak prediksi belum lengkap: " + ", ".join(missing)
        )

    with np.load(arrays_path, allow_pickle=False) as arrays:
        feature_names = arrays["feature_names"].astype(str).tolist()
        scaler_mean = arrays["scaler_mean"].astype(np.float64)
        scaler_scale = arrays["scaler_scale"].astype(np.float64)

    report = json.loads(report_path.read_text(encoding="utf-8"))
    thresholds = report["risk_thresholds"]

    if len(feature_names) != len(scaler_mean) or len(feature_names) != len(scaler_scale):
        raise ValueError("Ukuran fitur dan scaler tidak konsisten.")

    return {
        **load_numpy_models(model_root / "inference_weights.npz"),
        "feature_names": feature_names,
        "scaler_mean": scaler_mean,
        "scaler_scale": scaler_scale,
        "risk_thresholds": thresholds,
        "window_size": 30,
        "horizon": 5,
    }


def build_latest_window(
    frame: pd.DataFrame,
    ticker: str,
    artifacts: dict[str, Any],
) -> tuple[np.ndarray, pd.DataFrame]:
    """Build a valid and recent feature window for model inference."""
    missing = [
        column for column in REQUIRED_COLUMNS
        if column not in frame.columns
    ]
    if missing:
        raise ValueError(
            "Kolom dataset belum lengkap: " + ", ".join(missing)
        )

    ticker = ticker.strip().upper()
    data = frame.copy()

    data["date"] = pd.to_datetime(data["date"], errors="coerce")
    data["ticker"] = data["ticker"].astype(str).str.strip().str.upper()

    dataset_latest_date = data["date"].max()

    if pd.isna(dataset_latest_date):
        raise ValueError("Dataset tidak memiliki tanggal yang valid.")

    data = data.dropna(subset=["date"])
    data = data[data["ticker"] == ticker]
    data = data.sort_values("date").reset_index(drop=True)

    if data.empty:
        raise ValueError(f"Ticker {ticker} tidak ditemukan dalam dataset.")

    if data["date"].duplicated().any():
        raise ValueError(f"Ticker {ticker} memiliki tanggal duplikat.")

    numeric_columns = [
        "close", "volume", "ret_1d", "ret_5d", "ret_20d",
        "vol_20d", "sma_20", "sma_50", "sma_200", "rsi_14",
        "drawdown", "beta_60d", "corr_60d", "rel_strength_20d",
        "avg_value_20d_idr",
    ]

    for column in numeric_columns:
        data[column] = pd.to_numeric(data[column], errors="coerce")

    features = pd.DataFrame(index=data.index)

    base_features = [
        "ret_1d", "ret_5d", "ret_20d", "vol_20d", "rsi_14",
        "drawdown", "beta_60d", "corr_60d", "rel_strength_20d",
    ]

    for column in base_features:
        features[column] = data[column]

    for period in (20, 50, 200):
        sma = data[f"sma_{period}"].replace(0, np.nan)
        features[f"close_sma{period}_ratio"] = data["close"] / sma - 1

    with np.errstate(divide="ignore", invalid="ignore"):
        features["log_volume"] = np.log1p(data["volume"])
        features["log_avg_value_20d"] = np.log1p(
            data["avg_value_20d_idr"]
        )

    feature_names = artifacts["feature_names"]
    absent = [
        name for name in feature_names
        if name not in features.columns
    ]

    if absent:
        raise ValueError("Fitur tidak tersedia: " + ", ".join(absent))

    selected_features = features.loc[:, feature_names]
    values = selected_features.to_numpy(dtype=np.float64)

    # Hanya gunakan baris yang memiliki seluruh fitur valid.
    valid_mask = np.isfinite(values).all(axis=1)

    valid_features = selected_features.loc[valid_mask].reset_index(drop=True)
    valid_data = data.loc[valid_mask].reset_index(drop=True)

    window_size = artifacts["window_size"]

    if len(valid_features) < window_size:
        raise ValueError(
            f"Ticker {ticker} hanya memiliki {len(valid_features)} "
            f"observasi valid. Diperlukan minimal {window_size}."
        )

    latest_features = valid_features.tail(window_size)
    history = valid_data.tail(window_size).copy()

    # Tolak saham yang tanggal valid terakhirnya terlalu tertinggal.
    latest_valid_date = history["date"].max()
    staleness_days = (
        dataset_latest_date - latest_valid_date
    ).days

    if staleness_days > 10:
        raise ValueError(
            f"Data valid terakhir {ticker} adalah "
            f"{latest_valid_date.date()}, tertinggal "
            f"{staleness_days} hari dari tanggal terakhir dataset. "
            "Prediksi tidak dilakukan karena data terlalu lama."
        )

    # Pastikan tidak ada jeda observasi yang terlalu panjang.
    date_gaps = history["date"].diff().dt.days.dropna()

    if not date_gaps.empty and date_gaps.max() > 10:
        raise ValueError(
            f"Riwayat {ticker} memiliki jeda lebih dari 10 hari "
            "dalam 30 observasi valid terakhir."
        )

    values = latest_features.to_numpy(dtype=np.float64)

    scaled = (
        (values - artifacts["scaler_mean"])
        / artifacts["scaler_scale"]
    ).astype(np.float32)

    return np.expand_dims(scaled, axis=0), history


def predict_ticker(
    frame: pd.DataFrame,
    ticker: str,
    artifacts: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Predict five-trading-day annualized volatility with LSTM and GRU."""
    artifacts = artifacts or load_artifacts()
    window, history = build_latest_window(frame, ticker, artifacts)

    predictions: dict[str, float] = {}
    for model_name in ("lstm", "gru"):
        result = artifacts[model_name].predict(window)
        predictions[model_name] = max(0.0, float(np.asarray(result).reshape(-1)[0]))

    low = float(artifacts["risk_thresholds"]["low_upper"])
    medium = float(artifacts["risk_thresholds"]["medium_upper"])

    def classify(value: float) -> str:
        if value <= low:
            return RISK_LABELS[0]
        if value <= medium:
            return RISK_LABELS[1]
        return RISK_LABELS[2]

    latest = history.iloc[-1]

    # Kontribusi fitur (occlusion): satu fitur diganti rata-rata training (nol
    # setelah scaling), lalu diukur seberapa jauh prediksi berubah.
    names = artifacts["feature_names"]
    occluded = np.repeat(window, len(names), axis=0)
    for index in range(len(names)):
        occluded[index, :, index] = 0.0
    importance = {}
    for model_name in ("lstm", "gru"):
        changed = np.asarray(artifacts[model_name].predict(occluded)).reshape(-1)
        effect = predictions[model_name] - changed
        order = np.argsort(-np.abs(effect))[:5]
        importance[model_name] = [
            {"feature": names[i], "effect": float(effect[i])} for i in order
        ]

    return {
        "feature_importance": importance,
        "ticker": ticker.strip().upper(),
        "as_of_date": latest["date"].strftime("%Y-%m-%d"),
        "latest_close": float(latest["close"]),
        "latest_historical_volatility": float(latest["vol_20d"]),
        "forecast_horizon_trading_days": artifacts["horizon"],
        "window_size_trading_days": artifacts["window_size"],
        "risk_thresholds": {
            "low_upper": low,
            "medium_upper": medium,
        },
        "predictions": {
            "lstm": {
                "volatility": predictions["lstm"],
                "risk": classify(predictions["lstm"]),
            },
            "gru": {
                "volatility": predictions["gru"],
                "risk": classify(predictions["gru"]),
            },
        },
        "note": (
            "Prediksi merupakan estimasi volatilitas, bukan kepastian "
            "pergerakan harga atau rekomendasi investasi."
        ),
    }
