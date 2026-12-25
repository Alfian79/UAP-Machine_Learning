# Shariah Stock Volatility Forecasting and Risk Classification

Proyek Ujian Akhir Praktikum Machine Learning — Informatics Laboratory, Universitas Muhammadiyah Malang.

## Deskripsi

Aplikasi web untuk mempelajari dan memperkirakan volatilitas saham yang tercantum dalam Daftar Efek Syariah (DES) OJK, kemudian menyajikan interpretasi tingkat risiko berdasarkan hasil prediksi.

Penelitian membandingkan dua model Deep Learning untuk data runtun waktu:
- Long Short-Term Memory (LSTM)
- Gated Recurrent Unit (GRU)

**Status proyek:** tahap fondasi repository dan perancangan pipeline. Belum ada model terlatih atau hasil evaluasi yang diklaim.

## Tujuan

1. Menyiapkan dataset saham dan metadata DES dengan proses yang dapat ditelusuri.
2. Membentuk data time-series dengan urutan waktu yang benar.
3. Mencegah data leakage melalui pemisahan data kronologis dan preprocessing yang hanya di-fit pada data training.
4. Membandingkan LSTM dan GRU menggunakan metrik yang sesuai.
5. Menyediakan dasar aplikasi web yang responsif dan mudah dipahami.

## Rencana teknologi

- Python 3.10+
- pandas, NumPy, scikit-learn
- TensorFlow / Keras
- FastAPI untuk backend API
- HTML, CSS, dan JavaScript untuk frontend (Custom Web)
- Plotly.js untuk visualisasi (akan ditetapkan saat tahap UI)

## Struktur repository

```text
.
├── data/
│   ├── raw/              # Data sumber; tidak di-commit
│   ├── interim/          # Hasil antara; tidak di-commit
│   └── processed/        # Dataset siap eksperimen; tidak di-commit
├── notebooks/            # Eksplorasi dan eksperimen bertahap
├── src/
│   └── stock_risk/
│       ├── data/          # Validasi, pembersihan, dan pemuatan data
│       ├── features/      # Pembuatan target dan fitur time-series
│       ├── preprocessing/ # Split kronologis, scaling, windowing
│       └── models/        # Implementasi LSTM dan GRU (tahap berikutnya)
├── tests/                 # Pengujian pipeline
├── docs/                  # Catatan metodologi dan keputusan penelitian
├── .gitignore
├── pyproject.toml
└── README.md
```

## Sumber data dan batasan

Dataset fitur saham IDX dan dokumen DES OJK akan dicatat sumber, tanggal akses, periode berlaku, serta lisensinya di dokumentasi. Daftar DES Periode II 2026 hanya dapat mendukung label keanggotaan pada periode tersebut; daftar itu tidak boleh dianggap berlaku untuk seluruh histori 2015–2026. Pencocokan historis memerlukan arsip DES sesuai tanggal efektif masing-masing periode.

Dataset mentah dan file besar tidak disimpan di Git. Letakkan file lokal pada folder `data/raw/` sesuai petunjuk dokumentasi.

## Rencana metodologi pipeline

1. Validasi skema dan kualitas data.
2. Audit keanggotaan DES berdasarkan tanggal efektif.
3. Hitung target volatilitas masa depan dari return, bukan menggunakan nilai masa depan sebagai fitur.
4. Urutkan observasi per ticker dan tanggal.
5. Pisahkan train/validation/test secara kronologis.
6. Fit scaler hanya pada data training.
7. Bentuk window historis per ticker tanpa mencampur urutan antar saham.
8. Evaluasi LSTM dan GRU pada periode yang sama.

Detail parameter (panjang window, horizon, definisi volatilitas, dan ambang kategori risiko) akan ditetapkan dan didokumentasikan sebelum training.

## Menjalankan proyek

Petunjuk instalasi dan perintah menjalankan pipeline akan ditambahkan setelah fondasi kode dan dependensi ditetapkan.

## Lisensi dan atribusi

Lisensi kode proyek akan ditentukan kemudian. Dataset pihak ketiga tetap mengikuti lisensi dan ketentuan atribusi dari pemilik sumbernya.


## Reproducible DES filtering

The raw-to-DES filtering step is implemented in `scripts/filter_des.py`. See [docs/data_filtering.md](docs/data_filtering.md) for input placement, installation, commands, generated reports, and the historical DES limitation.

Quick start (after placing the raw CSV and OJK DES workbook in `data/raw/`):

```bash
pip install -r requirements.txt
python scripts/filter_des.py --input data/raw/idx-stock-features.csv --des data/raw/des-p2-2026.xlsx
```

The script preserves the source columns and creates the filtered CSV plus an auditable JSON report. It does not modify the raw CSV.
