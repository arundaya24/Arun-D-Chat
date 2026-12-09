# Arun-D'Chat

<<<<<<< HEAD
Arun-D'Chat adalah aplikasi chat AI full-stack berbasis **Next.js 14 App Router** dan **TypeScript**. Aplikasi mendukung beberapa provider AI, riwayat percakapan, autentikasi pengguna, pencarian percakapan, lampiran gambar/dokumen, pencarian web, serta memori jangka panjang berbasis vektor.
=======
Aplikasi web AI Chatbot full-stack berbasis Next.js 14 App Router dan TypeScript. Proyek ini dibangun dengan dukungan streaming teks real-time melalui Vercel AI SDK, penataan tata letak pesan dua arah, serta sistem memori jangka panjang otomatis menggunakan database vektor (Supabase pgvector).

Arsitektur model chat mendukung Google Gemini, OpenAI, Anthropic Claude, Groq, dan OpenRouter. Daftar model aktif diambil dari API katalog resmi masing-masing provider; key tetap berada di backend.

---

## Tech Stack

- **Framework**: Next.js 14.2 (App Router)
- **Bahasa**: TypeScript 5
- **Styling**: Tailwind CSS
- **Ikon**: Lucide React
- **AI Integration**: Vercel AI SDK (`ai`, provider Google/OpenAI/Anthropic, endpoint OpenAI-compatible Groq/OpenRouter)
- **Database & Vektor**: Supabase (PostgreSQL + pgvector)
- **Markdown & Syntax Highlighting**: React Markdown, Remark GFM, Rehype Highlight (dimuat secara dinamis di sisi klien)

---
>>>>>>> 25cf5b65fc75c6c5beaa9d7f25222ef56cf54e15

## Fitur Utama

- Streaming jawaban AI secara real-time.
- Pemilihan model dan provider per percakapan.
- Provider Google Gemini, OpenAI, Anthropic, Groq, dan OpenRouter.
- Mode respons Fast, Balanced, dan Deep Thinking.
- Pencarian web real-time melalui Tavily dan pembacaan URL publik.
- Lampiran:
  - Gambar JPEG, PNG, dan WebP hingga 5 MB per file, maksimal 4 gambar.
  - Dokumen PDF, DOCX, TXT, XLSX, CSV, dan PPTX hingga 10 MB per file, maksimal 3 dokumen.
- Ekstraksi teks dokumen dan analisis dokumen/layar untuk model yang mendukungnya.
- Riwayat percakapan dengan judul otomatis, pencarian, pengelompokan tanggal, dan penghapusan.
- Memori jangka panjang dengan Supabase PostgreSQL dan pgvector.
- Autentikasi:
  - Registrasi dan masuk dengan email/OTP.
  - Masuk dengan Google OAuth.
  - Sesi tamu.
  - Pengelolaan profil, nama tampilan, kata sandi, dan penghapusan akun.
- Pengaturan tema terang/gelap, warna aksen, bahasa, dan instruksi kepribadian AI.
- Penyimpanan fallback lokal bila Supabase tidak tersedia.
- Enkripsi AES-256-GCM untuk credential AI dan perlindungan rate limit.

## Teknologi

- Next.js 14.2 / React 18
- TypeScript 5
- Tailwind CSS
- Vercel AI SDK
- Supabase PostgreSQL + pgvector
- Nodemailer dan Resend untuk pengiriman OTP
- PDF, DOCX, XLSX, dan PPTX document parsing
- Lucide React dan React Markdown

## Struktur Direktori

```text
Arun-D'Chat/
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── ai/              # Katalog model dan pengaturan provider
│   │   │   ├── auth/            # Registrasi, OTP, Google OAuth, sesi, akun
│   │   │   ├── chat/            # Streaming chat dan pencarian web
│   │   │   ├── chats/           # Riwayat, pesan, pencarian, dan preferensi model
│   │   │   ├── documents/       # Ekstraksi teks dokumen
│   │   │   └── memories/        # CRUD memori
│   │   ├── globals.css
│   │   ├── layout.tsx
│   │   └── page.tsx
│   ├── components/
│   ├── lib/
│   │   ├── ai/
│   │   ├── auth/
│   │   ├── chat/
│   │   ├── memory/
│   │   └── web/
│   └── types/
├── .env.example
├── schema.sql
├── package.json
├── next.config.mjs
├── Arun-D'Chat.bat
└── launcher.vbs
```

## Persyaratan

- Node.js 18.17 atau lebih baru
- npm
- API key dari satu atau lebih provider AI
- Supabase untuk penyimpanan permanen, memori vektor, dan autentikasi lintas perangkat

## Instalasi Lokal

```bash
git clone https://github.com/arundaya24/Arun-D-Chat.git
cd "Arun-D'Chat"
npm install
```

Salin contoh environment:

```bash
cp .env.example .env.local
```

Windows PowerShell:

```powershell
Copy-Item .env.example .env.local
```

Isi variabel wajib dan opsional sesuai kebutuhan.

### Provider AI

