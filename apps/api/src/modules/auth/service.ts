import jwt from "jsonwebtoken";
import type { Env } from "../../config/env.js";
import { HttpError } from "../../lib/http-error.js";
import type { AuthRepository } from "./repository.js";
import type { GoogleIdentity } from "./google.js";

const claims = { issuer: "policydiff-api", audience: "policydiff-web" };

export function authService(
  repo: AuthRepository,
  verifyGoogle: (credential: string) => Promise<GoogleIdentity>,
  env: Env,
) {
  return {
    async login(credential: string) {
      let identity: GoogleIdentity;
      try {
        identity = await verifyGoogle(credential);
      } catch {
        throw new HttpError(
          401,
          "INVALID_CREDENTIAL",
          "Google sign-in could not be verified.",
        );
      }

      const session = await repo.login(
        identity,
        new Date(Date.now() + env.SESSION_TTL_SECONDS * 1000),
      );

      const token = jwt.sign({}, env.JWT_SECRET, {
        ...claims,
        algorithm: "HS256",
        subject: session.userId,
        jwtid: session.tokenId,
        expiresIn: env.SESSION_TTL_SECONDS,
      });

      return { token, user: session.user };
    },

    async authenticate(token?: string) {
      if (!token) {
        throw new HttpError(401, "UNAUTHENTICATED", "Please sign in.");
      }

      let decoded: jwt.JwtPayload;
      try {
        const result = jwt.verify(token, env.JWT_SECRET, {
          ...claims,
          algorithms: ["HS256"],
        });
        if (
          typeof result === "string" ||
          !result.jti ||
          !result.sub ||
          !result.exp
        ) {
          throw new Error("INVALID_TOKEN_CLAIMS");
        }
        decoded = result;
      } catch {
        throw new HttpError(401, "SESSION_EXPIRED", "Please sign in again.");
      }

      const session = await repo.session(decoded.jti!);
      if (
        !session ||
        session.userId !== decoded.sub ||
        session.revokedAt ||
        session.expiresAt.getTime() <= Date.now()
      ) {
        throw new HttpError(401, "SESSION_EXPIRED", "Please sign in again.");
      }

      return session;
    },

    repo,
  };
}

export type AuthService = ReturnType<typeof authService>;
