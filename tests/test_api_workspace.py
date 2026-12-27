from pathlib import Path

import pandas as pd
import pytest
from fastapi import HTTPException

from src.stock_risk.api import app as api


def test_active_workspace_initializes_from_baseline(tmp_path, monkeypatch):
    baseline = tmp_path / "baseline.csv"
    pd.DataFrame({
        "date": ["2026-12-15", "2026-12-15"],
        "ticker": ["AAA", "BBB"],
    }).to_csv(baseline, index=False)

    active_dir = tmp_path / "active"
    monkeypatch.setattr(api, "DEFAULT_DATASET", baseline)
    monkeypatch.setattr(api, "ACTIVE_DIR", active_dir)
    monkeypatch.setattr(api, "ACTIVE_DATASET", active_dir / "active-stock-features.csv")
    monkeypatch.setattr(api, "ACTIVE_METADATA", active_dir / "active-dataset-metadata.json")

    api.ensure_active_dataset()

    assert api.ACTIVE_DATASET.is_file()
    metadata = api.load_active_metadata()
    assert metadata["source_type"] == "project_baseline"
    assert metadata["total_tickers"] == 2


def test_activating_new_dataset_replaces_workspace_atomically(tmp_path, monkeypatch):
    active_dir = tmp_path / "active"
    monkeypatch.setattr(api, "ACTIVE_DIR", active_dir)
    monkeypatch.setattr(api, "ACTIVE_DATASET", active_dir / "active-stock-features.csv")
    monkeypatch.setattr(api, "ACTIVE_METADATA", active_dir / "active-dataset-metadata.json")
    monkeypatch.setattr(api, "ACTIVE_REPORT", active_dir / "active-filter-report.json")

    candidate = tmp_path / "filtered.csv"
    pd.DataFrame({
        "date": ["2026-12-15", "2026-12-15", "2026-12-15"],
        "ticker": ["AAA", "BBB", "CCC"],
        "close": [100, 200, 300],
    }).to_csv(candidate, index=False)

    metadata = {"dataset_name": "DES Periode II 2026", "total_tickers": 3}
    report = {"filter": {"matched_tickers": 3}}
    api.activate_dataset(candidate, metadata, report)

    active = api.load_active_dataset()
    assert set(active["ticker"]) == {"AAA", "BBB", "CCC"}
    assert api.load_active_metadata()["dataset_name"] == "DES Periode II 2026"
    assert (active_dir / "active-filter-report.json").is_file()


def test_stock_history_returns_chart_series(monkeypatch):
    frame = pd.DataFrame({
        "date": ["2026-12-14", "2026-12-15"],
        "ticker": ["AAA", "AAA"],
        "close": [100.0, 105.0],
        "volume": [1000, 1200],
        "vol_20d": [0.2, 0.25],
        "rsi_14": [48.0, 55.0],
        "sma_20": [98.0, 99.0],
        "sma_50": [95.0, 96.0],
        "sma_200": [90.0, 91.0],
        "ret_1d": [0.01, 0.05],
    })
    monkeypatch.setattr(api, "load_active_dataset", lambda: frame)

    result = api.get_stock_history("aaa")

    assert result["ticker"] == "AAA"
    assert len(result["records"]) == 2
    assert result["summary"]["latest_close"] == 105.0
    assert result["records"][-1]["date"] == "2026-12-15"


def test_stock_history_rejects_unknown_ticker(monkeypatch):
    frame = pd.DataFrame({"date": ["2026-12-15"], "ticker": ["AAA"]})
    monkeypatch.setattr(api, "load_active_dataset", lambda: frame)

    with pytest.raises(HTTPException) as error:
        api.get_stock_history("ZZZZ")

    assert error.value.status_code == 404
