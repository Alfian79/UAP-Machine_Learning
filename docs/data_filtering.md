# Panduan Filter Dataset Saham Berdasarkan DES OJK

## Tujuan

Script `scripts/filter_des.py` menyaring data saham IDX berdasarkan kode saham yang ditemukan pada workbook DES OJK. Proses ini sengaja disimpan di repository agar dapat diulang dan diperlihatkan saat demo.

## File input

Simpan file sumber di lokasi berikut (nama file boleh berbeda):

- CSV mentah: `data/raw/idx-stock-features.csv`
- Workbook DES OJK: `data/raw/des-p2-2026.xlsx`

Folder `data/raw/` tidak di-commit karena berisi file data sumber.

## Instalasi

Jalankan dari root repository:

```bash
python -m venv .venv
```

Windows PowerShell:

```powershell
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

## Menjalankan filter

```bash
python scripts/filter_des.py --input data/raw/idx-stock-features.csv --des data/raw/des-p2-2026.xlsx
```

Jika nama sheet bukan sheet pertama:

```bash
python scripts/filter_des.py --input data/raw/idx-stock-features.csv --des data/raw/des-p2-2026.xlsx --sheet "Nama Sheet"
```

## Output

- `data/processed/idx-stock-features-des-p2-2026.csv`: dataset setelah filter.
- `reports/des-p2-2026-filter-report.json`: ringkasan jumlah baris/kolom, ticker cocok/tidak cocok, rentang tanggal, duplikasi, dan missing value.
- `reports/des-p2-2026-matched-tickers.csv`: daftar ticker yang cocok.
- `reports/des-p2-2026-unmatched-tickers.csv`: daftar ticker dataset yang tidak ditemukan pada DES.

Output laporan dibuat ulang setiap script dijalankan.

## Cara membaca hasil

Jumlah baris dan kolom sebelum filter berasal dari CSV mentah. Jumlah baris setelah filter adalah seluruh observasi pada ticker yang kodenya ditemukan dalam DES. Kolom sumber dipertahankan; script tidak menghapus fitur atau mengimputasi missing value.

## Batasan metodologis yang wajib ditulis

Workbook yang digunakan saat ini adalah DES Periode II 2026. Dengan demikian, hasil filter hanya menyatakan bahwa ticker tersebut ditemukan pada dokumen DES yang dipakai. Ini **bukan** bukti bahwa ticker tersebut berstatus syariah pada seluruh tanggal historis 2015–2026.

Untuk penelitian historis yang bebas dari kesalahan klasifikasi waktu, kumpulkan arsip DES untuk setiap periode beserta tanggal efektifnya, lalu cocokkan status ticker terhadap tanggal perdagangan. Jangan menggunakan DES terbaru untuk memberi label mundur ke seluruh histori.

## Catatan kualitas

Missing value pada indikator teknikal dapat muncul karena indikator memerlukan jendela histori (misalnya SMA 200). Jangan menghapus semua baris yang memiliki satu nilai kosong tanpa analisis. Penanganan missing value akan dirancang pada tahap preprocessing model.
