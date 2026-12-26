import numpy as np
import pandas as pd
import pytest

from src.stock_risk.preprocessing.pipeline import BASE_FEATURES, prepare_time_series


def make_sample_data(days: int = 120) -> pd.DataFrame:
    dates = pd.bdate_range("2020-01-01", periods=days)
    rows = []
    for ticker_index, ticker in enumerate(["AAA", "BBB"]):
        for i, date in enumerate(dates):
            close = 100 + ticker_index * 30 + i * (0.2 + ticker_index * 0.1)
            rows.append({
                "date": date,
                "ticker": ticker,
                "close": close,
                "volume": 1000 + i * 10,
                "ret_1d": 0.01 * np.sin(i / 3 + ticker_index) + 0.002 * np.cos(i / 5),
                "ret_5d": 0.02 * np.sin(i / 7 + ticker_index),
                "ret_20d": 0.03 * np.cos(i / 11 + ticker_index),
                "vol_20d": 0.1 + 0.01 * np.sin(i / 9),
                "sma_20": close * 0.99,
                "sma_50": close * 0.98,
                "sma_200": close * 0.95,
                "rsi_14": 45 + (i % 20),
                "drawdown": -0.01 * (i % 10),
                "beta_60d": 0.8 + 0.01 * np.sin(i / 8),
                "corr_60d": 0.5 + 0.02 * np.cos(i / 6),
                "rel_strength_20d": 0.01 * np.sin(i / 4),
                "avg_value_20d_idr": 100_000_000 + i * 500_000,
            })
    return pd.DataFrame(rows)


def test_prepare_time_series_shapes_and_features():
    prepared = prepare_time_series(make_sample_data(), window_size=10, horizon=5)
    assert prepared.X_train.ndim == 3
    assert prepared.X_train.shape[1:] == (10, len(BASE_FEATURES))
    assert prepared.X_validation.shape[1:] == (10, len(BASE_FEATURES))
    assert prepared.X_test.shape[1:] == (10, len(BASE_FEATURES))
    assert len(prepared.y_train) == len(prepared.risk_train)
    assert set(np.unique(prepared.risk_train)).issubset({0, 1, 2})


def test_splits_are_chronological_and_ticker_sequences_do_not_mix():
    prepared = prepare_time_series(make_sample_data(), window_size=10, horizon=5)
    assert max(prepared.train_dates) < min(prepared.validation_dates)
    assert max(prepared.validation_dates) < min(prepared.test_dates)
    for tickers in (
        prepared.train_tickers,
        prepared.validation_tickers,
        prepared.test_tickers,
    ):
        assert set(tickers).issubset({"AAA", "BBB"})


def test_duplicate_date_ticker_is_rejected():
    data = make_sample_data()
    data = pd.concat([data, data.iloc[[0]]], ignore_index=True)
    with pytest.raises(ValueError, match="duplikasi"):
        prepare_time_series(data, window_size=10, horizon=5)


def test_missing_required_column_is_rejected():
    data = make_sample_data().drop(columns=["ret_1d"])
    with pytest.raises(ValueError, match="ret_1d"):
        prepare_time_series(data, window_size=10, horizon=5)

def test_horizon_controls_future_target_length_and_formula():
    data = make_sample_data()
    horizon = 3
    prepared = prepare_time_series(data, window_size=10, horizon=horizon)

    assert prepared.audit["horizon"] == horizon
    assert prepared.audit["target_name"] == "future_volatility_3d"
    assert "next 3 ret_1d values" in prepared.audit["target_definition"]

    first_ticker = prepared.train_tickers[0]
    first_date = pd.Timestamp(str(prepared.train_dates[0]))
    stock = data[data["ticker"] == first_ticker].sort_values("date").reset_index(drop=True)
    origin = stock.index[stock["date"] == first_date][0]
    future_returns = stock.loc[origin + 1 : origin + horizon, "ret_1d"].to_numpy()
    expected = np.sqrt((252.0 / horizon) * np.sum(np.square(future_returns)))
    assert prepared.y_train[0] == pytest.approx(expected, rel=1e-6)