```env
# Provider default untuk embedding/memori
AI_PROVIDER=google

GOOGLE_GENERATIVE_AI_API_KEY=your_google_api_key
AI_MODEL=gemini-2.5-flash
AI_FAST_MODEL=gemini-2.5-flash
EMBEDDING_MODEL=gemini-embedding-001
EMBEDDING_DIMENSIONS=768

# Opsional
# OPENAI_API_KEY=your_openai_api_key
# ANTHROPIC_API_KEY=your_anthropic_api_key
# GROQ_API_KEY=your_groq_api_key
# OPENROUTER_API_KEY=your_openrouter_api_key
```

Kunci provider juga dapat disimpan terenkripsi melalui menu pengaturan AI di aplikasi. Credential per user membutuhkan:

```env
AI_SETTINGS_ENCRYPTION_KEY=64_karakter_hex_hasil_randomBytes_32
AUTH_SESSION_SECRET=64_karakter_hex_yang_bersifat_rahasia
```

Buat key dengan:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Supabase

```env
NEXT_PUBLIC_SUPABASE_URL=https://project-id.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key
SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key
```

Jalankan `schema.sql` melalui **Supabase SQL Editor**. Skema membuat tabel pengguna, OTP, sesi, percakapan, pesan, preferensi model, pengaturan provider, memori, dan fungsi pencarian `match_memories`.

`SUPABASE_SERVICE_ROLE_KEY` hanya boleh digunakan di server. Jangan tambahkan prefix `NEXT_PUBLIC_` atau commit kunci tersebut ke Git.

### Autentikasi dan Google OAuth

```env
NEXT_PUBLIC_APP_URL=http://localhost:3000
GOOGLE_CLIENT_ID=your_google_oauth_client_id
GOOGLE_CLIENT_SECRET=your_google_oauth_client_secret
```

Tambahkan redirect URI berikut pada Google OAuth Client:

```text
http://localhost:3000/api/auth/google/callback
```

Untuk production, ganti origin tersebut dengan URL deployment, misalnya `https://chat.example.com/api/auth/google/callback`.

OTP dapat dikirim melalui SMTP Gmail atau Resend:

```env
# Gmail SMTP
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_USER=your_account@gmail.com
SMTP_PASS=your_gmail_app_password
EMAIL_FROM="Arun-D'Chat <your_account@gmail.com>"

# Atau Resend
# RESEND_API_KEY=re_xxxxxxxxxxxx
```

### Pencarian Web

Pencarian web otomatis dapat menggunakan Tavily:

```env
TAVILY_API_KEY=your_tavily_api_key
```

Tanpa Tavily, aplikasi masih dapat membaca URL HTTP/HTTPS publik yang dimasukkan langsung ke pesan. Pembacaan dibatasi maksimal 3 URL per pesan, 1 MB per halaman, dan tidak mendukung alamat internal, situs login, atau tipe file nonteks.

## Menjalankan Aplikasi

### Development

```bash
npm run dev
```

Buka `http://localhost:3000`.

Di Windows, `Arun-D'Chat.bat` dapat dijalankan untuk memulai server development dan membuka aplikasi di browser default.

### Production

```bash
npm run build
npm start
```

## Endpoint API Utama

- `POST /api/chat` - Streaming jawaban AI, RAG, pencarian web, lampiran, dan fallback provider.
- `GET /api/ai/models` - Katalog model dan status lifecycle.
- `GET|PUT|PATCH|POST|DELETE /api/ai/settings` - Pengaturan dan credential provider.
- `GET|POST /api/chats` - Membaca atau membuat sesi percakapan.
- `GET|PATCH|DELETE /api/chats/:id` - Membaca, mengganti judul, atau menghapus percakapan.
- `GET /api/chats/:id/messages` - Membaca pesan dalam satu percakapan.
- `GET|PUT /api/chats/:id/model` - Membaca atau menyimpan model dan penggunaan konteks.
- `GET|POST|DELETE /api/memories` - Mengelola memori pengguna.
- `POST /api/documents/extract` - Mengekstrak isi dokumen.
- `POST /api/auth/register` - Registrasi dan pengiriman OTP.
- `POST /api/auth/verify-otp` - Verifikasi OTP.
- `POST /api/auth/login` - Masuk dengan email dan kata sandi.
- `POST /api/auth/logout` - Keluar dan menghapus sesi.
- `GET /api/auth/session` - Membaca status sesi pengguna atau tamu.
- `GET /api/auth/google/start` - Memulai Google OAuth.
- `GET /api/auth/google/callback` - Menyelesaikan Google OAuth.

## Penyimpanan dan Keamanan

- Tanpa Supabase, chat dan memori dapat menggunakan penyimpanan lokal/file server pada environment self-hosted.
- Pada deployment serverless atau Vercel, gunakan Supabase agar data dan credential tidak hilang saat instance berganti.
- API key dari menu Settings dienkripsi sebelum disimpan dan tidak dikembalikan ke browser.
- Sesi autentikasi ditandatangani menggunakan `AUTH_SESSION_SECRET` atau fallback `AI_SETTINGS_ENCRYPTION_KEY`.
- Konten web dianggap tidak tepercaya dan tidak disimpan sebagai memori.
- Kunci API hanya boleh disimpan sebagai rahasia server atau credential terenkripsi di backend.
- Gunakan HTTPS dan environment variable produksi yang terpisah untuk deployment publik.

## Lisensi

Proyek ini dilisensikan dengan lisensi MIT. Lihat [LICENSE.md](LICENSE.md).
