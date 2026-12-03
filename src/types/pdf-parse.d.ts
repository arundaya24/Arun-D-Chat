declare module "pdf-parse/lib/pdf-parse.js" {
  interface PdfPageTextContent {
    items: Array<{ str?: string; transform?: number[] }>;
  }

  interface PdfPageData {
    pageIndex?: number;
    getTextContent: (options?: {
      normalizeWhitespace?: boolean;
      disableCombineTextItems?: boolean;
    }) => Promise<PdfPageTextContent>;
  }

  interface PdfParseOptions {
    max?: number;
    pagerender?: (pageData: PdfPageData) => Promise<string> | string;
  }

  interface PdfParseResult {
    numpages: number;
    numrender: number;
    info: Record<string, unknown>;
    metadata: unknown;
    text: string;
    version: string;
  }

  export default function pdfParse(
    dataBuffer: Buffer,
    options?: PdfParseOptions
  ): Promise<PdfParseResult>;
}
