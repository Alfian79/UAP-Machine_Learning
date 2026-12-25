# Unggah dan Filter Dataset Saham Berdasarkan DES OJK

## Tujuan

Proses filter dirancang sebagai bagian dari aplikasi, bukan langkah manual yang hanya berlaku untuk satu dataset. Pengguna dapat mengunggah CSV saham mentah dan workbook DES OJK yang sesuai melalui dashboard. Backend memproses kedua file dengan aturan yang sama setiap kali ada pembaruan data.

## Alur

1. Pengguna memilih file CSV saham mentah.
2. Pengguna memilih workbook DES OJK (.xlsx atau .xls).
3. Pengguna mengisi label periode dokumen DES, misalnya `DES Periode II 2026`.
4. Backend memeriksa ekstensi file, kolom wajib `date` dan `ticker`, serta struktur workbook DES.
5. Backend menormalisasi kode ticker (menghapus spasi dan menyamakan huruf besar-kecil), kemudian mencocokkannya dengan kode saham DES.
6. Sistem menghasilkan dataset hasil filter, daftar ticker cocok/tidak cocok, dan laporan audit.
7. Dashboard akan menampilkan ringkasan tersebut dan menyediakan hasilnya untuk diunduh.

File sumber tidak diubah atau ditimpa. Nama file keluaran dibuat dari label periode yang diisi pengguna.

## Menjalankan backend

Dari root repository:

```bash
python -m venv .venv
```

Windows PowerShell:

```powershell
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn src.stock_risk.api.app:app --reload
```

Buka dokumentasi API di `http://127.0.0.1:8000/docs`. Gunakan endpoint `POST /api/data/filter` dengan tiga field:
- `stock_csv`: file CSV mentah.
- `des_excel`: workbook DES (.xlsx/.xls).
- `des_period`: label periode DES.

Endpoint mengembalikan file ZIP berisi:
- `filtered-stock-features-<label>.csv`
- `<label>-matched-tickers.csv`
- `<label>-unmatched-tickers.csv`
- `<label>-filter-report.json`

ZIP digunakan agar satu proses unggah menghasilkan dataset dan bukti audit secara bersamaan. Dashboard nantinya dapat menampilkan ringkasan JSON dan menyediakan CSV untuk diunduh secara terpisah.

## Menjalankan mesin filter melalui CLI

Mesin filter yang sama juga dapat dijalankan dari terminal:

```bash
python scripts/filter_des.py --input data/raw/idx-stock-features.csv --des data/raw/des-p2-2026.xlsx --label "DES Periode II 2026" --prefix des-p2-2026
```

Argumen `--label` adalah keterangan periode untuk laporan. Argumen `--prefix` mengatur awalan nama file output, bukan aturan pencocokan saham.

## Isi laporan audit

Laporan JSON berisi:
- jumlah baris dan kolom data mentah;
- jumlah ticker unik dari data mentah;
- rentang tanggal dan jumlah tanggal/ticker yang tidak valid;
- jumlah kode saham yang terbaca dari workbook DES;
- jumlah ticker cocok dan tidak cocok;
- jumlah baris/kolom hasil filter;
- jumlah duplikasi pasangan tanggal-ticker;
- jumlah missing value per kolom.

Filter ini hanya memilih baris berdasarkan kecocokan kode ticker. Filter tidak menghapus fitur, mengimputasi missing value, atau mengklaim bahwa semua observasi historis ticker tersebut berstatus syariah.

## Batasan penting: periode DES

Dokumen DES adalah snapshot untuk periode tertentu. Jika pengguna mengunggah DES Periode II 2026, hasilnya berarti ticker ditemukan pada dokumen tersebut. Hasil itu **tidak membuktikan** bahwa ticker berstatus syariah sepanjang seluruh histori data, misalnya sejak 2015.

Untuk penelitian historis yang akurat, kumpulkan arsip DES per periode dan tanggal efektifnya. Cocokkan setiap observasi saham dengan DES yang berlaku pada tanggal perdagangan tersebut. Jangan menerapkan daftar DES terbaru secara mundur ke semua tahun.

## Batasan dataset

Jika dataset sumber hanya berisi saham yang masih aktif atau likuid saat data dikumpulkan, hasil penelitian dapat mengalami survivorship bias karena saham yang sudah delisting atau tidak lagi aktif mungkin tidak tercakup.

## Catatan kualitas

Missing value pada indikator teknikal dapat muncul karena indikator memerlukan jendela histori (misalnya SMA 200). Jangan menghapus semua baris yang memiliki satu nilai kosong tanpa analisis. Penanganan missing value akan dirancang pada tahap preprocessing model.
