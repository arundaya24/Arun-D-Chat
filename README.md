# Arun-D'Chat

Aplikasi web AI Chatbot full-stack berbasis Next.js 14 App Router dan TypeScript. Proyek ini dibangun dengan dukungan streaming teks real-time melalui Vercel AI SDK, penataan tata letak pesan dua arah (user di kanan, AI di kiri), serta sistem memori jangka panjang otomatis menggunakan database vektor (Supabase pgvector).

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

## Fitur Utama

- **Streaming Respon Real-Time**: Respon teks mengalir bertahap menggunakan protokol data stream dari Vercel AI SDK.
- **Konteks Halaman Web**: Hingga tiga URL HTTP/HTTPS publik di pesan terbaru dibaca; URL jawaban yang lolos verifikasi otomatis dirender sebagai tautan klik, termasuk URL teks biasa dan format Markdown.
- **Multi-Model & Multi-Provider**: Selector model per percakapan, katalog model aktif, indikator context window berdasarkan token usage provider, dan fallback berurutan ke provider lain sebelum token pertama dikirim.
- **AI Response Mode**: Pilih Fast, Balanced (default), atau Deep Thinking dari composer. Preferensi disimpan di browser; mode membatasi output token, dan `reasoning_effort` hanya dikirim untuk model OpenAI reasoning yang mendukungnya. Provider/model lain memakai instruksi mode sebagai fallback tanpa mengganti model.
- **AI Model Lifecycle Checker**: Tampilan katalog diperbarui setiap lima menit, hasil daftar API di-cache server selama satu menit, dan dokumentasi lifecycle resmi diperiksa setiap enam jam. Model aktif, deprecated, retired, dan sementara tidak tersedia dibedakan; model retired atau yang belum dapat diverifikasi tidak bisa dipilih. Rekomendasi migrasi ditampilkan bila dokumentasi provider menyediakannya. Error autentikasi, izin, dan endpoint tidak dianggap sebagai bukti model retired.
- Label **Free/Paid** mengikuti tier yang dipublikasikan untuk model; label Free menandakan tersedianya tier gratis, bukan jaminan kuota atau biaya untuk setiap akun.
- **Credential Backend Terenkripsi**: Key provider yang dimasukkan di Settings dienkripsi dengan AES-256-GCM sebelum disimpan.
- **Tata Letak Percakapan Asimetris**: Pesan pengguna berada di sisi kanan dengan bubble yang menyesuaikan panjang teks, sedangkan respon AI berada di sisi kiri dengan ruang baca penuh.
- **Memori Jangka Panjang Otomatis (Self-Learning)**: Setiap putaran percakapan dianalisis oleh model ringan di latar belakang (*background task*). Fakta penting atau preferensi pengguna diekstraksi, dibuat representasi vektornya, dan disimpan ke database vektor setelah melalui proses deduplikasi.
- **Kesadaran Temporal & Sistem Real-Time**: Akses dinamis ke zona waktu lokal pengguna (misal: `Asia/Jakarta`), nama hari saat ini (Senin - Minggu), tanggal & jam lokal presisi, serta identifikasi sistem operasi perangkat. AI memiliki kesadaran waktu nyata tanpa batas cutoff pengetahuan.
- **Context Retrieval (RAG)**: Sebelum AI menyusun jawaban, sistem mencari potongan memori terdahulu yang paling relevan melalui pencarian *cosine similarity* dan menyuntikkannya ke dalam *system prompt*.
- **System Prompt Anti-Halusinasi**: Instruksi sistem dikonfigurasi agar AI memberikan jawaban yang logis, objektif, terstruktur, langsung ke inti permasalahan, dan mengakui batasan jika informasi tidak pasti.
- **Sidebar Riwayat Percakapan**: Navigasi riwayat chat dengan dukungan pembuatan sesi baru, penghapusan sesi, dan penamaan judul chat otomatis dari pesan pertama.
- **Modal Kelola Memori**: Antarmuka untuk melihat daftar fakta yang tersimpan di database vektor, menyaring berdasarkan kategori, menambahkan memori manual, atau menghapus data yang tidak lagi relevan.
- **Graceful Storage Fallback**: Tanpa Supabase, sesi chat dan preferensi model disimpan lokal; pengaturan provider disimpan sebagai file terenkripsi.
- **Proteksi Rate Limiting**: Pembatasan frekuensi permintaan berbasis alamat IP pada endpoint backend untuk menghindari pemakaian kuota API yang berlebihan.

---

## Struktur Direktori

