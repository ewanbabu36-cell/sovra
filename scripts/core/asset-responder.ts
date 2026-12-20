import fs from 'node:fs';
import type http from 'node:http';

/**
 * Serves a static asset asynchronously without blocking the Node.js event loop,
 * computing deterministic weak ETag from file size and mtimeMs.
 */
export async function serveStaticAssetAsync(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  filePath: string,
  contentType: string,
  cacheControl: string,
): Promise<boolean> {
  try {
    const stat = await fs.promises.stat(filePath);
    if (!stat.isFile()) return false;
    const etag = `"${stat.size}-${stat.mtimeMs.toString(36)}"`;
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304);
      res.end();
      return true;
    }
    const payload = await fs.promises.readFile(filePath);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': cacheControl,
      ETag: etag,
    });
    res.end(payload);
    return true;
  } catch {
    return false;
  }
}
