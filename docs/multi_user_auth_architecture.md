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
8. Pada tahap ini setiap akun memiliki satu workspace pribadi; API mengambil dataset aktif workspace tersebut. UI pemilih workspace sengaja tidak ditampilkan sampai pengelolaan beberapa workspace tersedia.

## Model izin

- **owner:** mengelola workspace, anggota, dataset.
- **admin:** mengelola dataset dan operasional workspace.
- **editor:** mengunggah dan mengaktifkan dataset.
- **viewer:** hanya membaca data dan hasil analisis.

Pada tahap awal, setiap pengguna baru mendapat satu workspace pribadi. Berbagi workspace dapat diaktifkan kemudian tanpa mengubah model datanya.

## Tabel database awal

Migration `supabase/migrations/20261227142339_equitylens_multi_user_workspace.sql` membuat:
- `profiles`: nama tampilan dan avatar.
- Bucket `equitylens-avatars`: foto profil publik; operasi tulis dibatasi ke folder ID pengguna melalui Storage RLS.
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

## Status implementasi

- Supabase Auth digunakan untuk login email/password dan Google OAuth.
- FastAPI memverifikasi access token Supabase pada endpoint data pengguna.
- Semua endpoint dataset mengambil workspace pengguna dari token terverifikasi; tidak ada lagi satu file `ACTIVE_DATASET` global yang dipakai semua akun.
- Dataset unggahan, file sumber CSV, workbook DES, dan laporan disimpan pada bucket Storage privat `equitylens-workspaces` dengan prefix workspace ID.
- Metadata dan penanda dataset aktif disimpan pada `workspace_datasets`; pergantian dataset aktif dilakukan melalui fungsi Postgres transaksional `public.activate_workspace_dataset`.
- RLS pada tabel dan Storage membatasi akses berdasarkan membership dan role workspace.
- Foto profil dapat berasal dari metadata identitas Google atau diunggah manual ke bucket `equitylens-avatars` (maksimal 2 MB; format JPG/PNG/WEBP). Bucket avatar publik untuk menampilkan foto, tetapi upload/update/delete dibatasi pada folder ID pengguna melalui RLS.
- Dataset baseline proyek tetap bersama dan read-only sebagai fallback jika workspace belum memiliki unggahan.
- Cache file lokal berada pada `data/workspace-cache/<workspace_id>/` dan hanya dibaca setelah workspace diverifikasi.

Setiap akun saat ini memiliki satu workspace pribadi. UI pemilih workspace dihilangkan agar tidak menampilkan fungsi pergantian workspace yang belum didukung. Dataset model training tetap artefak bersama yang read-only; unggahan dataset tidak otomatis melatih ulang LSTM/GRU.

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
