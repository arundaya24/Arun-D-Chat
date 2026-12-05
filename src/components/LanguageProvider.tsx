"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

export type AppLanguage = "id" | "en";

const translations = {
  id: {
    settings: "Pengaturan",
    aiProviders: "Provider & Model AI",
    aiSettingsTitle: "Pengaturan AI",
    aiSettingsDescription:
      "API key dikirim langsung ke server dan tidak dikirim kembali ke browser.",
    aiSettingsPassword: "Password pengaturan",
    aiSettingsPasswordHint:
      "Atur AI_SETTINGS_PASSWORD di environment server untuk membuka pengaturan.",
    unlockAISettings: "Buka pengaturan",
    lockAISettings: "Kunci pengaturan",
    providerConnection: "Koneksi",
    testConnection: "Tes koneksi",
    testingConnection: "Menguji...",
    connected: "Terhubung",
    keyConfigured: "Key terkonfigurasi",
    connectionFailed: "Koneksi gagal",
    notConfigured: "Belum dikonfigurasi",
    keyManagedByEnvironment: "Key Gemini dikelola melalui environment server.",
    keyEnvironmentManaged: "API key dikelola melalui environment server.",
    providerApiKey: "API key provider",
    saveApiKey: "Simpan key",
    deleteApiKey: "Hapus key tersimpan",
    keySaved: "API key tersimpan secara terenkripsi di server.",
    keyDeleted: "API key tersimpan dihapus.",
    aiDefaultModel: "Model default untuk chat baru",
    aiFallback: "Fallback otomatis ke provider lain",
    aiSettingsEncryptionHint:
      "Penyimpanan key memerlukan AI_SETTINGS_ENCRYPTION_KEY di server.",
    noModelsAvailable: "Tidak ada model aktif. Hubungkan provider di Pengaturan.",
    noModelsForProvider: "Provider ini belum memiliki model chat aktif.",
    noMatchingModels: "Tidak ada model yang cocok dengan pencarian.",
    availableModels: "model tersedia",
    modelSelector: "Pilih model AI",
    chooseModel: "Pilih model",
    responseMode: "Mode respons",
    responseModeHint:
      "Mode diterapkan pada permintaan berikutnya dan tidak mengganti model.",
    responseModeFast: "Cepat",
    responseModeBalanced: "Seimbang (default)",
    responseModeDeep: "Berpikir mendalam",
    responseModeFastShort: "Cepat",
    responseModeBalancedShort: "Seimbang",
    responseModeDeepShort: "Pikir",
    responseModeFastDescription: "Jawaban ringkas dengan fokus kecepatan.",
    responseModeBalancedDescription: "Seimbang antara kecepatan dan detail.",
    responseModeDeepDescription: "Analisis mendalam untuk tugas kompleks.",
    contextUsage: "Penggunaan konteks",
    usageNotAvailable: "Usage belum tersedia",
    searchModels: "Cari model",
    back: "Kembali",
    showKey: "Tampilkan API key",
    hideKey: "Sembunyikan API key",
    enabled: "Aktif",
    disabled: "Nonaktif",
    contextNotMeasured: "Penggunaan konteks diukur setelah respons pertama.",
    modelFree: "Free",
    freeModels: "Model gratis",
    paidModels: "Model berbayar",
    modelFreeHint:
      "Tier gratis tersedia untuk model ini; kuota dan biaya dapat berbeda menurut akun/provider.",
    modelPaid: "Paid",
    modelDeprecated: "Deprecated",
    modelRetired: "Retired",
    modelTemporarilyUnavailable: "Sementara tidak tersedia",
    modelStatusUnknown: "Status belum terverifikasi",
    modelReplacement: "Pengganti yang direkomendasikan",
    contextRemaining: "Sisa konteks",
    contextUnused: "Kapasitas penuh",
    contextTokens: "token",
    providerFallbackNotice: "Provider gagal; model dialihkan ke",
    theme: "Tema",
    accentColor: "Warna aksen",
    accentGreen: "Hijau",
    accentRed: "Merah",
    accentYellow: "Kuning",
    accentBlue: "Biru",
    accentGray: "Abu-abu",
    aiPersonality: "Kepribadian AI",
    aiPersonalityDescription:
      "Tulis gaya bicara atau karakter yang ingin digunakan AI di semua chat.",
    aiPersonalityPlaceholder:
      "Contoh: Jawab dengan santai, ramah, dan ringkas. Gunakan sapaan aku/kamu.",
    characters: "karakter",
    savePersonality: "Simpan kepribadian",
    personalitySaved: "Kepribadian tersimpan dan akan digunakan di semua chat.",
    personalitySaveFailed: "Kepribadian gagal disimpan. Coba lagi.",
    personalityTooLong: "Kepribadian AI maksimal 4000 karakter.",
    language: "Bahasa",
    chooseLanguage: "Pilih bahasa aplikasi",
    indonesian: "Bahasa Indonesia",
    english: "Bahasa Inggris",
    yourName: "Nama Anda",
    defaultUserName: "Anda",
    nameDescription: "Nama ini akan tampil di atas pesan yang kamu kirim.",
    nameRequired: "Nama tidak boleh kosong.",
    nameSaveFailed: "Nama gagal disimpan. Coba lagi.",
    closeNameSettings: "Tutup pengaturan nama",
    cancel: "Batal",
    save: "Simpan",
    close: "Tutup",
    closeNavigation: "Tutup navigasi",
    openSidebar: "Buka sidebar",
    closeSidebar: "Tutup sidebar",
    resizeSidebar: "Geser untuk mengubah lebar sidebar",
    newChat: "Percakapan baru",
    conversations: "Percakapan",
    searchConversations: "Cari percakapan",
    recentChats: "Percakapan terbaru",
    recentsTitle: "Terbaru",
    noRecentChats: "Tidak ada chat dalam 5 hari terakhir.",
    chatSearchPlaceholder: "Cari chat atau isi pesan...",
    searchResults: "Hasil pencarian",
    searchingChats: "Mencari percakapan...",
    noSearchResults: "Tidak ada chat atau pesan yang cocok.",
    chatSearchFailed: "Pencarian chat gagal. Coba lagi.",
    clearSearch: "Hapus teks pencarian",
    noMatchingConversations: "Tidak ada percakapan yang cocok.",
    historyEmpty: "Percakapan yang kamu mulai akan muncul di sini.",
    today: "Hari ini",
    yesterday: "Kemarin",
    last7Days: "7 Hari Terakhir",
    older: "Lebih Lama",
    deleteConversation: "Hapus percakapan",
    confirmDeleteConversation: "Hapus percakapan ini secara permanen?",
    clearAllHistory: "Hapus semua riwayat",
    clearAllHistoryHint: "Hapus permanen semua percakapan",
    clearingHistory: "Menghapus riwayat...",
    confirmClearAllHistory:
      "Hapus seluruh riwayat percakapan secara permanen? Memori AI kamu tidak akan dihapus.",
    clearHistoryFailed: "Riwayat percakapan gagal dihapus. Coba lagi.",
    manageMemory: "Kelola memori",
    memoryAI: "Memori AI",
    manageFacts: "Kelola fakta dan preferensi",
    chooseTheme: "Pilih tema",
    lightMode: "Mode terang",
    darkMode: "Mode gelap",
    welcomeHeading: "Apa yang sedang kamu kerjakan?",
    welcomeDescription:
      "Tanyakan soal kode, simpan preferensi, atau bandingkan pilihan teknis.",
    presetCasualTitle: "Ngobrol santai aja",
    presetCasualDescription:
      "Mulai obrolan ringan, bahas random, atau sekadar cerita hari ini.",
    presetCasualPrompt:
      "Ayo ngobrol santai. Tanyakan bagaimana hari saya atau ajak bahas sesuatu yang ringan.",
    presetIdeasTitle: "Bantu mikir & cari ide",
    presetIdeasDescription:
      "Lempar ide kasar, rencana, atau dilema kecil buat diobrolin bareng.",
    presetIdeasPrompt:
      "Bantu saya memikirkan ide, rencana, atau dilema kecil. Ajukan pertanyaan dan tawarkan beberapa sudut pandang.",
    presetTasksTitle: "Bantu beresin tugas",
    presetTasksDescription:
      "Ringkas teks, rapihin tulisan, atau jawab pertanyaan cepat.",
    presetTasksPrompt:
      "Bantu saya menyelesaikan tugas. Saya mungkin perlu meringkas teks, merapikan tulisan, atau mendapat jawaban cepat.",
    loadingConversation: "Memuat percakapan...",
    processingResponse: "Memproses respon...",
    searchingWeb: "Mencari sumber web terbaru...",
    webSources: "Sumber web",
    published: "Terbit",
    regenerateResponse: "Regenerasi",
    jumpToLatest: "Ke pesan terbaru",
    editMessage: "Edit pesan",
    editMessagePlaceholder: "Ubah isi pesan...",
    saveMessageEdit: "Simpan perubahan",
    editMessageConflict:
      "Pesan sudah berubah. Muat ulang percakapan lalu coba lagi.",
    editMessageFailed: "Pesan tidak dapat diperbarui. Coba lagi.",
    copied: "Tersalin",
    copyMessage: "Salin teks pesan",
    messagePlaceholder: "Tulis pesan...",
    newLineHint: "Shift + Enter untuk baris baru",
    stopGenerationTitle: "Hentikan pembuatan respon",
    stopGeneration: "Hentikan respon",
    sendMessage: "Kirim pesan",
    disclaimer:
      "Arun-D'Chat dapat melakukan kesalahan. Harap verifikasi data penting secara independen.",
    chatCommunicationError:
      "Terjadi kesalahan saat berkomunikasi dengan AI.",
    chatRequestTimeout:
      "Respons AI terhenti terlalu lama. Permintaan dihentikan—silakan coba lagi.",
    memoryIndexed: "Memori Terindeks",
    memoryBackendPgvector: "pgvector RAG",
    memoryBackendLocal: "Memori Lokal",
    memorySubtitle:
      "Fakta teknis dan preferensi kerja yang diindeks secara otomatis.",
    closeMemoryWindow: "Tutup jendela memori",
    memorySearch: "Saring berdasarkan kata kunci...",
    deleteAllMemories: "Hapus semua memori",
    resetting: "Mereset...",
    resetMemory: "Reset Memori",
    addFact: "Tambah Fakta",
    manualFactTitle: "Input Fakta Manual",
    memoryExample:
      "Contoh: Pengguna adalah senior engineer dengan fokus arsitektur sistem dan TypeScript.",
    category: "Kategori:",
    categoryAll: "Semua",
    categoryPreference: "Preferensi",
    categoryFact: "Fakta",
    categoryProfile: "Profil",
    categoryWork: "Pekerjaan",
    categoryGoal: "Tujuan",
    categoryGeneral: "Umum",
    saving: "Menyimpan...",
    saveToVector: "Simpan ke Vektor",
    loadingMemoryIndex: "Memuat indeks memori...",
    noMemoryTitle: "Belum ada data memori yang tersimpan.",
    noMemoryDescription:
      "Fakta baru akan otomatis diekstrak saat Anda berdiskusi, atau Anda dapat menambahkannya secara manual.",
    deleteMemory: "Hapus memori",
    confirmDeleteMemory: "Hapus catatan memori ini secara permanen?",
    confirmResetAllMemories:
      "Apakah Anda yakin ingin menghapus seluruh data memori?\n\nTindakan ini akan menghapus semua informasi personal, fakta, dan preferensi yang diingat AI tentang Anda. Riwayat percakapan tidak akan terhapus.",
    saveMemoryFailed: "Gagal menyimpan data memori",
    resetMemoryFailed: "Gagal mereset data memori",
    newFactSavedPgvector:
      "Fakta baru berhasil disimpan ke database vektor pgvector.",
    newFactSavedLocal:
      "Fakta baru disimpan pada memori lokal sesi aktif.",
    memoryResetSuccess: "Seluruh data memori berhasil direset secara permanen.",
    total: "Total:",
    entries: "entri",
    memoryFooterPgvector: "pgvector Cosine Distance Matching",
    memoryFooterLocal: "Penyimpanan Memori Lokal Sesi Aktif",
    copyCode: "Salin Kode",
    copiedCode: "Tersalin!",
    copy: "Salin",
    runPreview: "Jalankan preview",
    runCode: "Jalankan kode",
    codePreview: "Preview kode",
    closePreview: "Tutup preview",
    previewViewport: "Ukuran tampilan preview",
    previewDesktop: "Desktop",
    previewTablet: "Tablet",
    previewMobile: "Ponsel",
    previewWidth: "Lebar",
    previewHeight: "Tinggi",
    previewSandboxNotice: "Preview lokal terisolasi; akses jaringan diblokir.",
    pythonRuntimeNotice:
      "Python berjalan di browser lokal. Matplotlib tersedia; Seaborn belum disertakan.",
    pythonLoadingRuntime: "Memuat runtime Python...",
    pythonLoadingPackages: "Memuat library Python...",
    pythonRunning: "Menjalankan kode Python...",
    pythonTimeout: "Waktu eksekusi Python habis (90 detik).",
    pythonInputHint:
      "Input program (satu nilai per baris sesuai urutan input(); Enter kirim, Shift+Enter baris baru)",
    pythonInputRequired:
      "Program dijalankan ulang dari awal dan meminta input tambahan. Isi semua nilai dari awal sesuai urutan input(), lalu kirim.",
    pythonSubmitInput: "Kirim input",
    pythonNoOutput: "Kode selesai tanpa menghasilkan teks atau grafik.",
    pythonOutput: "Output",
    pythonDiagnostics: "Peringatan / pesan diagnostik",
    pythonPlot: "Grafik",
    plainText: "teks",
    attachImage: "Lampirkan gambar (JPG, PNG, WEBP)",
    attachFiles: "Lampirkan gambar atau dokumen (PDF, DOCX, TXT, XLSX, CSV, PPTX)",
    removeImage: "Hapus gambar",
    removeDocument: "Hapus dokumen",
    dropImagesHere: "Lepaskan gambar di sini (maks. 4 gambar)",
    dropFilesHere: "Lepaskan gambar atau dokumen di sini (PDF, DOCX, TXT, XLSX, CSV, PPTX)",
    processingImages: "Memproses gambar...",
    processingFiles: "Memproses lampiran...",
    processingDocuments: "Mengekstrak isi dokumen...",
    analyzingImages: "Menganalisis gambar...",
    analyzingDocuments: "Membaca dan menganalisis dokumen...",
    invalidImageType: "Format tidak didukung. Gunakan JPG, JPEG, PNG, atau WEBP.",
    invalidFileType: "Format file tidak didukung. Gunakan gambar (JPG, PNG, WEBP) atau dokumen (PDF, DOCX, TXT, XLSX, CSV, PPTX).",
    imageTooLarge: "Ukuran gambar melebihi batas maksimal 5 MB.",
    documentTooLarge: "Ukuran dokumen melebihi batas maksimal 10 MB.",
    tooManyImages: "Maksimal 4 gambar per pesan.",
    tooManyDocuments: "Maksimal 3 dokumen per pesan.",
    imageReadError: "Gagal membaca file gambar.",
    documentReadError: "Gagal mengekstrak file dokumen.",
    documentReadyPrefix: "Dokumen siap:",
    documentChunksLabel: "bagian",
    imagePreview: "Pratinjau gambar",
    documentPreview: "Pratinjau dokumen",
    openDocument: "Buka pratinjau dokumen",
    closeDocumentPreview: "Tutup pratinjau dokumen",
    documentTextPreviewNotice:
      "Pratinjau menampilkan teks yang berhasil diekstrak; tata letak dan ilustrasi asli tidak ditampilkan.",
    documentPreviewTruncated:
      "Dokumen terlalu besar untuk diindeks sepenuhnya; sebagian isi mungkin tidak tersedia.",
    uploadedImageAlt: "Gambar terlampir",
    closeImagePreview: "Tutup pratinjau gambar",
  },
  en: {
    settings: "Settings",
    aiProviders: "AI providers & models",
    aiSettingsTitle: "AI settings",
    aiSettingsDescription:
      "API keys are sent directly to the server and are never returned to the browser.",
    aiSettingsPassword: "Settings password",
    aiSettingsPasswordHint:
      "Set AI_SETTINGS_PASSWORD in the server environment to unlock settings.",
    unlockAISettings: "Unlock settings",
    lockAISettings: "Lock settings",
    providerConnection: "Connection",
    testConnection: "Test connection",
    testingConnection: "Testing...",
    connected: "Connected",
    keyConfigured: "Key configured",
    connectionFailed: "Connection failed",
    notConfigured: "Not configured",
    keyManagedByEnvironment: "Gemini key is managed in the server environment.",
    keyEnvironmentManaged: "API key is managed in the server environment.",
    providerApiKey: "Provider API key",
    saveApiKey: "Save key",
    deleteApiKey: "Delete saved key",
    keySaved: "API key saved encrypted on the server.",
    keyDeleted: "Saved API key deleted.",
    aiDefaultModel: "Default model for new chats",
    aiFallback: "Automatically fall back to another provider",
    aiSettingsEncryptionHint:
      "Saving keys requires AI_SETTINGS_ENCRYPTION_KEY on the server.",
    noModelsAvailable: "No active models. Connect a provider in Settings.",
    noModelsForProvider: "This provider has no active chat models.",
    noMatchingModels: "No models match your search.",
    availableModels: "models available",
    modelSelector: "Choose an AI model",
    chooseModel: "Choose model",
    responseMode: "Response mode",
    responseModeHint:
      "The mode applies to the next request and does not change the model.",
    responseModeFast: "Fast",
    responseModeBalanced: "Balanced (default)",
    responseModeDeep: "Deep thinking",
    responseModeFastShort: "Fast",
    responseModeBalancedShort: "Balanced",
    responseModeDeepShort: "Think",
    responseModeFastDescription: "Concise answers focused on speed.",
    responseModeBalancedDescription: "A balance of speed and detail.",
    responseModeDeepDescription: "Deeper analysis for complex tasks.",
    contextUsage: "Context usage",
    usageNotAvailable: "Usage unavailable",
    searchModels: "Search models",
    back: "Back",
    showKey: "Show API key",
    hideKey: "Hide API key",
    enabled: "Enabled",
    disabled: "Disabled",
    contextNotMeasured: "Context usage is measured after the first response.",
    modelFree: "Free",
    freeModels: "Free models",
    paidModels: "Paid models",
    modelFreeHint:
      "A free tier is available for this model; quotas and billing vary by provider account.",
    modelPaid: "Paid",
    modelDeprecated: "Deprecated",
    modelRetired: "Retired",
    modelTemporarilyUnavailable: "Temporarily unavailable",
    modelStatusUnknown: "Status unverified",
    modelReplacement: "Recommended replacement",
    contextRemaining: "Context remaining",
    contextUnused: "Full capacity",
    contextTokens: "tokens",
    providerFallbackNotice: "Provider failed; switched model to",
    theme: "Theme",
    accentColor: "Accent color",
    accentGreen: "Green",
    accentRed: "Red",
    accentYellow: "Yellow",
    accentBlue: "Blue",
    accentGray: "Gray",
    aiPersonality: "AI personality",
    aiPersonalityDescription:
      "Set the tone or character the AI should use in all chats.",
    aiPersonalityPlaceholder:
      "Example: Be casual, friendly, and concise. Call me by my first name.",
    characters: "characters",
    savePersonality: "Save personality",
    personalitySaved: "Personality saved and will be used in all chats.",
    personalitySaveFailed: "Could not save personality. Please try again.",
    personalityTooLong: "AI personality is limited to 4,000 characters.",
    language: "Language",
    chooseLanguage: "Choose app language",
    indonesian: "Indonesian",
    english: "English",
    yourName: "Your name",
    defaultUserName: "You",
    nameDescription: "This name appears above the messages you send.",
    nameRequired: "Name cannot be empty.",
    nameSaveFailed: "Could not save your name. Please try again.",
    closeNameSettings: "Close name settings",
    cancel: "Cancel",
    save: "Save",
    close: "Close",
    closeNavigation: "Close navigation",
    openSidebar: "Open sidebar",
    closeSidebar: "Close sidebar",
    resizeSidebar: "Drag to resize the sidebar",
    newChat: "New chat",
    conversations: "Conversations",
    searchConversations: "Search conversations",
    recentChats: "Recent conversations",
    recentsTitle: "Recents",
    noRecentChats: "No chats from the last 5 days.",
    chatSearchPlaceholder: "Search chats or message content...",
    searchResults: "Search results",
    searchingChats: "Searching conversations...",
    noSearchResults: "No matching chats or messages.",
    chatSearchFailed: "Chat search failed. Please try again.",
    clearSearch: "Clear search text",
    noMatchingConversations: "No matching conversations.",
    historyEmpty: "Conversations you start will appear here.",
    today: "Today",
    yesterday: "Yesterday",
    last7Days: "Last 7 days",
    older: "Older",
    deleteConversation: "Delete conversation",
    confirmDeleteConversation: "Delete this conversation permanently?",
    clearAllHistory: "Clear all history",
    clearAllHistoryHint: "Permanently delete all conversations",
    clearingHistory: "Clearing history...",
    confirmClearAllHistory:
      "Permanently delete all conversation history? Your AI memories will not be deleted.",
    clearHistoryFailed: "Could not delete conversation history. Please try again.",
    manageMemory: "Manage memory",
    memoryAI: "AI memory",
    manageFacts: "Manage facts and preferences",
    chooseTheme: "Choose theme",
    lightMode: "Light mode",
    darkMode: "Dark mode",
    welcomeHeading: "What are you working on?",
    welcomeDescription:
      "Ask about code, save preferences, or compare technical options.",
    presetCasualTitle: "Casual chat",
    presetCasualDescription:
      "Start a light chat, talk about random stuff, or share how your day is going.",
    presetCasualPrompt:
      "Let's have a casual chat. Ask how my day is going or bring up something light.",
    presetIdeasTitle: "Brainstorm & ideas",
    presetIdeasDescription:
      "Drop rough ideas, plans, or small dilemmas to think through together.",
    presetIdeasPrompt:
      "Help me think through an idea, plan, or small dilemma. Ask questions and offer a few useful perspectives.",
    presetTasksTitle: "Get tasks done",
    presetTasksDescription:
      "Summarize text, polish writing, or get quick answers.",
    presetTasksPrompt:
      "Help me get a task done. I may need a summary, polished writing, or a quick answer.",
    loadingConversation: "Loading conversation...",
    processingResponse: "Generating a response...",
    searchingWeb: "Searching the web for current sources...",
    webSources: "Web sources",
    published: "Published",
    regenerateResponse: "Regenerate response",
    jumpToLatest: "Jump to latest message",
    editMessage: "Edit message",
    editMessagePlaceholder: "Edit message...",
    saveMessageEdit: "Save changes",
    editMessageConflict:
      "This message has changed. Reload the conversation and try again.",
    editMessageFailed: "Could not update the message. Please try again.",
    copied: "Copied",
    copyMessage: "Copy message text",
    messagePlaceholder: "Write a message...",
    newLineHint: "Shift + Enter for a new line",
    stopGenerationTitle: "Stop response generation",
    stopGeneration: "Stop response",
    sendMessage: "Send message",
    disclaimer:
      "Arun-D'Chat can make mistakes. Please independently verify important information.",
    chatCommunicationError: "An error occurred while communicating with AI.",
    chatRequestTimeout:
      "The AI response stalled for too long. The request was stopped—please try again.",
    memoryIndexed: "Indexed memory",
    memoryBackendPgvector: "pgvector RAG",
    memoryBackendLocal: "Local memory",
    memorySubtitle:
      "Technical facts and work preferences indexed automatically.",
    closeMemoryWindow: "Close memory window",
    memorySearch: "Filter by keyword...",
    deleteAllMemories: "Delete all memories",
    resetting: "Resetting...",
    resetMemory: "Reset memory",
    addFact: "Add fact",
    manualFactTitle: "Add a fact manually",
    memoryExample:
      "Example: The user is a senior engineer focused on system architecture and TypeScript.",
    category: "Category:",
    categoryAll: "All",
    categoryPreference: "Preferences",
    categoryFact: "Facts",
    categoryProfile: "Profile",
    categoryWork: "Work",
    categoryGoal: "Goals",
    categoryGeneral: "General",
    saving: "Saving...",
    saveToVector: "Save to vector store",
    loadingMemoryIndex: "Loading memory index...",
    noMemoryTitle: "No memory has been saved yet.",
    noMemoryDescription:
      "New facts are extracted automatically as you chat, or you can add them manually.",
    deleteMemory: "Delete memory",
    confirmDeleteMemory: "Permanently delete this memory entry?",
    confirmResetAllMemories:
      "Are you sure you want to delete all memory?\n\nThis removes all personal information, facts, and preferences remembered by AI. Conversation history will not be deleted.",
    saveMemoryFailed: "Failed to save memory",
    resetMemoryFailed: "Failed to reset memory",
    newFactSavedPgvector: "New fact saved to the pgvector database.",
    newFactSavedLocal: "New fact saved to local memory for this session.",
    memoryResetSuccess: "All memory was permanently reset.",
    total: "Total:",
    entries: "entries",
    memoryFooterPgvector: "pgvector cosine distance matching",
    memoryFooterLocal: "Active session local memory storage",
    copyCode: "Copy code",
    copiedCode: "Copied!",
    copy: "Copy",
    runPreview: "Run preview",
    runCode: "Run code",
    codePreview: "Code preview",
    closePreview: "Close preview",
    previewViewport: "Preview viewport size",
    previewDesktop: "Desktop",
    previewTablet: "Tablet",
    previewMobile: "Mobile",
    previewWidth: "Width",
    previewHeight: "Height",
    previewSandboxNotice: "Isolated local preview; network access is blocked.",
    pythonRuntimeNotice:
      "Python runs in your browser. Matplotlib is available; Seaborn is not bundled.",
    pythonLoadingRuntime: "Loading Python runtime...",
    pythonLoadingPackages: "Loading Python packages...",
    pythonRunning: "Running Python code...",
    pythonTimeout: "Python execution timed out (90 seconds).",
    pythonInputHint:
      "Program input (one value per line in input() order; Enter sends, Shift+Enter adds a line)",
    pythonInputRequired:
      "The program restarts from the beginning and needs more input. Enter all values from the beginning in input() order, then send.",
    pythonSubmitInput: "Send input",
    pythonNoOutput: "Code finished without text or plots.",
    pythonOutput: "Output",
    pythonDiagnostics: "Warnings / diagnostics",
    pythonPlot: "Plot",
    plainText: "text",
    attachImage: "Attach image (JPG, PNG, WEBP)",
    attachFiles: "Attach images or documents (PDF, DOCX, TXT, XLSX, CSV, PPTX)",
    removeImage: "Remove image",
    removeDocument: "Remove document",
    dropImagesHere: "Drop images here (max 4 images)",
    dropFilesHere: "Drop images or documents here (PDF, DOCX, TXT, XLSX, CSV, PPTX)",
    processingImages: "Processing image...",
    processingFiles: "Processing attachments...",
    processingDocuments: "Extracting document content...",
    analyzingImages: "Analyzing image...",
    analyzingDocuments: "Reading and analyzing document...",
    invalidImageType: "Unsupported format. Use JPG, JPEG, PNG, or WEBP.",
    invalidFileType: "Unsupported file format. Use images (JPG, PNG, WEBP) or documents (PDF, DOCX, TXT, XLSX, CSV, PPTX).",
    imageTooLarge: "Image size exceeds the 5 MB limit.",
    documentTooLarge: "Document size exceeds the 10 MB limit.",
    tooManyImages: "Maximum 4 images per message.",
    tooManyDocuments: "Maximum 3 documents per message.",
    imageReadError: "Failed to read image file.",
    documentReadError: "Failed to extract document file.",
    documentReadyPrefix: "Document ready:",
    documentChunksLabel: "chunks",
    imagePreview: "Image preview",
    documentPreview: "Document preview",
    openDocument: "Open document preview",
    closeDocumentPreview: "Close document preview",
    documentTextPreviewNotice:
      "This preview shows extracted text; the original layout and illustrations are not displayed.",
    documentPreviewTruncated:
      "The document was too large to index fully; some content may be unavailable.",
    uploadedImageAlt: "Attached image",
    closeImagePreview: "Close image preview",
  },
} as const;

export type TranslationKey = keyof typeof translations.id;

interface LanguageContextValue {
  language: AppLanguage;
  setLanguage: (language: AppLanguage) => void;
  t: (key: TranslationKey) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState<AppLanguage>("id");

  useEffect(() => {
    try {
      const savedLanguage = localStorage.getItem("arun_language");
      if (savedLanguage === "id" || savedLanguage === "en") {
        setLanguageState(savedLanguage);
      }
    } catch (error) {
      console.error("Could not read the saved app language:", error);
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const setLanguage = useCallback((nextLanguage: AppLanguage) => {
    setLanguageState(nextLanguage);
    document.documentElement.lang = nextLanguage;

    try {
      localStorage.setItem("arun_language", nextLanguage);
    } catch (error) {
      console.error("Could not save the app language:", error);
    }
  }, []);

  const t = useCallback(
    (key: TranslationKey) => translations[language][key],
    [language]
  );

  const value = useMemo(
    () => ({ language, setLanguage, t }),
    [language, setLanguage, t]
  );

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context) {
    throw new Error("useLanguage must be used within a LanguageProvider.");
  }
  return context;
}
