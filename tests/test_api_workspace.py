from pathlib import Path

import pandas as pd

from src.stock_risk.api import app as api


def test_workspace_without_upload_uses_read_only_project_baseline(tmp_path, monkeypatch):
    baseline = tmp_path / "baseline.csv"
    pd.DataFrame({
        "date": ["2026-12-15", "2026-12-15"],
        "ticker": ["AAA", "BBB"],
    }).to_csv(baseline, index=False)
    monkeypatch.setattr(api, "DEFAULT_DATASET", baseline)
    monkeypatch.setattr(api, "get_user_workspace", lambda user, token: {"id": "workspace-a", "name": "Workspace A"})
    monkeypatch.setattr(api, "_workspace_record", lambda workspace_id, token: None)

    frame, metadata, record, workspace = api.get_workspace_dataset_context({"id": "user-a"}, "token-a")

    assert set(frame["ticker"]) == {"AAA", "BBB"}
    assert metadata["source_type"] == "project_baseline"
    assert record is None
    assert workspace["id"] == "workspace-a"


def test_active_dataset_is_cached_inside_its_own_workspace(tmp_path, monkeypatch):
    csv_bytes = b"date,ticker,close\n2026-12-15,AAA,100\n"
    record = {
        "id": "dataset-a",
        "workspace_id": "workspace-a",
        "stock_object_path": "workspace-a/dataset-a/filtered-stock-features.csv",
        "dataset_name": "DES I 2026",
        "des_period_label": "DES I 2026",
        "row_count": 1,
        "ticker_count": 1,
        "latest_data_date": "2026-12-15",
        "created_at": "2026-12-16T00:00:00Z",
        "metadata": {},
    }
    monkeypatch.setattr(api, "WORKSPACE_CACHE_DIR", tmp_path / "cache")
    monkeypatch.setattr(api, "get_user_workspace", lambda user, token: {"id": "workspace-a", "name": "Workspace A"})
    monkeypatch.setattr(api, "_workspace_record", lambda workspace_id, token: record)
    monkeypatch.setattr(api, "_storage_object", lambda path, token: csv_bytes)

    frame, metadata, loaded_record, workspace = api.get_workspace_dataset_context({"id": "user-a"}, "token-a")

    assert frame.iloc[0]["ticker"] == "AAA"
    assert metadata["dataset_name"] == "DES I 2026"
    assert loaded_record["id"] == "dataset-a"
    assert workspace["id"] == "workspace-a"
    assert (tmp_path / "cache" / "workspace-a" / "dataset-a.csv").is_file()


def test_workspace_cache_paths_do_not_overlap_between_users(tmp_path, monkeypatch):
    cache = tmp_path / "cache"
    record_a = {
        "id": "dataset-a", "stock_object_path": "workspace-a/dataset-a/data.csv",
        "dataset_name": "A", "des_period_label": "A", "metadata": {},
    }
    record_b = {
        "id": "dataset-b", "stock_object_path": "workspace-b/dataset-b/data.csv",
        "dataset_name": "B", "des_period_label": "B", "metadata": {},
    }
    workspaces = {"user-a": {"id": "workspace-a"}, "user-b": {"id": "workspace-b"}}
    records = {"workspace-a": record_a, "workspace-b": record_b}
    files = {
        record_a["stock_object_path"]: b"date,ticker,close\n2026-12-15,AAA,100\n",
        record_b["stock_object_path"]: b"date,ticker,close\n2026-12-15,BBB,200\n",
    }
    monkeypatch.setattr(api, "WORKSPACE_CACHE_DIR", cache)
    monkeypatch.setattr(api, "get_user_workspace", lambda user, token: workspaces[user["id"]])
    monkeypatch.setattr(api, "_workspace_record", lambda workspace_id, token: records[workspace_id])
    monkeypatch.setattr(api, "_storage_object", lambda path, token: files[path])

    frame_a, *_ = api.get_workspace_dataset_context({"id": "user-a"}, "token-a")
    frame_b, *_ = api.get_workspace_dataset_context({"id": "user-b"}, "token-b")

    assert frame_a.iloc[0]["ticker"] == "AAA"
    assert frame_b.iloc[0]["ticker"] == "BBB"
    assert (cache / "workspace-a" / "dataset-a.csv").is_file()
    assert (cache / "workspace-b" / "dataset-b.csv").is_file()


def test_stock_history_uses_authenticated_workspace_dataset(monkeypatch):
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
    monkeypatch.setattr(api, "get_workspace_dataset_context", lambda user, token: (frame, {}, None, {"id": "workspace-a"}))

    result = api.get_stock_history("aaa", user={"id": "user-a"}, authorization="Bearer token-a")

    assert result["ticker"] == "AAA"
    assert len(result["records"]) == 2
    assert result["summary"]["latest_close"] == 105.0


def test_stock_history_rejects_unknown_ticker_in_current_workspace(monkeypatch):
    frame = pd.DataFrame({"date": ["2026-12-15"], "ticker": ["AAA"]})
    monkeypatch.setattr(api, "get_workspace_dataset_context", lambda user, token: (frame, {}, None, {"id": "workspace-a"}))

    try:
        api.get_stock_history("ZZZZ", user={"id": "user-a"}, authorization="Bearer token-a")
        assert False, "Expected HTTPException"
    except api.HTTPException as error:
        assert error.status_code == 404


def test_store_workspace_dataset_uploads_into_workspace_and_uses_atomic_rpc(tmp_path, monkeypatch):
    filtered = tmp_path / "filtered.csv"
    filtered.write_text("date,ticker,close\\n2026-12-15,AAA,100\\n", encoding="utf-8")
    uploaded = []
    requests = []
    monkeypatch.setattr(api, "get_user_workspace", lambda user, token: {"id": "workspace-a", "name": "Workspace A"})
    monkeypatch.setattr(api, "_upload_storage_object", lambda path, content, mime, token: uploaded.append((path, mime)))
    monkeypatch.setattr(api, "supabase_user_request", lambda path, token, **kwargs: requests.append((path, kwargs)))

    result = api.store_workspace_dataset(
        user={"id": "user-a"},
        token="token-a",
        filtered_path=filtered,
        raw_stock=b"raw csv",
        des_file=b"des workbook",
        des_extension=".xlsx",
        metadata={
            "dataset_name": "DES II 2026",
            "des_period_label": "DES II 2026",
            "rows": 1,
            "total_tickers": 1,
            "latest_data_date": "2026-12-15",
            "source_stock_file": "stocks.csv",
            "source_des_file": "des.xlsx",
        },
        report={"filter": {"matched_tickers": 1}},
    )

    assert len(uploaded) == 4
    assert all(path.startswith("workspace-a/") for path, _mime in uploaded)
    assert requests[0][0] == "/rest/v1/rpc/activate_workspace_dataset"
    assert requests[0][1]["payload"]["p_workspace_id"] == "workspace-a"
    assert requests[0][1]["payload"]["p_uploaded_by"] == "user-a"
    assert result["workspace_id"] == "workspace-a"
    assert result["dataset_id"] in uploaded[0][0]
