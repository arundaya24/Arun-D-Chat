# Arun-D'Chat

Aplikasi chat AI full-stack berbasis **Next.js 14**, **React 18**, dan **TypeScript**. Gunakan berbagai model AI, simpan riwayat percakapan, lampirkan dokumen, cari informasi di web, dan kelola memori percakapan.

## Daftar Isi

- [Fitur](#fitur)
- [Teknologi](#teknologi)
- [Persyaratan](#persyaratan)
- [Instalasi](#instalasi)
- [Konfigurasi](#konfigurasi)
- [Menjalankan Aplikasi](#menjalankan-aplikasi)
- [Endpoint API](#endpoint-api)
- [Penyimpanan dan Keamanan](#penyimpanan-dan-keamanan)
- [Lisensi](#lisensi)

## Fitur

- **Multi-provider AI:** Google Gemini, OpenAI, Anthropic, Groq, dan OpenRouter.
- **Streaming respons:** jawaban ditampilkan secara bertahap.
- **Mode respons:** Fast, Balanced, dan Deep Thinking.
- **Lampiran gambar:** JPEG, PNG, atau WebP; maksimal 4 file, masing-masing 5 MB.
- **Lampiran dokumen:** PDF, DOCX, TXT, XLSX, CSV, atau PPTX; maksimal 3 file, masing-masing 10 MB.
- **Pencarian web:** integrasi Tavily dan pembacaan URL publik.
- **Riwayat chat:** judul otomatis, pencarian, serta pengelolaan percakapan.
- **Memori jangka panjang:** pencarian konteks menggunakan Supabase pgvector.
- **Akun pengguna:** registrasi dan login email/OTP, Google OAuth, serta sesi tamu.
- **Personalisasi:** tema, warna aksen, bahasa, dan instruksi khusus AI.
- **Pengamanan credential:** API key dienkripsi menggunakan AES-256-GCM.

## Teknologi

| Area | Teknologi |
| --- | --- |
| Aplikasi | Next.js 14.2, React 18, TypeScript 5 |
| UI | Tailwind CSS, Lucide React |
| AI | Vercel AI SDK |
| Database dan memori | Supabase PostgreSQL, pgvector |
| Email | Nodemailer, Resend |
| Pembacaan dokumen | PDF, DOCX, XLSX, CSV, PPTX |

## Persyaratan

- Node.js 18.17 atau lebih baru
- npm
- API key dari setidaknya satu provider AI
- Supabase untuk penyimpanan persisten dan memori vektor

## Instalasi

Klon repositori dan pasang dependensi:

```bash
git clone https://github.com/arundaya24/Arun-D-Chat.git
cd "Arun-D'Chat"
npm install
```

Salin file konfigurasi contoh menjadi `.env.local`.

**Windows PowerShell**

```powershell
Copy-Item .env.example .env.local
```

**macOS / Linux**

```bash
cp .env.example .env.local
```

Lanjutkan dengan mengisi variabel environment yang diperlukan di [Konfigurasi](#konfigurasi).

## Konfigurasi

### Provider AI

Tambahkan API key provider di `.env.local`. Contoh untuk Google Gemini:

```env
AI_PROVIDER=google
GOOGLE_GENERATIVE_AI_API_KEY=your_google_api_key
AI_MODEL=gemini-2.5-flash
AI_FAST_MODEL=gemini-2.5-flash
EMBEDDING_MODEL=gemini-embedding-001
EMBEDDING_DIMENSIONS=768
```

Provider lain dapat dikonfigurasi melalui menu pengaturan AI atau environment variable server:

```env
# OPENAI_API_KEY=your_openai_api_key
# ANTHROPIC_API_KEY=your_anthropic_api_key
# GROQ_API_KEY=your_groq_api_key
# OPENROUTER_API_KEY=your_openrouter_api_key
```

### Supabase

Isi variabel berikut menggunakan nilai dari **Supabase → Project Settings → API**:

```env
NEXT_PUBLIC_SUPABASE_URL=https://project-id.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key
SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key
```

Jalankan isi [`schema.sql`](schema.sql) melalui **Supabase SQL Editor**. Skema menyiapkan tabel pengguna, sesi, percakapan, pesan, preferensi model, pengaturan provider, dan memori.

> Jangan mengekspos `SUPABASE_SERVICE_ROLE_KEY` ke browser atau menyimpannya dengan prefix `NEXT_PUBLIC_`.

### Enkripsi dan Sesi

Buat secret acak 32-byte untuk enkripsi credential dan sesi:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Tambahkan hasilnya ke `.env.local`:

```env
AI_SETTINGS_ENCRYPTION_KEY=64_character_hex_secret
AUTH_SESSION_SECRET=another_64_character_hex_secret
```

`AUTH_SESSION_SECRET` bersifat opsional; jika tidak diisi, aplikasi menggunakan `AI_SETTINGS_ENCRYPTION_KEY` sebagai fallback.

### Google OAuth dan Pengiriman Email

Untuk mengaktifkan Google OAuth, isi:

```env
NEXT_PUBLIC_APP_URL=http://localhost:3000
GOOGLE_CLIENT_ID=your_google_oauth_client_id
GOOGLE_CLIENT_SECRET=your_google_oauth_client_secret
```

Tambahkan URL berikut sebagai **Authorized redirect URI** di Google Cloud:

```text
http://localhost:3000/api/auth/google/callback
```

Untuk mengirim kode verifikasi, konfigurasi salah satu opsi berikut di `.env.local`.

**Gmail SMTP**

```env
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_USER=your_account@gmail.com
SMTP_PASS=your_gmail_app_password
EMAIL_FROM="Arun-D'Chat <your_account@gmail.com>"
```

**Resend**

```env
RESEND_API_KEY=re_xxxxxxxxxxxx
EMAIL_FROM="Arun-D'Chat <no-reply@yourdomain.com>"
```

### Pencarian Web

Untuk mengaktifkan pencarian web otomatis, tambahkan API key Tavily:

```env
TAVILY_API_KEY=your_tavily_api_key
```

Tanpa Tavily, aplikasi tetap dapat membaca URL publik yang disertakan dalam pesan. Pembacaan dibatasi maksimal 3 URL dan 1 MB per halaman. Alamat internal, situs yang memerlukan login, dan file nonteks tidak didukung.

## Menjalankan Aplikasi

Jalankan server pengembangan:

```bash
npm run dev
```

Buka [http://localhost:3000](http://localhost:3000). Di Windows, `Arun-D'Chat.bat` juga dapat digunakan untuk menjalankan server dan membuka browser.

Untuk build dan menjalankan versi produksi:

```bash
npm run build
npm start
```

## Endpoint API

| Endpoint | Fungsi |
| --- | --- |
| `POST /api/chat` | Mengirim pesan dan menerima respons AI streaming |
| `GET /api/ai/models` | Mengambil katalog dan status model |
| `/api/ai/settings` | Mengelola pengaturan provider dan credential |
| `/api/chats` | Membuat dan mengambil percakapan |
| `/api/chats/:id` | Mengambil, mengubah judul, atau menghapus percakapan |
| `/api/chats/:id/messages` | Mengambil pesan percakapan |
| `/api/chats/:id/model` | Mengambil atau menyimpan preferensi model |
| `/api/memories` | Mengambil, menambah, atau menghapus memori |
| `POST /api/documents/extract` | Mengekstrak teks dari dokumen |
| `/api/auth/*` | Registrasi, login, sesi, OTP, dan Google OAuth |

## Penyimpanan dan Keamanan

- Supabase menyimpan data secara persisten dan mendukung memori berbasis pgvector.
- Pada deployment serverless seperti Vercel, gunakan Supabase agar data tidak bergantung pada filesystem sementara.
- Tanpa Supabase, penyimpanan lokal tersedia pada environment yang mendukung filesystem persisten.
- Credential provider dienkripsi di backend dan tidak dikirim kembali ke browser.
- Gunakan HTTPS dan simpan semua secret sebagai environment variable server.
- Konten halaman web dianggap sebagai sumber tidak tepercaya dan tidak disimpan sebagai memori.

## Lisensi

Dilisensikan di bawah [MIT License](LICENSE.md).
