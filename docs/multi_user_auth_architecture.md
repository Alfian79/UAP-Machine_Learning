# EquityLens — rancangan autentikasi dan workspace multi-pengguna

## Keputusan arsitektur

- **Identity provider:** Supabase Auth.
- **Metode login:** email + password dan Google OAuth.
- **Backend aplikasi:** FastAPI tetap menjadi API utama untuk filter DES, ringkasan pasar, analisis ticker, dan inferensi LSTM/GRU.
- **Database:** Supabase PostgreSQL untuk profil, workspace, keanggotaan, preferensi, dan metadata dataset.
- **File dataset:** Supabase Storage dengan bucket privat. Objek disimpan pada path yang memuat workspace ID, bukan pada satu file global di server.
- **Otorisasi:** FastAPI memverifikasi access token sebelum memproses permintaan. Database menerapkan Row Level Security (RLS) sebagai lapisan perlindungan tambahan.

## Alur pengguna

1. Pengguna mendaftar memakai email dan password, atau memilih Google.
2. Supabase Auth membuat identitas pengguna dan mengembalikan session/token.
3. Trigger database membuat profil dan satu workspace awal secara otomatis.
4. Browser mengirim access token pada request API sebagai Bearer token.
5. FastAPI memverifikasi token dan mengambil user ID dari identitas terverifikasi; jangan pernah menerima user_id dari body sebagai bukti identitas.
6. Semua operasi workspace memeriksa membership dan role.
7. Upload CSV + workbook DES disimpan di Storage privat dengan scope workspace. Hasil filter menjadi versi dataset aktif untuk workspace itu saja.
8. Saat pengguna berpindah workspace, API mengambil dataset aktif dari workspace yang dipilih.

## Model izin

- **owner:** mengelola workspace, anggota, dataset.
- **admin:** mengelola dataset dan operasional workspace.
- **editor:** mengunggah dan mengaktifkan dataset.
- **viewer:** hanya membaca data dan hasil analisis.

Pada tahap awal, setiap pengguna baru mendapat satu workspace pribadi. Berbagi workspace dapat diaktifkan kemudian tanpa mengubah model datanya.

## Tabel database awal

Migration `supabase/migrations/202612270001_equitylens_multi_user.sql` membuat:
- `profiles`: nama tampilan dan avatar.
- `workspaces`: workspace dan pemiliknya.
- `workspace_members`: keanggotaan dan role.
- `workspace_datasets`: metadata dataset dan penanda dataset aktif.

File CSV/XLSX tidak disimpan sebagai kolom database; file disimpan pada private Storage. Database hanya menyimpan metadata dan object path.

## Keamanan wajib

- Jangan pernah menaruh Supabase secret/service-role key di JavaScript, HTML, repository, atau file yang dikirim ke browser.
- Simpan URL dan key publik yang memang boleh dipakai browser pada konfigurasi frontend; rahasia hanya pada environment backend.
- Jangan percaya user_id/workspace_id dari browser tanpa memverifikasi hak akses ke workspace tersebut.
- Setiap tabel yang dapat diakses pengguna harus memiliki RLS dan kebijakan per operasi.
- Bucket Storage harus private dan kebijakan path harus memeriksa keanggotaan workspace.
- Password ditangani Supabase Auth; aplikasi tidak menyimpan password mentah.
- Gunakan email confirmation dan reset password.
- Google OAuth memerlukan konfigurasi OAuth Client ID/Secret di Google Cloud dan callback URL Supabase.

## Variabel lingkungan

Salin `.env.example` menjadi `.env` di komputer lokal. Jangan commit file `.env`.

## Batasan tahap ini

Migration dan rancangan ini adalah fondasi database, belum mengaktifkan login di aplikasi. Implementasi UI login, callback OAuth, dependency verifikasi JWT FastAPI, Storage privat, dan pemisahan semua endpoint berdasarkan workspace dilakukan setelah proyek Supabase dibuat dan konfigurasi URL/key tersedia. Dataset model training tetap artefak bersama yang read-only; dataset pengguna tidak otomatis melatih ulang LSTM/GRU.

## Checklist setup provider

1. Buat proyek Supabase.
2. Jalankan migration SQL di Supabase SQL Editor atau gunakan Supabase CLI.
3. Aktifkan Email provider dan atur email confirmation.
4. Aktifkan Google provider dan masukkan Client ID/Secret dari Google Cloud.
5. Daftarkan URL lokal dan URL produksi pada Supabase Auth Redirect URLs.
6. Simpan environment variables backend secara privat.
7. Buat bucket Storage privat untuk dataset workspace.
8. Jalankan pengujian RLS untuk memastikan pengguna A tidak dapat membaca/mengubah data pengguna B.

## Referensi resmi

- Supabase Password Auth: https://supabase.com/docs/guides/auth/passwords
- Supabase Google OAuth: https://supabase.com/docs/guides/auth/social-login/auth-google
- Supabase Python JWT claims: https://supabase.com/docs/reference/python/auth-getclaims
- Supabase Row Level Security: https://supabase.com/docs/guides/database/postgres/row-level-security
