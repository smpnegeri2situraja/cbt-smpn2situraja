export const SAFE_VERCEL_CHUNK_BYTES = 1_100_000;

export function estimateJsonByteSize(value: unknown): number {
  try {
    const json = JSON.stringify(value);
    if (!json) return 0;
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(json).length;
    }
    return json.length * 2;
  } catch {
    return 0;
  }
}

export function chunkArrayByBytes<T>(
  items: T[],
  maxBytes = SAFE_VERCEL_CHUNK_BYTES,
  maxItemsPerChunk = 250
): T[][] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const chunks: T[][] = [];
  let current: T[] = [];
  let currentBytes = 2; // []

  for (const item of items) {
    const itemBytes = estimateJsonByteSize(item) + 1;
    if (
      current.length > 0 &&
      (currentBytes + itemBytes > maxBytes || current.length >= maxItemsPerChunk)
    ) {
      chunks.push(current);
      current = [item];
      currentBytes = 2 + itemBytes;
    } else {
      current.push(item);
      currentBytes += itemBytes;
    }
  }

  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

export async function parseApiJson<T = any>(
  res: Response,
  fallbackError = 'Terjadi kesalahan pada server'
): Promise<T> {
  const rawText = await res.text().catch(() => '');
  const trimmed = rawText.trim();

  if (trimmed) {
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (!res.ok) {
          const msg = parsed?.error || parsed?.message || `${fallbackError} (HTTP ${res.status})`;
          throw new Error(msg);
        }
        return parsed as T;
      } catch (err) {
        if (err instanceof Error && !err.message.toLowerCase().includes('json')) {
          throw err;
        }
      }
    }
  }

  if (res.status === 413 || trimmed.toLowerCase().includes('request entity too large')) {
    throw new Error(
      'Ukuran data melebihi batas transfer sekali kirim server (4.5 MB). Sistem akan memecah pengiriman menjadi beberapa bagian otomatis.'
    );
  }

  if (!res.ok) {
    const cleanText = trimmed
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 180);
    throw new Error(cleanText || `${fallbackError} (HTTP ${res.status})`);
  }

  if (trimmed) {
    throw new Error(`${fallbackError} (respons server bukan JSON yang valid)`);
  }

  return {} as T;
}

export async function parseApiArrayJson<T = any>(
  res: Response,
  fallbackError = 'Terjadi kesalahan pada server'
): Promise<T[]> {
  const rawText = await res.text().catch(() => '');
  const trimmed = rawText.trim();

  if (!trimmed) {
    if (!res.ok) {
      throw new Error(`${fallbackError} (HTTP ${res.status})`);
    }
    return [];
  }

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (!res.ok) {
        const msg = parsed?.error || parsed?.message || `${fallbackError} (HTTP ${res.status})`;
        throw new Error(msg);
      }
      if (Array.isArray(parsed)) {
        return parsed as T[];
      }
      throw new Error(`${fallbackError} (format data server tidak berupa daftar)`);
    } catch (err) {
      if (err instanceof Error && !err.message.toLowerCase().includes('json')) {
        throw err;
      }
    }
  }

  if (res.status === 413 || trimmed.toLowerCase().includes('request entity too large')) {
    throw new Error(
      'Ukuran data melebihi batas transfer sekali kirim server (4.5 MB). Sistem akan memecah pengiriman menjadi beberapa bagian otomatis.'
    );
  }

  if (!res.ok) {
    const cleanText = trimmed
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 180);
    throw new Error(cleanText || `${fallbackError} (HTTP ${res.status})`);
  }

  throw new Error(`${fallbackError} (respons server bukan array JSON yang valid)`);
}

export async function tryParseJsonResponse<T = any>(res: Response): Promise<T | null> {
  const rawText = await res.text().catch(() => '');
  const trimmed = rawText.trim();
  if (!trimmed || (!trimmed.startsWith('{') && !trimmed.startsWith('['))) {
    return null;
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    return null;
  }
}
