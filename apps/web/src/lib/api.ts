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
  const { epoch, user } = useAuth.getState();
  const headers = new Headers(options.headers);
  headers.set("Content-Type", "application/json");
  headers.set("X-PolicyDiff-Request", "1");
  const isLogin = path === "/auth/google";
  const isSessionRead = path === "/auth/me" && (!options.method || options.method === "GET");
  if (user && !isLogin && !isSessionRead) headers.set("X-PolicyDiff-Expected-User", user.id);
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      ...options,
      credentials: "same-origin",
      cache: "no-store",
      headers,
    });
  } catch {
    throw new ApiError(503, "Unable to reach the server. Please try again.");
  }

  if (!response.ok) {
    if (response.status === 401 && useAuth.getState().epoch === epoch) {
      useAuth.getState().setUser(null);
    }
    const body = await response.json().catch(() => null);
    throw new ApiError(
      response.status,
      body?.error?.message ?? "Service unavailable. Please try again.",
    );
  }

  if (!isLogin && useAuth.getState().epoch !== epoch) {
    throw new ApiError(409, "The signed-in session changed.");
  }
  if (response.status === 204) {
    return undefined as T;
  }

  return response.json() as Promise<T>;
}
