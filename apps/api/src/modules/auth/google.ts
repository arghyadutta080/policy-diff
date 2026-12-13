import { OAuth2Client, type TokenPayload } from "google-auth-library";
export interface GoogleIdentity {
  subject: string;
  email: string;
  name: string;
  avatarUrl: string | null;
}
export function validateGooglePayload(
  payload: TokenPayload | undefined,
  audience: string,
): GoogleIdentity {
  if (
    !payload ||
    payload.aud !== audience ||
    !["accounts.google.com", "https://accounts.google.com"].includes(
      payload.iss,
    ) ||
    !payload.exp ||
    payload.exp <= Date.now() / 1000 ||
    !payload.sub ||
    !payload.email_verified ||
    !payload.email
  )
    throw new Error("INVALID_GOOGLE_IDENTITY");
  return {
    subject: payload.sub,
    email: payload.email,
    name: payload.name || "PolicyDiff member",
    avatarUrl: payload.picture ?? null,
  };
}
export function googleVerifier(audience: string) {
  const client = new OAuth2Client(audience);
  return async (credential: string) => {
    const ticket = await client.verifyIdToken({
      idToken: credential,
      audience,
    });
    return validateGooglePayload(ticket.getPayload(), audience);
  };
}
