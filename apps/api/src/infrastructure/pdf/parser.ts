import { Worker } from "node:worker_threads";
import type { Env } from "../../config/env.js";
import type { ParserReply } from "./protocol.js";

export class PdfFailure extends Error {
  constructor(public code: string) {
    super(code);
  }
}

export function openParser(bytes: Uint8Array<ArrayBuffer>, env: Env) {
  const worker = new Worker(new URL("./pdf-thread.js", import.meta.url), {
    workerData: {
      bytes,
      maxPages: env.PDF_MAX_PAGES,
      maxItems: env.PDF_MAX_TEXT_ITEMS,
      maxChars: env.PDF_MAX_TEXT_CHARS,
    },
    transferList: [bytes.buffer],
    resourceLimits: {
      maxOldGenerationSizeMb: 128,
      maxYoungGenerationSizeMb: 24,
    },
  });
  let pending:
    | { resolve: (value: ParserReply) => void; reject: (error: Error) => void }
    | undefined;
  let failure: Error | undefined;
  function fail(error: Error) {
    failure ??= error;
    pending?.reject(failure);
    pending = undefined;
  }
  worker.on("message", (result: ParserReply) => {
    if (result.type === "error") fail(new PdfFailure(result.code));
    else {
      pending?.resolve(result);
      pending = undefined;
    }
  });
  worker.on("error", () => fail(new Error("PARSER_INTERRUPTED")));
  worker.on("exit", () => fail(new Error("PARSER_EXITED")));
  const timeout = setTimeout(() => {
    fail(new PdfFailure("PDF_TIMEOUT"));
    void worker.terminate();
  }, env.PDF_EXTRACTION_TIMEOUT_MS);
  function receive() {
    return new Promise<ParserReply>((resolve, reject) => {
      if (failure) reject(failure);
      else pending = { resolve, reject };
    });
  }
  const opened = receive();
  return {
    async pageCount() {
      const result = await opened;
      if (result.type !== "opened") throw new Error("PARSER_PROTOCOL");
      return result.pageCount;
    },
    async page(pageNumber: number) {
      const reply = receive();
      if (!failure) worker.postMessage(pageNumber);
      const result = await reply;
      if (result.type !== "page" || result.page.pageNumber !== pageNumber)
        throw new Error("PARSER_PROTOCOL");
      return result.page;
    },
    async close() {
      clearTimeout(timeout);
      await worker.terminate();
    },
  };
}