```text
Arun-D'Chat/
├── .env.example
├── .gitignore
├── next.config.mjs
├── package.json
├── postcss.config.mjs
├── README.md
├── schema.sql
├── tailwind.config.ts
├── tsconfig.json
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── chat/
│   │   │   │   └── route.ts
│   │   │   ├── chats/
│   │   │   │   ├── route.ts
│   │   │   │   └── [id]/
│   │   │   │       ├── route.ts
│   │   │   │       └── messages/
│   │   │   │           └── route.ts
│   │   │   └── memories/
│   │   │       └── route.ts
│   │   ├── globals.css
│   │   ├── layout.tsx
│   │   └── page.tsx
│   ├── components/
│   │   ├── ChatArea.tsx
│   │   ├── ChatInput.tsx
│   │   ├── MarkdownRenderer.tsx
│   │   ├── MemoryManagerModal.tsx
│   │   └── Sidebar.tsx
│   ├── lib/
│   │   ├── ai/
│   │   │   └── provider.ts
│   │   ├── memory/
│   │   │   └── service.ts
│   │   ├── rate-limit.ts
│   │   ├── supabase.ts
│   │   └── utils.ts
│   └── types/
│       └── index.ts
```

---

## Setup dan Instalasi Lokal

### 1. Prasyarat

- Node.js versi 18.17.0 atau lebih baru
- Akun Google AI Studio (untuk API Key Gemini) atau OpenAI
- Akun Supabase (opsional jika ingin mengaktifkan penyimpanan memori permanen)

### 2. Kloning Repositori dan Pasang Dependensi

```bash
git clone https://github.com/arundaya24/Arun-D-Chat.git
cd "Arun-D'Chat"
npm install
```

### 3. Konfigurasi Environment Variables

Salin file contoh konfigurasi:

```bash
cp .env.example .env.local
```

Buka file `.env.local` dan sesuaikan nilainya:

```env
# Provider lama untuk embedding: 'google' (default) atau 'openai'
AI_PROVIDER=google

# Konfigurasi Google Gemini
# Dapatkan API key di https://aistudio.google.com/app/apikey
GOOGLE_GENERATIVE_AI_API_KEY=masukkan_api_key_gemini_anda
AI_MODEL=gemini-2.5-flash
AI_FAST_MODEL=gemini-2.5-flash
EMBEDDING_MODEL=gemini-embedding-001
EMBEDDING_DIMENSIONS=768

# Konfigurasi OpenAI (opsional, juga dapat dikelola dari Settings)
# OPENAI_API_KEY=masukkan_api_key_openai_anda
# AI_MODEL=gpt-4.1
# AI_FAST_MODEL=gpt-4o-mini
# EMBEDDING_MODEL=text-embedding-3-small
# EMBEDDING_DIMENSIONS=768

# API key Anthropic, Groq, dan OpenRouter dapat dikelola dari Settings,
# atau ditentukan melalui environment server:
# ANTHROPIC_API_KEY=
GROQ_API_KEY=
OPENROUTER_API_KEY=

# GROQ_API_KEY dan OPENROUTER_API_KEY menjadi fallback server untuk akun
# terdaftar yang belum menyimpan kunci sendiri. Jangan commit nilai rahasia.
# Sesi guest tetap harus memasukkan kunci sendiri melalui Settings.

# Wajib untuk mengelola key provider melalui Settings.
# Buat password admin panjang dan secret enkripsi 32-byte unik.
AI_SETTINGS_PASSWORD=gunakan_password_admin_yang_panjang_dan_rahasia
AI_SETTINGS_ENCRYPTION_KEY=64_karakter_hex_dari_randomBytes_32

# Opsional, untuk header referer OpenRouter saat production.
# NEXT_PUBLIC_APP_URL=https://chat.example.com

# Konfigurasi Database Supabase (diambil dari menu Project Settings > API)
NEXT_PUBLIC_SUPABASE_URL=https://id-proyek-anda.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=masukkan_anon_key_anda
SUPABASE_SERVICE_ROLE_KEY=masukkan_service_role_key_anda

# Konfigurasi Tambahan
DEFAULT_USER_ID=user_default_01
RATE_LIMIT_REQUESTS_PER_MINUTE=30
```

### 4. Setup Skema Database (Supabase)

Jika Anda menghubungkan Supabase untuk fitur memori dan riwayat percakapan:

1. Buka dashboard proyek Anda di Supabase.
2. Masuk ke menu **SQL Editor**.
3. Buka file `schema.sql` pada repositori ini, salin seluruh isinya, lalu jalankan query tersebut.
4. Skema akan mengaktifkan ekstensi `vector`, tabel `chats`, `messages`, `memories` (dimensi vektor 768), tabel preferensi model dan tabel credential provider terenkripsi, indeks HNSW, serta fungsi pencarian RAG `match_memories`.

Untuk deployment di Vercel:

