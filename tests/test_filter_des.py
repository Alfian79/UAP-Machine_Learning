from pathlib import Path

import pandas as pd

from scripts.filter_des import extract_des_tickers, normalize_ticker


def test_normalize_ticker():
    assert normalize_ticker(" bris ") == "BRIS"
    assert normalize_ticker(None) is None


def test_extract_des_tickers_from_workbook(tmp_path: Path):
    workbook = tmp_path / "sample.xlsx"
    frame = pd.DataFrame(
        [
            [None, "No.", "Kode Saham", "Nama"],
            [None, 1, "BRIS", "Bank Syariah Indonesia"],
            [None, 2, "TLKM", "Telkom"],
            ["II.", "A.", "Energi", None],
        ]
    )
    frame.to_excel(workbook, index=False, header=False)
    assert extract_des_tickers(workbook) == {"BRIS", "TLKM"}
