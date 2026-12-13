import { randomUUID } from "node:crypto";
import type { UserProfile, Workspace } from "@policydiff/contracts";
import { Prisma, type Database } from "@policydiff/database";
import type { GoogleIdentity } from "./google.js";

export interface Session {
  tokenId: string;
  userId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  user: UserProfile;
}

export interface AuthRepository {
  login(identity: GoogleIdentity, expiresAt: Date): Promise<Session>;
  session(tokenId: string): Promise<Session | null>;
  revoke(tokenId: string): Promise<void>;
  update(userId: string, name: string): Promise<UserProfile>;
  workspace(userId: string): Promise<Workspace | null>;
}

const profileSelect = {
  id: true,
  email: true,
  name: true,
  avatarUrl: true,
} as const;

export function authRepository(db: Database): AuthRepository {
  return {
    async login(identity, expiresAt) {
      for (let attempt = 0; ; attempt++) {
        try {
          return await db.$transaction(
            async (tx) => {
              const user = await tx.user.upsert({
                where: { googleSubject: identity.subject },
                // Refresh Google-owned profile attributes without overwriting user-edited display name.
                update: {
                  email: identity.email,
                  avatarUrl: identity.avatarUrl,
                },
                create: {
                  googleSubject: identity.subject,
                  email: identity.email,
                  name: identity.name,
                  avatarUrl: identity.avatarUrl,
                },
                select: profileSelect,
              });

              await tx.workspace.upsert({
                where: { ownerUserId: user.id },
                update: {},
                create: { ownerUserId: user.id, name: "My policy vault" },
              });

              return tx.authSession.create({
                data: { userId: user.id, tokenId: randomUUID(), expiresAt },
                include: { user: { select: profileSelect } },
              });
            },
            { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
          );
        } catch (error) {
          if (
            attempt >= 3 ||
            !(error instanceof Prisma.PrismaClientKnownRequestError) ||
            !["P2002", "P2034"].includes(error.code)
          ) {
            throw error;
          }
        }
      }
    },

    session: (tokenId) =>
      db.authSession.findUnique({
        where: { tokenId },
        include: { user: { select: profileSelect } },
      }),

    async revoke(tokenId) {
      await db.authSession.updateMany({
        where: { tokenId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    },

    update: (id, name) =>
      db.user.update({
        where: { id },
        data: { name },
        select: profileSelect,
      }),

    workspace: (ownerUserId) =>
      db.workspace.findUnique({
        where: { ownerUserId },
        select: { id: true, name: true, ownerUserId: true },
      }),
  };
}
