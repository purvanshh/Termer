// The one place the frontend talks to a backend.
//
// With NEXT_PUBLIC_API_BASE unset (the default), every request is answered by the in-memory mocks in
// lib/api/mocks. Set it (e.g. NEXT_PUBLIC_API_BASE=https://termer.example.com/api/v1) and the same
// calls go over HTTP instead; nothing else changes. Every response is parsed with its Zod schema
// either way, so the mocks are held to the same contract as the real backend.
import type { z } from "zod";
import { mockRequest, MockError } from "@/lib/api/mocks";

export const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "";
export const usingMocks = !API_BASE;

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

type Init = { method?: "GET" | "POST" | "PUT"; body?: unknown };

export async function fetcher<S extends z.ZodType>(path: string, schema: S, init: Init = {}): Promise<z.infer<S>> {
  let raw: unknown;
  if (usingMocks) {
    try {
      raw = await mockRequest(path, init);
    } catch (e) {
      if (e instanceof MockError) throw new ApiError(e.status, e.message);
      throw e;
    }
  } else {
    // TODO(auth): send the session's token once auth lands (see lib/user.ts).
    const res = await fetch(`${API_BASE}${path}`, {
      method: init.method ?? "GET",
      headers: init.body ? { "content-type": "application/json" } : undefined,
      body: init.body ? JSON.stringify(init.body) : undefined,
      credentials: "include",
    });
    if (!res.ok) throw new ApiError(res.status, (await res.text().catch(() => "")) || res.statusText);
    raw = await res.json();
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    console.error(`API contract violation on ${path}`, parsed.error.issues);
    throw new ApiError(502, `The response for ${path} didn't match the API contract.`);
  }
  return parsed.data;
}
