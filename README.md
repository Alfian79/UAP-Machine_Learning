# EquityLens — Shariah Stock Volatility Forecasting and Risk Classification

Proyek Ujian Akhir Praktikum Machine Learning, Informatics Laboratory, Universitas Muhammadiyah Malang.

**Dino Alfian Zamri — 202310370311329** · Data tabular (numerik, runtun waktu)

## Live Demo

Link: https://uap-machinelearning-production.up.railway.app/#models

## Deskripsi Proyek

**Latar belakang.** Investor saham syariah perlu mengetahui seberapa besar harga suatu saham cenderung berfluktuasi, bukan hanya harganya saat ini.

**Tujuan.**
1. Memperkirakan volatilitas tahunan saham untuk 5 hari bursa berikutnya.
2. Mengelompokkan hasilnya menjadi risiko Rendah, Sedang, atau Tinggi.
3. Membandingkan model LSTM dan GRU pada data dan periode uji yang sama.
4. Menyediakan aplikasi web multi-pengguna dengan workspace terpisah per akun.

## Dataset

- **Sumber:** [IDX Stock Features — Aethereal Data](https://dataset.aethereal.top/datasets/idx-stock-features), lisensi CC BY 4.0, diturunkan dari data harian Yahoo Finance.
- **Data yang dipakai:** 190.579 baris, 19 kolom, 73 saham, 2 Januari 2015 sampai 15 Desember 2026, setelah disaring dengan Daftar Efek Syariah (DES) OJK.
- **Augmentasi:** tidak dipakai, karena jumlah data sudah memenuhi syarat.
- **Sitasi:** Aethereal (2026). IDX Stock Features [Data set]. Aethereal Data.

## Preprocessing

- 14 fitur: return 1/5/20 hari, volatilitas 20 hari, RSI, drawdown, beta, korelasi, relative strength, rasio harga terhadap SMA 20/50/200, log volume, dan log nilai transaksi.
- Target: volatilitas terealisasi 5 hari berikutnya, `sqrt(252/5 × Σ return²)`.
- Jendela input 30 hari per saham.
- Pembagian kronologis: training 121.355 sampel (sampai April 2023), validation 30.639 (sampai Februari 2025), test 31.068 (sampai Desember 2026).
- Scaler dan batas kelas risiko (kuantil 1/3 = 0,2416 dan 2/3 = 0,4161) dihitung **hanya dari data training**.

## Model

| Bagian | Isi |
|---|---|
| Lapisan rekuren | LSTM 64 unit atau GRU 64 unit |
| Regularisasi | Dropout 0,2 |
| Dense | 32 unit, ReLU |
| Output | 1 unit, softplus (hasil selalu positif) |
| Loss dan optimizer | Huber, Adam 0,001 |
| Callback | ModelCheckpoint, EarlyStopping (patience 6), ReduceLROnPlateau |

## Hasil dan Analisis

| Model | MAE | RMSE | Accuracy | Precision (macro) | Recall (macro) | F1 (macro) |
|---|---|---|---|---|---|---|
| LSTM | **0,1839** | **0,2824** | 0,5076 | **0,5807** | 0,4975 | 0,4912 |
| GRU | 0,1873 | 0,2858 | **0,5144** | 0,5720 | **0,5032** | **0,5007** |
| Baseline: `vol_20d` terakhir | 0,2153 | 0,3094 | 0,5146 | – | – | 0,4970 |

![Perbandingan model](docs/images/model_comparison.png)

![Kurva training](docs/images/training_curves.png)

- LSTM lebih baik untuk memperkirakan angka volatilitas; GRU sedikit lebih baik untuk klasifikasi. Selisih keduanya kecil.
- Dibanding baseline, kedua model menurunkan MAE sekitar 13–15%, tetapi akurasi klasifikasi kelas risiko hampir sama dengan baseline.
- Kelas Rendah paling sulit dikenali (recall sekitar 0,27–0,29).
- Validation loss terendah dicapai pada epoch 3 (LSTM) dan 4 (GRU), lalu cenderung naik sementara training loss turun. Early stopping dipakai untuk mencegah overfitting.

## Fitur Aplikasi

- Ringkasan pasar, grafik harga, volatilitas, dan RSI per saham.
- Prediksi LSTM dan GRU berdampingan.
- **Explainable AI:** 5 fitur paling berpengaruh per prediksi dengan metode occlusion.
- Evaluasi model: metrik, kurva training, dan confusion matrix.
- Unggah dataset dan dokumen DES, lalu unduh dataset aktif.
- Login email/password dan Google (Supabase), profil, dan workspace terpisah per akun.

## Instalasi dan Menjalankan

Python 3.10 atau lebih baru.

```bash
git clone -b dashboard-redesign https://github.com/Alfian79/UAP-Machine_Learning.git
cd UAP-Machine_Learning
python -m venv .venv
.venv\Scripts\activate          # Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
copy .env.example .env          # Linux/macOS: cp .env.example .env
uvicorn src.stock_risk.api.app:app --reload
```

Isi `SUPABASE_URL` dan `SUPABASE_PUBLISHABLE_KEY` pada `.env`, lalu buka http://127.0.0.1:8000.

Dengan PDM: `pdm install`, lalu `pdm run uvicorn src.stock_risk.api.app:app`.

### Setup Supabase

Jalankan file pada `supabase/migrations/` secara berurutan di SQL Editor, aktifkan provider Email (dan Google bila dipakai), lalu daftarkan URL aplikasi pada Authentication → URL Configuration.

### Training ulang

```bash
pip install -r requirements-train.txt
python scripts/prepare_dataset.py --input data/interim/filtered-stock-features-des-periode-i-2026.csv
python scripts/train_models.py
python scripts/export_weights.py
python scripts/plot_results.py
pytest
```

Server memakai bobot hasil ekspor dengan perhitungan NumPy, sehingga tidak memerlukan TensorFlow. Kesamaannya dengan Keras diuji di `tests/test_numpy_inference.py`.

## Struktur Proyek

```text
src/stock_risk/   API, preprocessing, model, inference
frontend/         HTML, CSS, JavaScript
scripts/          filter DES, preprocessing, training, ekspor bobot
models/trained/   model, bobot, metrik, riwayat training
data/             dataset hasil filter dan array siap latih
supabase/         migrasi database dan aturan akses
tests/            pengujian
```

## Batasan

- Prediksi adalah estimasi volatilitas, bukan arah harga atau rekomendasi investasi.
- Filter DES memakai satu periode, sehingga tidak membuktikan status syariah sepanjang histori.
- Dataset hanya memuat saham yang masih aktif (survivorship bias).
- Terdapat nilai `vol_20d` ekstrem (maksimum sekitar 53,5) yang belum ditangani.
- Unggah dataset baru tidak melatih ulang model.

Detail: [filter DES](docs/data_filtering.md) · [preprocessing](docs/preprocessing.md) · [arsitektur multi-pengguna](docs/multi_user_auth_architecture.md)
