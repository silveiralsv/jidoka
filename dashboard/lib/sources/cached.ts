// A file read again only when its mtime or size changes; null when missing or when `parse` throws.
import { readFile, stat } from "node:fs/promises";

const cache = new Map<string, { key: string; value: unknown }>();

export async function cached<T>(file: string, parse: (text: string) => T): Promise<T | null> {
  try {
    const st = await stat(file);
    const key = `${st.mtimeMs}:${st.size}`;
    const hit = cache.get(file);
    if (hit?.key === key) return hit.value as T;
    const value = parse(await readFile(file, "utf8"));
    cache.set(file, { key, value });
    return value;
  } catch {
    return null;
  }
}
