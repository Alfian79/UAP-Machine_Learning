# EquityLens — Shariah Stock Volatility Analytics

Proyek Ujian Akhir Praktikum Machine Learning — Informatics Laboratory, Universitas Muhammadiyah Malang.

EquityLens adalah dashboard analisis risiko volatilitas saham Indonesia yang menggabungkan data universe saham berbasis dokumen Daftar Efek Syariah (DES) OJK dengan model Deep Learning LSTM dan GRU.

## Fitur aplikasi

- **Market Overview**: jumlah saham, observasi historis, tanggal data terakhir, median volatilitas, dan saham dengan volatilitas historis tertinggi.
- **Stock Analysis**: pencarian ticker manual, validasi kode saham, grafik harga penutupan, SMA 20/50, volatilitas historis 20 hari, RSI, volume, dan estimasi volatilitas 5 hari bursa menggunakan LSTM serta GRU.
- **Model Performance**: perbandingan MAE/RMSE, metrik klasifikasi risiko, dan confusion matrix.
- **Data Workspace**: unggah dataset saham CSV dan workbook DES XLSX/XLS. Hasil filter disimpan pada Supabase Storage privat dan diaktifkan hanya untuk workspace pengguna yang mengunggahnya.
- **Profil akun**: nama profil dapat diperbarui, foto Google dipakai jika identitas Google terhubung, dan foto profil dapat diunggah sendiri (PNG/JPG/WEBP, maksimal 2 MB).
- **Unduh dataset aktif**: dataset yang sedang digunakan tetap dapat diunduh untuk audit atau pengolahan lanjutan.

## Teknologi

- Python, pandas, NumPy
- TensorFlow / Keras (LSTM dan GRU)
- FastAPI
- HTML, CSS, JavaScript, Chart.js

## Menjalankan aplikasi secara lokal

Aktifkan virtual environment dan instal dependensi:

```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn src.stock_risk.api.app:app --reload
```

Buka dashboard pada `http://127.0.0.1:8000`.

Endpoint penting:
- `GET /` — dashboard
- `GET /health` — status API
- `GET /api/workspace/current` — workspace pribadi pengguna yang sedang login
- `GET /api/data/active` — metadata dataset aktif milik workspace pengguna
- `GET /api/stocks` — daftar ticker dari dataset aktif
- `GET /api/market/overview` — ringkasan pasar dan volatilitas
- `GET /api/stocks/{ticker}/history` — riwayat harga dan indikator
- `POST /api/predict` — prediksi volatilitas LSTM dan GRU
- `POST /api/data/filter` — filter DES dan aktivasi dataset baru
- `GET /api/data/download` — unduh dataset aktif
- `GET /api/models/metrics` — metrik evaluasi model

Dokumentasi API tersedia di `http://127.0.0.1:8000/docs`.

## Cara memperbarui dataset melalui dashboard

1. Buka menu **Data Workspace**.
2. Pilih dataset saham mentah berformat CSV.
3. Pilih workbook DES OJK berformat XLSX atau XLS.
4. Isi label periode DES, misalnya `DES Periode II 2026`.
5. Tekan **Filter dan aktifkan dataset**.
6. Tunggu validasi selesai. Jika berhasil, dashboard otomatis memuat ulang daftar ticker, ringkasan pasar, dan grafik dari dataset baru.
7. Buka **Analisis Saham** untuk memilih atau mengetik ticker yang ada pada universe baru.

Dataset awal proyek digunakan sebagai fallback read-only. Setiap akun memiliki workspace pribadi; file hasil filter, CSV sumber, dokumen DES, dan laporan disimpan pada bucket privat `equitylens-workspaces` dengan path berdasarkan ID workspace. Cache lokal FastAPI berada di `data/workspace-cache/` dan hanya digunakan setelah hak akses workspace diverifikasi melalui Supabase.

Semua endpoint data pengguna memerlukan `Authorization: Bearer <access_token>` dari sesi Supabase. Jangan menguji endpoint dataset dengan membuka URL langsung di tab browser; dashboard menambahkan token secara otomatis. Unduhan CSV juga dilakukan melalui JavaScript agar header autentikasi ikut dikirim.

### Persyaratan kompatibilitas data

CSV harus mempunyai kolom fitur historis yang digunakan model, termasuk `date`, `ticker`, `close`, `volume`, `vol_20d`, `sma_20`, `sma_50`, `sma_200`, `ret_1d`, `ret_5d`, `ret_20d`, `rsi_14`, `drawdown`, `beta_60d`, `corr_60d`, `rel_strength_20d`, dan `avg_value_20d_idr`. Jika kolom wajib tidak tersedia, sistem menolak aktivasi dan mempertahankan dataset aktif sebelumnya.

## Cara kerja model

- Input: 30 observasi perdagangan historis per ticker.
- Fitur: 14 fitur numerik yang sama dengan pipeline training.
- Model: LSTM dan GRU.
- Output: estimasi volatilitas tahunan terealisasi untuk 5 hari perdagangan berikutnya.
- Kategori risiko: Rendah, Sedang, Tinggi berdasarkan ambang kuantil yang dihitung pada data training.

**Penting:** mengganti atau mengunggah dataset tidak otomatis melatih ulang model. Bobot LSTM/GRU dan scaler yang digunakan tetap artefak training yang sudah tersedia. Dataset baru hanya dapat diprediksi jika format fiturnya kompatibel dan memiliki setidaknya 30 observasi valid serta tanggal yang cukup mutakhir. Proses retraining harus dilakukan terpisah melalui pipeline training.

## Batasan metodologi dan penggunaan

- Filter DES mencocokkan ticker dengan snapshot dokumen DES yang diunggah. Snapshot periode tertentu tidak membuktikan bahwa suatu saham berstatus syariah pada seluruh tanggal historisnya. Analisis status historis memerlukan arsip DES dan tanggal efektif setiap periode.
- Dataset sumber dapat memiliki survivorship bias apabila hanya mencakup saham yang masih aktif atau likuid saat dataset dibuat.
- Volatilitas historis dan prediksi volatilitas bukan prediksi arah harga atau rekomendasi beli/jual.
- Setiap akun menggunakan satu workspace pribadi pada tahap ini. Pemilih workspace tidak ditampilkan sampai fitur multi-workspace benar-benar tersedia.
- Dataset unggahan disimpan di Supabase Storage privat; RLS memeriksa keanggotaan workspace. File cache server dipisahkan berdasarkan workspace ID dan bukan sumber data utama.
- Dataset baseline proyek sama untuk semua akun dan bersifat read-only. Dataset yang diunggah pengguna tidak mengubah baseline atau dataset milik akun lain.

## Struktur proyek

```text
frontend/                  # Dashboard HTML, CSS, JavaScript
models/trained/             # Artefak model dan metrik
data/interim/               # Dataset baseline hasil filter DES
data/processed/             # Array preprocessing dan laporan
data/workspace-cache/       # Cache privat per workspace (di-ignore Git)
scripts/filter_des.py       # Mesin filter DES
src/stock_risk/api/         # FastAPI
src/stock_risk/inference/   # Prediksi LSTM dan GRU
tests/                      # Pengujian
reports/                    # Audit dan evaluasi eksperimen
```

## Atribusi data

Dataset saham dan dokumen DES mengikuti lisensi serta ketentuan atribusi dari masing-masing sumber. Status syariah mengacu pada dokumen DES OJK yang diunggah pengguna.
