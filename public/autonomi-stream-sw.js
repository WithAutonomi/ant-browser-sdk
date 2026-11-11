const STREAM_MARKER = "/__autonomi_stream/";
// Keep standalone-worker limits aligned with SDK_LIMITS; test/limits.test.ts checks them.
const STREAM_BLOCK_BYTES = 1024 * 1024;
// A block can wait on a record the client must first find, and the shared core
// retries a missing record after 15 and again after 45 seconds, so a shorter
// wait gave up on blocks that were still coming.
const RANGE_REQUEST_TIMEOUT_MS = 120_000;
// How long a cancelled range's port waits for the page's answer before it
// closes anyway: a page whose media source has closed answers nothing.
const CANCELLED_RANGE_GRACE_MS = 5_000;
const MAX_STREAM_FILE_BYTES = Number.MAX_SAFE_INTEGER;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
// While a media source is open its page messages this worker every 10 s, only
// so that Firefox keeps it running: Firefox stops a worker that has had no new
// event for 30 s, even one still answering a request. Receiving the message is
// all it takes.
self.addEventListener("message", () => {});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !url.pathname.includes(STREAM_MARKER)) return;
  event.respondWith(handleStreamRequest(event, url));
});

async function handleStreamRequest(event, url) {
  const sessionId = decodeURIComponent(
    url.pathname.split(STREAM_MARKER, 2)[1]?.split("/", 1)[0] ?? "",
  );
  const size = Number(url.searchParams.get("size"));
  const requestedContentType = url.searchParams.get("type") || "";
  const contentType =
    requestedContentType.length <= 255 && !/[\0\r\n]/u.test(requestedContentType)
      ? requestedContentType || "application/octet-stream"
      : "application/octet-stream";
  const name = url.searchParams.get("name") || "autonomi-file";
  if (
    !/^[a-f0-9]{32}$/u.test(sessionId) ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    size > MAX_STREAM_FILE_BYTES
  ) {
    return new Response("Invalid Autonomi stream URL", { status: 400 });
  }

  const parsed = parseRange(event.request.headers.get("range"), size);
  if (!parsed) {
    return new Response(null, {
      status: 416,
      headers: {
        "Accept-Ranges": "bytes",
        "Content-Range": `bytes */${size}`,
        "Cache-Control": "no-store",
      },
    });
  }
  const { start, end, partial } = parsed;
  const responseLength = end - start + 1;
  const headers = new Headers({
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(name)}`,
    "Content-Length": String(responseLength),
    "Content-Type": contentType,
    // The type comes from the file's own metadata. Never let the bytes be taken
    // for another type, or run as a page on this origin if opened directly.
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox; default-src 'none'",
  });
  if (partial) headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  if (event.request.method === "HEAD") {
    return new Response(null, { status: partial ? 206 : 200, headers });
  }
  if (event.request.method !== "GET") {
    return new Response("Method not allowed", { status: 405 });
  }

  let offset = start;
  // Set once the media element cancels this response, as it does on a seek:
  // no further block is asked of the page, and one already asked is
  // cancelled there.
  const cancellation = { cancelled: false, cancel: () => {} };
  const body = new ReadableStream({
    async pull(controller) {
      if (offset > end) {
        controller.close();
        return;
      }
      const length = Math.min(STREAM_BLOCK_BYTES, end - offset + 1);
      try {
        const bytes = await requestRangeFromPage(
          event.clientId,
          sessionId,
          offset,
          length,
          cancellation,
        );
        if (bytes.byteLength !== length) {
          throw new Error(
            `range reader returned ${bytes.byteLength} bytes, expected ${length}`,
          );
        }
        controller.enqueue(bytes);
        offset += bytes.byteLength;
      } catch (error) {
        if (!cancellation.cancelled) controller.error(error);
      }
    },
    cancel() {
      cancellation.cancelled = true;
      cancellation.cancel();
    },
  });
  return new Response(body, { status: partial ? 206 : 200, headers });
}

function parseRange(header, size) {
  if (!header) return { start: 0, end: size - 1, partial: false };
  const match = /^bytes=(\d*)-(\d*)$/u.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return undefined;
  let start;
  let end;
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return undefined;
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return undefined;
    if (start >= size || end < start) return undefined;
    end = Math.min(end, size - 1);
  }
  return { start, end, partial: true };
}

// `cancellation` is the response's: once it is cancelled, nothing more is
// asked of the page, and a range already asked is cancelled there.
async function requestRangeFromPage(clientId, sessionId, start, length, cancellation) {
  let client = clientId ? await self.clients.get(clientId) : undefined;
  if (!client) {
    const candidates = await self.clients.matchAll({
      type: "window",
      includeUncontrolled: true,
    });
    client = candidates[0];
  }
  if (cancellation.cancelled) throw new Error("The media request was cancelled");
  if (!client) throw new Error("No browser page is available to serve the file range");

  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const fail = (error) => {
      clearTimeout(timeout);
      channel.port1.close();
      reject(error);
    };
    // The page answers a cancelled range too, which closes the port, or the
    // port closes after a grace period.
    cancellation.cancel = () => {
      clearTimeout(timeout);
      channel.port1.postMessage({ type: "autonomi-file-range-cancel" });
      timeout = setTimeout(() => channel.port1.close(), CANCELLED_RANGE_GRACE_MS);
      reject(new Error("The media request was cancelled"));
    };
    let timeout = setTimeout(() => {
      fail(new Error("Autonomi file range request timed out"));
    }, RANGE_REQUEST_TIMEOUT_MS);
    channel.port1.onmessage = (event) => {
      clearTimeout(timeout);
      channel.port1.close();
      if (!event.data?.ok) {
        reject(new Error(event.data?.error || "Autonomi file range request failed"));
        return;
      }
      resolve(new Uint8Array(event.data.bytes));
    };
    channel.port1.onmessageerror = () => {
      fail(new Error("Autonomi file range response could not be decoded"));
    };
    channel.port1.start();
    try {
      client.postMessage(
        { type: "autonomi-file-range", sessionId, start, length },
        [channel.port2],
      );
    } catch (error) {
      channel.port2.close();
      fail(error);
    }
  });
}
