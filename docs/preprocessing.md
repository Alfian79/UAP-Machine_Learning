# Pipeline preprocessing time-series

## Tujuan

Modul `src/stock_risk/preprocessing/pipeline.py` menyiapkan CSV hasil filter DES untuk eksperimen LSTM dan GRU. File sumber Aethereal Data tetap diperlakukan sebagai dataset eksternal; pipeline ini hanya memvalidasi dan mentransformasikan kolom yang sudah tersedia, bukan membuat ulang indikator milik penyedia dataset.

## Spesifikasi saat ini

- Jendela input: 30 observasi perdagangan per ticker.
- Horizon target: 5 observasi perdagangan berikutnya.
- Fitur numerik: 14 fitur.
- Pembagian: 70% train, 15% validation, 15% test berdasarkan tanggal perdagangan unik secara kronologis.
- Scaler: `StandardScaler`, di-fit hanya pada window training.
- Kategori risiko: Low, Medium, High; ambang persentil 33,33 dan 66,67 dihitung hanya dari target training.

## Fitur input

1. `ret_1d`
2. `ret_5d`
3. `ret_20d`
4. `vol_20d`
5. `rsi_14`
6. `drawdown`
7. `beta_60d`
8. `corr_60d`
9. `rel_strength_20d`
10. `close_sma20_ratio` = `close / sma_20 - 1`
11. `close_sma50_ratio` = `close / sma_50 - 1`
12. `close_sma200_ratio` = `close / sma_200 - 1`
13. `log_volume` = `log1p(volume)`
14. `log_avg_value_20d` = `log1p(avg_value_20d_idr)`

Kolom `date` dan `ticker` menjadi identitas waktu dan kelompok, bukan fitur numerik. `value_idr` dan `close_usd` tidak digunakan pada rancangan awal karena berpotensi redundan dengan fitur lain.

## Definisi target

Untuk setiap ticker dan tanggal asal t, target memakai lima nilai `ret_1d` setelah tanggal t:

```
future_volatility_5d = sqrt((252 / 5) * sum(r_(t+1)^2, ..., r_(t+5)^2))
```

Ini adalah volatilitas terealisasi tahunan berbasis jumlah kuadrat return harian. Lima return masa depan hanya digunakan untuk label target, tidak pernah menjadi fitur input. Target tidak dapat dibuat untuk lima baris terakhir setiap ticker atau jika salah satu return masa depan tidak tersedia.

## Pencegahan data leakage

- Urutan dan pembuatan window dilakukan per ticker; sequence tidak pernah menyambungkan dua saham.
- Batas train/validation/test ditentukan dari tanggal perdagangan unik secara global.
- Seluruh lima tanggal target harus berada di dalam split yang sama. Window yang melintasi batas split dibuang.
- Window validation dan test boleh memakai histori sebelum periode evaluasi sebagai konteks, seperti kondisi penggunaan model di dunia nyata.
- Scaler hanya di-fit dari fitur dalam window training.
- Ambang kategori risiko dihitung dari target training dan digunakan tetap pada validation/test.

## Missing values dan anomali

Window yang mengandung nilai non-finite pada fitur input tidak digunakan. Baris sumber tidak ditimpa dan tidak dilakukan imputasi nol otomatis. Target yang tidak memiliki lima return masa depan lengkap tidak digunakan. Tidak ada clipping atau penghapusan outlier otomatis; investigasi anomali harga/return tetap diperlukan sebelum menetapkan kebijakan koreksi.

## Cara penggunaan

Dari root repository, pastikan dependensi terpasang:

```powershell
pip install -r requirements.txt
```

Jalankan pipeline terhadap file hasil filter:

```powershell
python scripts/prepare_dataset.py --input "data/interim/filtered-stock-features-des-periode-i-2026.csv" --output-dir data/processed
```

Sesuaikan path input dengan lokasi CSV hasil ekstraksi ZIP. Script menghasilkan `stock_time_series.npz` dan `preprocessing-report.json`. File sumber tidak ditimpa.

Contoh pemanggilan:

```python
import pandas as pd
from src.stock_risk.preprocessing.pipeline import prepare_time_series

filtered = pd.read_csv("path/to/filtered-stock-features.csv")
prepared = prepare_time_series(filtered, window_size=30, horizon=5)

print(prepared.X_train.shape)
print(prepared.X_validation.shape)
print(prepared.X_test.shape)
print(prepared.audit)
```

Bentuk array X adalah `(jumlah_sampel, 30, 14)`; y berisi target volatilitas numerik. Label risiko tersedia pada `risk_train`, `risk_validation`, dan `risk_test`.

## Pengujian

Tes otomatis tersedia di `tests/test_preprocessing.py`. Jalankan dari root repository:

```powershell
pytest -q
```

Jumlah sampel aktual untuk dataset DES harus diperoleh dengan menjalankan pipeline pada file hasil filter yang dipilih. Jangan mengasumsikan jumlah sampel dari jumlah baris CSV karena window, target masa depan, dan missing values akan mengurangi jumlah sampel yang dapat digunakan.
