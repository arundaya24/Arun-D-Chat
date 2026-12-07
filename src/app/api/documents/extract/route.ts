import { NextResponse } from "next/server";
import { AISettingsScope } from "@/lib/ai/settings";
import {
  getAISettingsScopeFromSession,
  getClientIp,
  requireRequestSession,
  verifySameOrigin,
} from "@/lib/auth/session";
import {
  DocumentExtractionError,
  extractDocumentAttachment,
} from "@/lib/chat/document-extractor";
import { MAX_DOCUMENT_FILE_BYTES } from "@/lib/chat/documents";
import { checkRateLimit } from "@/lib/rate-limit";

export const maxDuration = 45;

export async function POST(req: Request) {
  try {
    if (!verifySameOrigin(req)) {
      return NextResponse.json(
        { error: "Permintaan lintas asal ditolak." },
        { status: 403 }
      );
    }

    const auth = await requireRequestSession(req);
    if (!auth.ok) return auth.response;

    const ip = getClientIp(req);
    const rateCheck = checkRateLimit(
      `doc_extract:${auth.session.userId}:${ip}`,
      30,
      60 * 1000
    );
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          error:
            "Terlalu banyak permintaan unggah dokumen. Silakan tunggu sebentar.",
        },
        { status: 429 }
      );
    }

    const settingsScope: AISettingsScope = getAISettingsScopeFromSession(
      auth.session
    );

    const contentType = req.headers.get("content-type") || "";
    if (!contentType.includes("multipart/form-data")) {
      return NextResponse.json(
        { error: "Permintaan harus menggunakan multipart/form-data." },
        { status: 400 }
      );
    }

    const formData = await req.formData();
    const fileEntry = formData.get("file");
    if (!(fileEntry instanceof File)) {
      return NextResponse.json(
        { error: "File dokumen tidak ditemukan dalam permintaan." },
        { status: 400 }
      );
    }

    if (fileEntry.size === 0) {
      return NextResponse.json(
        { error: "File dokumen kosong." },
        { status: 400 }
      );
    }

    if (fileEntry.size > MAX_DOCUMENT_FILE_BYTES) {
      return NextResponse.json(
        { error: "Ukuran dokumen melebihi batas maksimal 10 MB." },
        { status: 413 }
      );
    }

    const arrayBuffer = await fileEntry.arrayBuffer();
    const document = await extractDocumentAttachment({
      fileName: fileEntry.name,
      mimeType: fileEntry.type,
      bytes: new Uint8Array(arrayBuffer),
      settingsScope,
    });

    return NextResponse.json({ document });
  } catch (error) {
    if (error instanceof DocumentExtractionError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }
    console.error(
      "Kesalahan ekstraksi dokumen:",
      error instanceof Error ? error.message : "unknown error"
    );
    return NextResponse.json(
      { error: "Terjadi kesalahan saat memproses file dokumen." },
      { status: 500 }
    );
  }
}