1. Pastikan repository dengan perubahan terbaru sudah di-push dan terhubung ke proyek Vercel.
2. Di **Vercel → Project → Settings → Environment Variables**, tambahkan `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, dan `SUPABASE_SERVICE_ROLE_KEY` dari **Supabase → Project Settings → API**.
3. Isi variabel untuk environment yang digunakan (Production, dan Preview jika diperlukan). `SUPABASE_SERVICE_ROLE_KEY` adalah rahasia server: jangan beri awalan `NEXT_PUBLIC_` dan jangan masukkan ke kode atau chat.
4. Setelah variabel tersimpan, jalankan ulang deployment Vercel agar aplikasi memuat konfigurasi baru.
5. Login dengan akun terdaftar untuk menyimpan chat dan memori lintas refresh/perangkat. Mode tamu bersifat sementara.

*Catatan dimensi vektor:*
- Default implementasi Google Gemini pada proyek ini menggunakan dimensi 768 (`outputDimensionality: 768`), sinkron dengan `schema.sql`.
- Embedding OpenAI `text-embedding-3-small` dikonfigurasi ke 768 dimensi secara default agar cocok dengan skema. Jika mengubah `EMBEDDING_DIMENSIONS`, samakan dimensi kolom dan fungsi `match_memories`.

### Keamanan Credential Provider

- `AI_SETTINGS_PASSWORD` melindungi API Settings. Aplikasi belum memiliki autentikasi pengguna; untuk deployment publik, pasang autentikasi/proxy akses di depan aplikasi dan gunakan HTTPS.
- `AI_SETTINGS_ENCRYPTION_KEY` harus merupakan secret acak 32-byte unik untuk environment tersebut. Contoh membuat hex: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
- API key dari Settings tidak dikembalikan oleh API dan tidak disimpan di `localStorage`; backend mengenkripsinya dengan AES-256-GCM.
- Jika `SUPABASE_SERVICE_ROLE_KEY` tersedia, ciphertext disimpan di tabel Supabase `ai_provider_settings`. Tanpa itu, ciphertext disimpan di `.data/ai_provider_settings.enc`. Di serverless/ephemeral host, gunakan Supabase agar pengaturan tidak hilang saat instance diganti.
- Gemini tetap menggunakan `GOOGLE_GENERATIVE_AI_API_KEY` dari environment. Embedding memori memakai Google/OpenAI; jika hanya provider lain yang dikonfigurasi, chat/memory extraction tetap berjalan tetapi vector embedding membutuhkan key Google atau OpenAI.
- Pembacaan web hanya mengambil teks halaman publik (maksimal tiga URL per pesan, maksimal 1 MB per halaman). Alamat IP privat/internal, redirect ke alamat terlarang, tipe file nonteks, dan situs yang memerlukan login atau rendering JavaScript tidak didukung. URL dalam jawaban divalidasi terhadap alamat publik dan status HTTP; yang lolos dibuat menjadi tautan klik dan yang gagal dihilangkan. Konten web diperlakukan sebagai sumber tidak tepercaya, dikirim ke provider AI yang dipilih untuk menjawab, dan tidak disimpan sebagai memori.

### 5. Menjalankan Server Development

```bash
npm run dev
```

Buka peramban di alamat `http://localhost:3000`.

### 6. Build Produksi

Untuk memverifikasi kompilasi produksi:

```bash
npm run build
npm start
```

---

## Endpoint API

- `POST /api/chat`: Memilih provider/model aktif, mengambil konteks memori via RAG, melakukan streaming, mengukur usage, dan mencoba provider lain yang tersedia secara berurutan sebelum output dimulai.
- `GET /api/ai/models`: Mengambil katalog model resmi, status lifecycle, rekomendasi pengganti, dan diagnosis koneksi provider.
- `GET/PUT/PATCH/DELETE/POST /api/ai/settings`: Mengelola status provider, credential, default model, fallback, dan tes koneksi; memerlukan header `x-ai-settings-password`.
- `GET/PUT /api/chats/:id/model`: Mengambil/menyimpan pilihan model dan token usage per percakapan.
- `GET /api/chat`: Health-check endpoint untuk memeriksa status aktif API dan status konfigurasi provider/database.
- `GET /api/chats`: Mengambil daftar sesi percakapan milik pengguna.
- `POST /api/chats`: Membuat sesi percakapan baru.
- `DELETE /api/chats?id=:id`: Menghapus sesi percakapan beserta seluruh pesannya.
- `GET /api/chats/:id`: Mengambil metadata sesi percakapan tertentu.
- `PATCH /api/chats/:id`: Memperbarui judul sesi percakapan.
- `GET /api/chats/:id/messages`: Mengambil histori pesan dari satu sesi percakapan.
- `GET /api/memories`: Mengambil daftar memori yang telah dipelajari tentang pengguna.
- `POST /api/memories`: Menyimpan fakta memori baru dan membuat vektor embedding secara manual.
- `DELETE /api/memories?id=:id`: Menghapus catatan memori dari database vektor.

---

## Lisensi

Proyek ini dirilis di bawah lisensi MIT.
