"""Leakage-safe preprocessing for IDX stock-feature time series.

The source CSV is third-party data. This module transforms its supplied columns;
it does not recreate the provider's indicators.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
import pandas as pd
from sklearn.preprocessing import StandardScaler

REQUIRED_COLUMNS = {
    "date", "ticker", "close", "volume", "ret_1d", "ret_5d", "ret_20d",
    "vol_20d", "sma_20", "sma_50", "sma_200", "rsi_14", "drawdown",
    "beta_60d", "corr_60d", "rel_strength_20d", "avg_value_20d_idr",
}
BASE_FEATURES = [
    "ret_1d", "ret_5d", "ret_20d", "vol_20d", "rsi_14", "drawdown",
    "beta_60d", "corr_60d", "rel_strength_20d",
    "close_sma20_ratio", "close_sma50_ratio", "close_sma200_ratio",
    "log_volume", "log_avg_value_20d",
]
TARGET_NAME = "future_volatility_5d"


@dataclass
class PreparedData:
    """Arrays and metadata ready to be passed to an LSTM or GRU."""
    X_train: np.ndarray
    y_train: np.ndarray
    X_validation: np.ndarray
    y_validation: np.ndarray
    X_test: np.ndarray
    y_test: np.ndarray
    risk_train: np.ndarray
    risk_validation: np.ndarray
    risk_test: np.ndarray
    train_tickers: np.ndarray
    validation_tickers: np.ndarray
    test_tickers: np.ndarray
    train_dates: np.ndarray
    validation_dates: np.ndarray
    test_dates: np.ndarray
    feature_names: list[str]
    risk_thresholds: dict[str, float]
    split_dates: dict[str, str]
    audit: dict[str, Any]
    feature_scaler: StandardScaler


def _validate_and_transform(
    data: pd.DataFrame, horizon: int
) -> tuple[pd.DataFrame, dict[str, Any], str]:
    missing = sorted(REQUIRED_COLUMNS.difference(data.columns))
    if missing:
        raise ValueError(f"Kolom wajib tidak ditemukan: {', '.join(missing)}")

    df = data.copy()
    initial_rows = len(df)
    df["date"] = pd.to_datetime(df["date"], errors="coerce")
    df["ticker"] = df["ticker"].astype("string").str.strip().str.upper()
    invalid_date = int(df["date"].isna().sum())
    empty_ticker = int(df["ticker"].isna().sum() + df["ticker"].eq("").sum())
    df = df.dropna(subset=["date", "ticker"])
    df = df[df["ticker"].ne("")].copy()

    duplicated = int(df.duplicated(["date", "ticker"]).sum())
    if duplicated:
        raise ValueError(
            f"Ditemukan {duplicated} duplikasi pasangan date-ticker. "
            "Perbaiki sumber data sebelum preprocessing."
        )

    numeric = sorted(REQUIRED_COLUMNS.difference({"date", "ticker"}))
    for col in numeric:
        df[col] = pd.to_numeric(df[col], errors="coerce")

    # Transformasi relatif membuat skala fitur lebih sebanding antar saham.
    for period in (20, 50, 200):
        sma = df[f"sma_{period}"].replace(0, np.nan)
        df[f"close_sma{period}_ratio"] = df["close"] / sma - 1.0

    df["log_volume"] = np.log1p(df["volume"].where(df["volume"] >= 0))
    df["log_avg_value_20d"] = np.log1p(
        df["avg_value_20d_idr"].where(df["avg_value_20d_idr"] >= 0)
    )

    # Target masa depan memakai sejumlah return sesuai horizon.
    grouped_returns = df.sort_values(["ticker", "date"]).groupby("ticker", sort=False)["ret_1d"]
    future_returns = pd.concat(
        [
            grouped_returns.shift(-step).rename(f"future_ret_{step}")
            for step in range(1, horizon + 1)
        ],
        axis=1,
    )
    df = df.join(future_returns)
    return_cols = [f"future_ret_{step}" for step in range(1, horizon + 1)]
    future = df[return_cols].to_numpy(dtype=float)
    target_name = f"future_volatility_{horizon}d"
    df[target_name] = np.nan
    valid_future = np.isfinite(future).all(axis=1)
    # Annualized realized volatility: sqrt((252 / horizon) * sum(r_i ** 2)).
    df.loc[valid_future, target_name] = np.sqrt(
        (252.0 / horizon) * np.sum(np.square(future[valid_future]), axis=1)
    )

    audit = {
        "input_rows": int(initial_rows),
        "rows_after_identity_validation": int(len(df)),
        "invalid_dates_removed": invalid_date,
        "empty_tickers_removed": empty_ticker,
        "duplicate_date_ticker": duplicated,
        "unique_tickers": int(df["ticker"].nunique()),
        "unique_dates": int(df["date"].nunique()),
        "date_min": str(df["date"].min().date()),
        "date_max": str(df["date"].max().date()),
        "feature_names": BASE_FEATURES,
        "target_name": target_name,
        "target_definition": (
            f"Annualized realized volatility from the next {horizon} ret_1d values: "
            f"sqrt((252/{horizon}) * sum(return_i squared))."
        ),
        "rows_without_complete_future_target": int((~valid_future).sum()),
    }
    return df.sort_values(["ticker", "date"]).reset_index(drop=True), audit, target_name


def prepare_time_series(
    data: pd.DataFrame,
    window_size: int = 30,
    horizon: int = 5,
    train_fraction: float = 0.70,
    validation_fraction: float = 0.15,
) -> PreparedData:
    """Prepare per-ticker windows with chronological splits and train-only scaling.

    Each sample uses window_size rows ending at origin t and predicts volatility
    from returns t+1 through t+horizon. A sample belongs to a split only when all
    future target dates fall inside that split. Validation/test windows may use
    earlier historical observations as context, but never future observations.
    """
    if window_size < 2 or horizon < 2:
        raise ValueError("window_size dan horizon minimal 2.")
    if not (0 < train_fraction < 1 and 0 < validation_fraction < 1):
        raise ValueError("Proporsi train dan validation harus di antara 0 dan 1.")
    if train_fraction + validation_fraction >= 1:
        raise ValueError("Jumlah proporsi train dan validation harus kurang dari 1.")

    df, audit, target_name = _validate_and_transform(data, horizon)
    all_dates = np.array(sorted(df["date"].dropna().unique()))
    if len(all_dates) < 10:
        raise ValueError("Jumlah tanggal unik terlalu sedikit untuk split time-series.")

    train_end_idx = int(np.floor(len(all_dates) * train_fraction)) - 1
    validation_end_idx = int(
        np.floor(len(all_dates) * (train_fraction + validation_fraction))
    ) - 1
    train_end = pd.Timestamp(all_dates[train_end_idx])
    validation_end = pd.Timestamp(all_dates[validation_end_idx])
    test_end = pd.Timestamp(all_dates[-1])

    records: dict[str, list[dict[str, Any]]] = {
        "train": [], "validation": [], "test": []
    }
    dropped_missing_features = 0
    dropped_boundary = 0
    short_history_tickers = 0

    for ticker, stock in df.groupby("ticker", sort=True):
        stock = stock.sort_values("date").reset_index(drop=True)
        feature_values = stock[BASE_FEATURES].to_numpy(dtype=float)
        targets = stock[target_name].to_numpy(dtype=float)
        dates = stock["date"].to_numpy()

        if len(stock) < window_size + horizon:
            short_history_tickers += 1

        for origin in range(window_size - 1, len(stock) - horizon):
            start = origin - window_size + 1
            end = origin + horizon
            x_window = feature_values[start : origin + 1]
            future_dates = dates[origin + 1 : end + 1]
            target = targets[origin]

            if not np.isfinite(x_window).all():
                dropped_missing_features += 1
                continue
            if not np.isfinite(target) or len(future_dates) != horizon:
                continue

            first_future = pd.Timestamp(future_dates[0])
            last_future = pd.Timestamp(future_dates[-1])
            if last_future <= train_end:
                split = "train"
            elif first_future > train_end and last_future <= validation_end:
                split = "validation"
            elif first_future > validation_end and last_future <= test_end:
                split = "test"
            else:
                dropped_boundary += 1
                continue

            records[split].append({
                "X": x_window,
                "y": float(target),
                "ticker": ticker,
                "date": str(pd.Timestamp(dates[origin]).date()),
            })

    if not records["train"] or not records["validation"] or not records["test"]:
        counts = {key: len(value) for key, value in records.items()}
        raise ValueError(
            "Sampel pada salah satu split kosong. Periksa cakupan tanggal, "
            f"missing values, atau ukuran window/horizon. Jumlah: {counts}"
        )

    # Scaler hanya belajar dari window training.
    scaler = StandardScaler()
    train_matrix = np.concatenate(
        [item["X"].reshape(-1, len(BASE_FEATURES)) for item in records["train"]],
        axis=0,
    )
    scaler.fit(train_matrix)

    def pack(split: str) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
        items = records[split]
        X = np.stack([scaler.transform(item["X"]) for item in items]).astype(np.float32)
        y = np.asarray([item["y"] for item in items], dtype=np.float32)
        tickers = np.asarray([item["ticker"] for item in items], dtype=str)
        dates = np.asarray([item["date"] for item in items], dtype=str)
        return X, y, tickers, dates

    X_train, y_train, tick_train, date_train = pack("train")
    X_val, y_val, tick_val, date_val = pack("validation")
    X_test, y_test, tick_test, date_test = pack("test")

    # Batas kelas risiko dihitung dari target training saja.
    q1, q2 = np.quantile(y_train, [1 / 3, 2 / 3])
    if not q1 < q2:
        raise ValueError(
            "Batas kelas risiko tidak terbentuk (kuantil sama). "
            "Distribusi target perlu diperiksa sebelum klasifikasi."
        )

    def risk_labels(values: np.ndarray) -> np.ndarray:
        return np.digitize(values, [q1, q2]).astype(np.int64)

    audit.update({
        "window_size": window_size,
        "horizon": horizon,
        "split_method": "chronological global trading dates; future target window contained within split",
        "train_end": str(train_end.date()),
        "validation_end": str(validation_end.date()),
        "test_end": str(test_end.date()),
        "train_samples": len(y_train),
        "validation_samples": len(y_val),
        "test_samples": len(y_test),
        "dropped_missing_feature_windows": dropped_missing_features,
        "dropped_boundary_windows": dropped_boundary,
        "tickers_with_short_history": short_history_tickers,
        "risk_class_counts_train": {
            "low": int(np.sum(risk_labels(y_train) == 0)),
            "medium": int(np.sum(risk_labels(y_train) == 1)),
            "high": int(np.sum(risk_labels(y_train) == 2)),
        },
        "risk_thresholds": {"low_upper": float(q1), "medium_upper": float(q2)},
    })

    return PreparedData(
        X_train=X_train, y_train=y_train,
        X_validation=X_val, y_validation=y_val,
        X_test=X_test, y_test=y_test,
        risk_train=risk_labels(y_train),
        risk_validation=risk_labels(y_val),
        risk_test=risk_labels(y_test),
        train_tickers=tick_train, validation_tickers=tick_val, test_tickers=tick_test,
        train_dates=date_train, validation_dates=date_val, test_dates=date_test,
        feature_names=list(BASE_FEATURES),
        risk_thresholds={"low_upper": float(q1), "medium_upper": float(q2)},
        split_dates={
            "train_end": str(train_end.date()),
            "validation_end": str(validation_end.date()),
            "test_end": str(test_end.date()),
        },
        audit=audit,
        feature_scaler=scaler,
    )
