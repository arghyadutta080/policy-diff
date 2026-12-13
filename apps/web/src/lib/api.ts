import { useAuth } from "@/features/auth/store";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function api<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      ...options,
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        "X-PolicyDiff-Request": "1",
        ...options.headers,
      },
    });
  } catch {
    throw new ApiError(503, "Unable to reach the server. Please try again.");
  }

  if (!response.ok) {
    if (response.status === 401) {
      useAuth.getState().setUser(null);
    }
    const body = await response.json().catch(() => null);
    throw new ApiError(
      response.status,
      body?.error?.message ?? "Service unavailable. Please try again.",
    );
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return response.json() as Promise<T>;
}
