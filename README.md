# Shariah Stock Volatility Forecasting and Risk Classification

Proyek Ujian Akhir Praktikum Machine Learning — Informatics Laboratory, Universitas Muhammadiyah Malang.

## Deskripsi

Aplikasi web untuk mempelajari dan memperkirakan volatilitas saham yang tercantum dalam Daftar Efek Syariah (DES) OJK, kemudian menyajikan interpretasi tingkat risiko berdasarkan hasil prediksi.

Penelitian membandingkan dua model Deep Learning untuk data runtun waktu:
- Long Short-Term Memory (LSTM)
- Gated Recurrent Unit (GRU)

**Status proyek:** fondasi data dan API unggah/filter sedang dibangun. Belum ada model terlatih atau hasil evaluasi yang diklaim.

## Tujuan

1. Memungkinkan pengguna mengunggah dataset saham mentah dan dokumen DES terbaru melalui dashboard.
2. Memvalidasi file dan menyaring saham berdasarkan kode yang tercantum pada dokumen DES yang diunggah.
3. Menyediakan file hasil filter dan laporan audit yang dapat diunduh.
4. Membentuk data time-series dengan urutan waktu yang benar.
5. Membandingkan LSTM dan GRU tanpa data leakage.
6. Menyajikan prediksi volatilitas dan kategori risiko melalui aplikasi web.

## Rencana teknologi

- Python 3.10+
- pandas, NumPy, scikit-learn
- TensorFlow / Keras
- FastAPI untuk backend API
- HTML, CSS, dan JavaScript untuk frontend Custom Web
- Plotly.js untuk visualisasi

## Alur aplikasi yang direncanakan

1. Pengguna mengunggah CSV saham mentah dan workbook DES OJK melalui dashboard.
2. Backend memeriksa format file, kolom wajib, tanggal, dan struktur workbook.
3. Sistem mencocokkan kode saham pada CSV dengan kode saham dalam DES.
4. Dashboard menampilkan ringkasan data mentah, jumlah kode DES, ticker cocok/tidak cocok, dan ringkasan data hasil filter.
5. Pengguna mengunduh CSV hasil filter beserta laporan audit.
6. Dataset hasil filter diteruskan ke pipeline preprocessing dan model LSTM/GRU.

Proses filter dibuat generik: tidak mengunci nama file atau periode DES tertentu. Label periode DES dimasukkan pengguna saat upload. Dataset mentah tidak ditimpa.

## Struktur repository

```text
.
├── data/
│   ├── raw/
│   ├── interim/
│   └── processed/
├── scripts/
│   └── filter_des.py       # Mesin filter yang dapat dipakai CLI dan API
├── src/
│   └── stock_risk/
│       ├── api/             # FastAPI
│       ├── data/            # Validasi dan pengolahan data
│       ├── features/
│       ├── preprocessing/
│       └── models/
├── tests/
├── notebooks/
├── docs/
├── requirements.txt
└── README.md
```

## Menjalankan backend API

Buat virtual environment dan instal dependensi:

```bash
python -m venv .venv
```

Windows PowerShell:

```powershell
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn src.stock_risk.api.app:app --reload
```

Setelah server berjalan:
- Health check: `http://127.0.0.1:8000/health`
- Dokumentasi API interaktif: `http://127.0.0.1:8000/docs`
- Endpoint upload dan filter: `POST /api/data/filter`

Endpoint menerima:
- `stock_csv`: dataset saham mentah (.csv)
- `des_excel`: workbook DES (.xlsx atau .xls)
- `des_period`: label periode DES, misalnya "DES Periode II 2026"

Respons berupa ZIP yang berisi CSV hasil filter, daftar ticker cocok/tidak cocok, dan laporan JSON. Dashboard nantinya akan menggunakan endpoint yang sama dan menyajikan isi laporan dalam tampilan yang lebih mudah dibaca.

## Menjalankan filter melalui command line

```bash
python scripts/filter_des.py --input data/raw/idx-stock-features.csv --des data/raw/des-p2-2026.xlsx --label "DES Periode II 2026" --prefix des-p2-2026
```

Detail penggunaan dan batasan metodologi ada di [docs/data_filtering.md](docs/data_filtering.md).

## Pipeline preprocessing time-series

Rancangan preprocessing dan pencegahan data leakage didokumentasikan di [docs/preprocessing.md](docs/preprocessing.md). Implementasi awal tersedia di `src/stock_risk/preprocessing/pipeline.py`, dengan pengujian di `tests/test_preprocessing.py`. Pipeline menggunakan window 30 hari, target volatilitas terealisasi 5 hari berikutnya, 14 fitur numerik, pembagian kronologis, dan scaler yang hanya di-fit pada training. Jumlah sampel aktual harus dihitung dari file hasil filter yang dipakai; belum ada hasil training atau metrik model yang diklaim.

## Batasan metodologi DES

Filter ini menunjukkan kecocokan ticker dengan snapshot DES yang diunggah. DES periode terbaru tidak boleh digunakan untuk menyimpulkan status syariah saham pada seluruh histori masa lalu. Untuk label syariah historis yang akurat, dibutuhkan arsip DES untuk setiap periode beserta tanggal efektifnya, lalu status saham dicocokkan terhadap tanggal perdagangan.

Dataset sumber juga dapat memiliki survivorship bias apabila hanya mencakup saham yang masih aktif atau likuid saat dataset dibuat. Batasan ini harus dicatat dalam laporan penelitian.

## Rencana metodologi model

1. Audit kualitas dan cakupan data hasil filter.
2. Susun target volatilitas masa depan dari return pada horizon yang ditetapkan.
3. Urutkan observasi per ticker dan tanggal.
4. Pisahkan train/validation/test secara kronologis.
5. Fit scaler hanya pada data training.
6. Bentuk window historis per ticker tanpa mencampur saham.
7. Latih dan evaluasi LSTM serta GRU pada periode pengujian yang sama.

Parameter window, horizon prediksi, definisi volatilitas, dan ambang kategori risiko akan ditetapkan serta didokumentasikan sebelum training.

## Lisensi dan atribusi

Lisensi kode proyek akan ditentukan kemudian. Dataset pihak ketiga tetap mengikuti lisensi dan ketentuan atribusi dari pemilik sumbernya.
