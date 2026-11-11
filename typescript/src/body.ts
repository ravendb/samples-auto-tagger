// Reads request bodies strictly: a malformed body or one with unexpected keys is refused, so a handler only sees well-formed input.
import type { Context } from "hono";

export const invalidBody = (c: Context) => c.json({ error: "invalid request body" }, 400);

// A multipart body. Anything that is not a readable multipart body with at least one part returns null.
export async function readForm(c: Context): Promise<FormData | null> {
  if (!c.req.header("content-type")?.toLowerCase().startsWith("multipart/form-data")) return null;
  try {
    const form = await c.req.formData();
    return [...form.keys()].length ? form : null;
  } catch {
    return null;
  }
}

// Reads the body as one JSON object that holds only the given keys, whatever its content type. An empty body reads as {}, anything else returns null.
export async function readBody(c: Context, ...keys: string[]): Promise<Record<string, any> | null> {
  try {
    // ignoreBOM keeps a leading byte order mark in the text, so JSON.parse refuses it.
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await c.req.arrayBuffer());
    const body = text ? JSON.parse(text) : {};
    return body !== null && typeof body === "object" && !Array.isArray(body) && Object.keys(body).every((k) => keys.includes(k)) ? body : null;
  } catch {
    return null;
  }
}
