import { parentPort, workerData } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import {
  getDocument,
  Util,
  PasswordException,
  PermissionFlag,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import type { Point, SourceItem } from "@policydiff/contracts";
import type { ParsedBlock, ParsedPage, ParserReply } from "./protocol.js";

const port = parentPort!;
const input = workerData as {
  bytes: Uint8Array;
  maxPages: number;
  maxItems: number;
  maxChars: number;
};
const numbered = /^(?:§\s*)?\d+(?:\.\d+)*[.)]?\s+\S/;
const allCapsHeading = (text: string) => {
  const letters = text.replace(/[^A-Za-z]/g, "");
  return (
    letters.length >= 4 &&
    letters === letters.toUpperCase() &&
    text.length <= 115 &&
    !/[.?!]$/.test(text)
  );
};
const subtitleLine = (text: string) =>
  /^\([A-Z][A-Za-z0-9 &/,-]{3,85}\)$/.test(text);
const proseNumberedSentence = (text: string) =>
  numbered.test(text) &&
  (text.length > 78 || /[.?!]$/.test(text) || /:\s+\S.{20,}/.test(text));
const shortTopicHeading = (text: string) =>
  numbered.test(text) && !proseNumberedSentence(text);
const titleCaseHeading = (text: string) =>
  text.length >= 4 &&
  text.length <= 72 &&
  !/[.?!,;]$/.test(text) &&
  !/^(note|tip|disclaimer|example|page)\b/i.test(text) &&
  /^[A-Z][A-Za-z0-9\s/&()'–-]{3,71}$/.test(text) &&
  text.split(/\s+/).length <= 9;
const clamp = (value: number) => Math.max(0, Math.min(1, value));
let itemCount = 0;
let charCount = 0;

function send(reply: ParserReply) {
  port.postMessage(reply);
}

async function run() {
  const packageRoot = new URL(
    "./",
    import.meta.resolve("pdfjs-dist/package.json"),
  );
  const assetDir = (dir: string) =>
    fileURLToPath(new URL(dir, packageRoot)).replace(/\\/g, "/");
  const task = getDocument({
    data: input.bytes,
    stopAtErrors: true,
    disableFontFace: true,
    useWasm: false,
    useWorkerFetch: false,
    maxImageSize: 16_000_000,
    verbosity: 0,
    cMapUrl: assetDir("cmaps/"),
    cMapPacked: true,
    standardFontDataUrl: assetDir("standard_fonts/"),
  });
  const pdf = await task.promise;
  const permissions = await pdf.getPermissions();
  if (permissions && !permissions.has(PermissionFlag.COPY)) {
    send({ type: "error", code: "PDF_RESTRICTED" });
    await task.destroy();
    return;
  }
  if (pdf.numPages < 1 || pdf.numPages > input.maxPages) {
    send({ type: "error", code: "PDF_PAGE_LIMIT" });
    await task.destroy();
    return;
  }
  const bookmarks = new Set(
    ((await pdf.getOutline()) ?? [])
      .slice(0, 100)
      .map((entry) => entry.title.trim()),
  );
  send({ type: "opened", pageCount: pdf.numPages });
  port.on("message", (pageNumber: number) => {
    void extract(pageNumber)
      .then((page) => send({ type: "page", page }))
      .catch(() => send({ type: "error", code: "PDF_MALFORMED" }));
  });

  async function extract(pageNumber: number): Promise<ParsedPage> {
    const page = await pdf.getPage(pageNumber);
    try {
      const viewport = page.getViewport({ scale: 1 });
      const { width, height } = viewport;
      if (
        !Number.isFinite(width) ||
        !Number.isFinite(height) ||
        width <= 0 ||
        height <= 0
      )
        throw new Error("INVALID_VIEWPORT");
      const stream = page.streamTextContent({ disableNormalization: true });
      const reader = stream.getReader();
      const warnings = new Set<string>();
      const runs: {
        item: SourceItem;
        x: number;
        y: number;
        size: number;
        bold: boolean;
      }[] = [];
      const styles: Record<
        string,
        {
          ascent?: number;
          descent?: number;
          vertical?: boolean;
          fontFamily?: string;
        }
      > = Object.create(null);
      let truncated = false;
      let pageChars = 0;
      try {
        while (!truncated) {
          const { value, done } = await reader.read();
          if (done) break;
          Object.assign(styles, value.styles);
          for (const source of value.items) {
            if (!("str" in source) || !source.str.trim()) continue;
            if (
              ++itemCount > input.maxItems ||
              (charCount += source.str.length) > input.maxChars ||
              (pageChars += source.str.length) > 80_000 ||
              runs.length >= 4000 ||
              source.str.length > 4000
            ) {
              truncated = true;
              break;
            }
            const transform = Util.transform(
              viewport.transform,
              source.transform,
            );
            const [a, b, c, d, x, y] = transform;
            const scale = Math.hypot(a, b);
            const size = Math.hypot(c, d);
            const style = styles[source.fontName];
            const commonFont = page.commonObjs.has(source.fontName)
              ? (page.commonObjs.get(source.fontName) as { name?: string } | null)
              : null;
            const fontLabel = `${style?.fontFamily ?? ""} ${commonFont?.name ?? ""}`;
            const ascent = style?.ascent;
            const descent = style?.descent;
            const length = Math.abs(source.width);
            let quad: Point[] | null = null;
            if (
              !style?.vertical &&
              scale > 0 &&
              length > 0 &&
              Number.isFinite(ascent) &&
              Number.isFinite(descent) &&
              transform.every(Number.isFinite) &&
              Number.isFinite(length)
            ) {
              const point = (advance: number, rise: number): Point => [
                clamp((x + (a / scale) * advance + c * rise) / width),
                clamp((y + (b / scale) * advance + d * rise) / height),
              ];
              const corners = [
                point(0, ascent!),
                point(length, ascent!),
                point(length, descent!),
                point(0, descent!),
              ];
              const [p, q, r] = corners;
              const area = Math.abs(
                (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]),
              );
              if (area > 1e-10) quad = corners;
            }
            if (!quad)
              warnings.add("Some text lacks reliable highlight geometry.");
            runs.push({
              x: Number.isFinite(x) ? x / width : 0,
              y: Number.isFinite(y) ? y / height : 0,
              size: Number.isFinite(size) ? size : 0,
              bold: /bold|black|heavy|semibold|demi/i.test(fontLabel),
              item: {
                id: runs.length,
                text: source.str,
                start: 0,
                end: 0,
                quad,
                transform: source.transform.map((n: number) =>
                  Number.isFinite(n) ? n : 0,
                ),
                font: source.fontName,
                height: Number.isFinite(size) ? size : 0,
                eol: source.hasEOL,
              },
            });
          }
        }
      } finally {
        if (truncated) await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      if (truncated)
        warnings.add("Extraction reached a configured safety limit.");
      const sizes = runs.map((run) => run.size).sort((a, b) => a - b);
      const median = sizes[Math.floor(sizes.length / 2)] || 1;
      const sorted = [...runs].sort((a, b) => a.y - b.y || a.x - b.x);
      const lines: (typeof runs)[] = [];
      for (const run of sorted) {
        const line = lines.at(-1);
        if (
          line &&
          line.length < 32 &&
          Math.abs(line[0].y - run.y) * height < Math.max(2, median * 0.35)
        )
          line.push(run);
        else lines.push([run]);
      }
      const blocks: ParsedBlock[] = [];
      const tableLines = new Set(
        lines.filter((line) => {
          line.sort((a, b) => a.x - b.x);
          return line.some(
            (run, i) =>
              i > 0 &&
              run.x -
                Math.max(
                  ...(line[i - 1].item.quad?.map((point) => point[0]) ?? [
                    line[i - 1].x,
                  ]),
                ) >
                0.12,
          );
        }),
      );
      if (tableLines.size >= 2)
        warnings.add(
          "Columns or tables may affect reading order. Check the original page.",
        );
      for (const [index, line] of lines.entries()) {
        let originalText = "";
        const items = line.map(({ item }) => {
          if (
            originalText &&
            !/\s$/.test(originalText) &&
            !/^\s/.test(item.text)
          )
            originalText += " ";
          const start = originalText.length;
          originalText += item.text;
          return { ...item, start, end: originalText.length };
        });
        const title = originalText.trim();
        const previous = lines[index - 1]?.[0].y;
        const whitespace =
          previous === undefined ||
          Math.abs(line[0].y - previous) * height > median * 1.35;
        const isTableLine = tableLines.has(line);
        const edge =
          line[0].y < 0.13
            ? "header_candidate"
            : line[0].y > 0.88
              ? "footer_candidate"
              : null;
        const allBold = line.length > 0 && line.every((run) => run.bold);
        const largeHeading =
          line.some((run) => run.size > median * 1.18) &&
          !proseNumberedSentence(title);
        const boldHeading =
          allBold && whitespace && !/[.?!]$/.test(title) && title.length <= 95;
        const heading =
          title.length >= 2 &&
          title.length <= 130 &&
          !isTableLine &&
          !edge &&
          (bookmarks.has(title) ||
            largeHeading ||
            boldHeading ||
            (whitespace && allCapsHeading(title)) ||
            subtitleLine(title) ||
            shortTopicHeading(title) ||
            (whitespace && titleCaseHeading(title)));
        const blockType =
          edge ??
          (isTableLine
            ? "table_candidate"
            : heading
              ? "heading"
              : /^[•●○➢➔–-]\s/.test(title)
                ? "list"
                : "paragraph");
        const headingLevel =
          blockType === "heading"
            ? allCapsHeading(title) || largeHeading
              ? 1
              : subtitleLine(title)
                ? 2
                : Math.min(
                    6,
                    title.match(/^\d+(?:\.\d+)*/)?.[0].split(".").length ?? 2,
                  )
            : null;
        blocks.push({
          readingOrder: index,
          blockType,
          originalText,
          headingLevel,
          items,
        });
      }
      const extractedText = blocks
        .map((block) => block.originalText)
        .join("\n");
      if (extractedText.trim().length < 20)
        warnings.add(
          "Little or no extractable text. This page may be scanned.",
        );
      return {
        pageNumber,
        width,
        height,
        rotation: page.rotate,
        crop: page.view,
        extractedText,
        warnings: [...warnings],
        blocks,
      };
    } finally {
      page.cleanup();
    }
  }
}

void run().catch((error) =>
  send({
    type: "error",
    code:
      error instanceof PasswordException
        ? "PDF_PASSWORD_REQUIRED"
        : "PDF_MALFORMED",
  }),
);
