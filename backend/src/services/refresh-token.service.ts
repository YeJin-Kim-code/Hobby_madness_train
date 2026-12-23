import { getRequestLogger } from "../utils/request-context";
import type {
  DataSource,
  EntityManager,
} from "typeorm";

import { User } from "../entities/user.entity";
import { RefreshToken } from "../entities/refresh-token.entity";

import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

import {
  generateRefreshToken,
  generateRefreshSessionId,
  hashRefreshToken,
  calculateRefreshTokenExpiry,
  isValidRefreshToken,
  isRefreshTokenExpired,
} from "../utils/refresh-token.util";

import {
  issueAccessToken,
} from "../utils/access-token.util";

export interface CreatedRefreshSession {
  sessionId: string;
  refreshToken: string;
  expiresAt: Date;
}

export interface RotatedRefreshSession
  extends CreatedRefreshSession {
  accessToken: string;
}

type RotationOutcome =
  | {
      kind: "rotated";
      session: RotatedRefreshSession;
    }
  | {
      kind: "reuse-detected";
    };

export class RefreshTokenService {
  constructor(
    private readonly dataSource: DataSource
  ) {}

  private async lockUser(
    manager: EntityManager,
    userId: number
  ): Promise<User> {
    const user = await manager
      .getRepository(User)
      .findOne({
        where: {
          id: userId,
        },
        select: {
          id: true,
        },
        lock: {
          mode: "pessimistic_write",
        },
      });

    if (!user) {
      throw new AppError(
        401,
        ErrorCode.INVALID_CREDENTIALS,
        "유효하지 않은 사용자 인증 정보입니다."
      );
    }

    return user;
  }

  private invalidToken(): AppError {
    return new AppError(
      401,
      ErrorCode.INVALID_TOKEN,
      "유효하지 않은 인증 토큰입니다."
    );
  }

  private async revokeSessionTokens(
    manager: EntityManager,
    userId: number,
    sessionId: string,
    revokedAt: Date
  ): Promise<number> {
    const result = await manager
      .getRepository(RefreshToken)
      .createQueryBuilder()
      .update(RefreshToken)
      .set({
        revokedAt,
      })
      .where("user_id = :userId", {
        userId,
      })
      .andWhere("session_id = :sessionId", {
        sessionId,
      })
      .andWhere("revoked_at IS NULL")
      .execute();

    if (
      typeof result.affected !== "number" ||
      !Number.isSafeInteger(result.affected) ||
      result.affected < 0
    ) {
      throw new AppError(
        500,
        ErrorCode.INTERNAL_SERVER_ERROR,
        "인증 세션 폐기에 실패했습니다."
      );
    }

    return result.affected;
  }

  async createSession(
    userId: number
  ): Promise<CreatedRefreshSession> {
    if (
      !Number.isSafeInteger(userId) ||
      userId <= 0 ||
      userId > 2147483647
    ) {
      throw new AppError(
        400,
        ErrorCode.INVALID_ID,
        "유효하지 않은 사용자 ID입니다."
      );
    }

    return this.dataSource.transaction(
      "READ COMMITTED",
      async (manager) => {
        const user = await this.lockUser(
          manager,
          userId
        );

        const issuedAt = new Date();

        const expiresAt =
          calculateRefreshTokenExpiry(issuedAt);

        const sessionId =
          generateRefreshSessionId();

        const refreshToken =
          generateRefreshToken();

        const tokenHash =
          hashRefreshToken(refreshToken);

        const repository =
          manager.getRepository(RefreshToken);

        const entity = repository.create({
          user,
          sessionId,
          tokenHash,
          expiresAt,
          createdAt: issuedAt,
          usedAt: null,
          revokedAt: null,
        });

        await repository.save(entity);

        return {
          sessionId,
          refreshToken,
          expiresAt,
        };
      }
    );
  }

  async cleanupExpiredTokens(
    batchSize: number = 100
  ): Promise<number> {
    if (
      !Number.isSafeInteger(batchSize) ||
      batchSize < 1 ||
      batchSize > 500
    ) {
      throw new RangeError(
        "Cleanup batch size must be between 1 and 500."
      );
    }

    const cutoff = new Date();

    const candidates = await this.dataSource
      .getRepository(RefreshToken)
      .createQueryBuilder("token")
      .select("CAST(token.id AS CHAR)", "id")
      .addSelect("token.user_id", "userId")
      .where("token.expires_at <= :cutoff", {
        cutoff,
      })
      .orderBy("token.expires_at", "ASC")
      .addOrderBy("token.id", "ASC")
      .limit(batchSize)
      .getRawMany<{
        id: string;
        userId: number | string;
      }>();

    if (candidates.length > batchSize) {
      throw new AppError(
        500,
        ErrorCode.INTERNAL_SERVER_ERROR,
        "토큰 정리 대상 범위가 올바르지 않습니다."
      );
    }

    if (candidates.length === 0) {
      return 0;
    }

    const grouped = new Map<number, string[]>();
    const seenIds = new Set<string>();

    for (const candidate of candidates) {
      const userId = Number(candidate.userId);
      const id = candidate.id;

      if (
        !Number.isSafeInteger(userId) ||
        userId <= 0 ||
        userId > 2147483647 ||
        typeof id !== "string" ||
        !/^[1-9]\d{0,18}$/.test(id) ||
        BigInt(id) > 9223372036854775807n ||
        seenIds.has(id)
      ) {
        throw new AppError(
          500,
          ErrorCode.INTERNAL_SERVER_ERROR,
          "토큰 정리 대상 정보가 올바르지 않습니다."
        );
      }

      seenIds.add(id);

      const ids = grouped.get(userId);

      if (ids) {
        ids.push(id);
      } else {
        grouped.set(userId, [id]);
      }
    }

    let deleted = 0;

    const userIds = [...grouped.keys()]
      .sort((a, b) => a - b);

    for (const userId of userIds) {
      const ids = grouped.get(userId);

      if (!ids || ids.length === 0) {
        continue;
      }

      const count = await this.dataSource.transaction(
        "READ COMMITTED",
        async (manager) => {
          const user = await manager
            .getRepository(User)
            .findOne({
              where: {
                id: userId,
              },
              select: {
                id: true,
              },
              lock: {
                mode: "pessimistic_write",
              },
            });

          if (!user) {
            return 0;
          }

          const repository =
            manager.getRepository(RefreshToken);

          const expired = await repository
            .createQueryBuilder("token")
            .select([
              "token.id",
              "token.expiresAt",
            ])
            .where("token.user_id = :userId", {
              userId,
            })
            .andWhere("token.id IN (:...ids)", {
              ids,
            })
            .andWhere(
              "token.expires_at <= :cutoff",
              { cutoff }
            )
            .orderBy("token.id", "ASC")
            .setLock("pessimistic_write")
            .getMany();

          if (expired.length === 0) {
            return 0;
          }

          const lockedIds = new Set<string>();

          for (const token of expired) {
            if (
              typeof token.id !== "string" ||
              !ids.includes(token.id) ||
              lockedIds.has(token.id) ||
              !isRefreshTokenExpired(
                token.expiresAt,
                cutoff
              )
            ) {
              throw new AppError(
                500,
                ErrorCode.INTERNAL_SERVER_ERROR,
                "토큰 정리 대상 재검증에 실패했습니다."
              );
            }

            lockedIds.add(token.id);
          }

          const result = await repository
            .createQueryBuilder()
            .delete()
            .from(RefreshToken)
            .where("user_id = :userId", {
              userId,
            })
            .andWhere("id IN (:...ids)", {
              ids: [...lockedIds],
            })
            .andWhere(
              "expires_at <= :cutoff",
              { cutoff }
            )
            .execute();

          if (result.affected !== lockedIds.size) {
            throw new AppError(
              500,
              ErrorCode.INTERNAL_SERVER_ERROR,
              "만료된 토큰 정리에 실패했습니다."
            );
          }

          return result.affected;
        }
      );

      deleted += count;
    }

    return deleted;
  }


  async logoutSession(
    presentedToken: unknown
  ): Promise<void> {
    if (!isValidRefreshToken(presentedToken)) {
      return;
    }

    const tokenHash =
      hashRefreshToken(presentedToken);

    const owner = await this.dataSource
      .getRepository(RefreshToken)
      .createQueryBuilder("token")
      .select("token.user_id", "userId")
      .where("token.token_hash = :tokenHash", {
        tokenHash,
      })
      .getRawOne<{ userId: number | string }>();

    if (!owner) {
      return;
    }

    const userId = Number(owner.userId);

    if (
      !Number.isSafeInteger(userId) ||
      userId <= 0 ||
      userId > 2147483647
    ) {
      throw new AppError(
        500,
        ErrorCode.INTERNAL_SERVER_ERROR,
        "인증 세션 정보가 올바르지 않습니다."
      );
    }

    const revokedCount = await this.dataSource.transaction(
      "READ COMMITTED",
      async (manager) => {
        const user = await manager
          .getRepository(User)
          .findOne({
            where: {
              id: userId,
            },
            select: {
              id: true,
            },
            lock: {
              mode: "pessimistic_write",
            },
          });

        if (!user) {
          return;
        }

        const repository =
          manager.getRepository(RefreshToken);

        const current = await repository
          .createQueryBuilder("token")
          .where("token.token_hash = :tokenHash", {
            tokenHash,
          })
          .andWhere("token.user_id = :userId", {
            userId,
          })
          .setLock("pessimistic_write")
          .getOne();

        if (!current) {
          return;
        }

        const now = new Date();

        if (
          current.revokedAt !== null ||
          isRefreshTokenExpired(
            current.expiresAt,
            now
          )
        ) {
          return;
        }

        const affected =
          await this.revokeSessionTokens(
            manager,
            userId,
            current.sessionId,
            now
          );

        if (affected < 1) {
          throw new AppError(
            500,
            ErrorCode.INTERNAL_SERVER_ERROR,
            "로그아웃 처리에 실패했습니다."
          );
        }
        return affected;
      }
    );

    if (typeof revokedCount === "number" && revokedCount > 0) {
      getRequestLogger().info(
        {
          event: "auth.session.revoked",
          userId,
          revokedTokenCount: revokedCount,
          reason: "logout",
        },
        "Authentication session revoked",
      );
    }
  }


  async rotateSession(
    presentedToken: string
  ): Promise<RotatedRefreshSession> {
    if (!isValidRefreshToken(presentedToken)) {
      throw this.invalidToken();
    }

    const tokenHash =
      hashRefreshToken(presentedToken);

    const owner = await this.dataSource
      .getRepository(RefreshToken)
      .createQueryBuilder("token")
      .select("token.user_id", "userId")
      .where("token.token_hash = :tokenHash", {
        tokenHash,
      })
      .getRawOne<{ userId: number | string }>();

    if (!owner) {
      throw this.invalidToken();
    }

    const userId = Number(owner.userId);

    if (
      !Number.isSafeInteger(userId) ||
      userId <= 0 ||
      userId > 2147483647
    ) {
      throw this.invalidToken();
    }

    const outcome =
      await this.dataSource.transaction<RotationOutcome>(
        "READ COMMITTED",
        async (manager) => {
          const user = await this.lockUser(
            manager,
            userId
          );

          const repository =
            manager.getRepository(RefreshToken);

          const current = await repository
            .createQueryBuilder("token")
            .where("token.token_hash = :tokenHash", {
              tokenHash,
            })
            .andWhere("token.user_id = :userId", {
              userId,
            })
            .setLock("pessimistic_write")
            .getOne();

          if (!current) {
            throw this.invalidToken();
          }

          const now = new Date();

          if (
            current.revokedAt !== null ||
            isRefreshTokenExpired(
              current.expiresAt,
              now
            )
          ) {
            throw this.invalidToken();
          }

          if (current.usedAt !== null) {
            const affected =
              await this.revokeSessionTokens(
                manager,
                userId,
                current.sessionId,
                now
              );

            if (affected < 1) {
              throw new AppError(
                500,
                ErrorCode.INTERNAL_SERVER_ERROR,
                "인증 세션 폐기에 실패했습니다."
              );
            }

            return {
              kind: "reuse-detected",
            };
          }

          const identity = await manager
            .getRepository(User)
            .findOne({
              where: {
                id: userId,
              },
              select: {
                id: true,
                email: true,
              },
            });

          if (!identity) {
            throw this.invalidToken();
          }

          const accessToken = issueAccessToken({
            userId: identity.id,
            email: identity.email,
          });

          const refreshToken =
            generateRefreshToken();

          const nextHash =
            hashRefreshToken(refreshToken);

          const updated = await repository.update(
            { id: current.id },
            { usedAt: now }
          );

          if (updated.affected !== 1) {
            throw new AppError(
              500,
              ErrorCode.INTERNAL_SERVER_ERROR,
              "인증 세션 갱신에 실패했습니다."
            );
          }

          const next = repository.create({
            user,
            sessionId: current.sessionId,
            tokenHash: nextHash,
            expiresAt: current.expiresAt,
            createdAt: now,
            usedAt: null,
            revokedAt: null,
          });

          await repository.save(next);

          return {
            kind: "rotated",
            session: {
              sessionId: current.sessionId,
              refreshToken,
              expiresAt: current.expiresAt,
              accessToken,
            },
          };
        }
      );

    // Reject only after the revocation transaction commits.
    if (outcome.kind === "reuse-detected") {
      getRequestLogger().warn(
        {
          event: "auth.refresh.reuse_detected",
          userId,
          sessionRevoked: true,
        },
        "Refresh token reuse detected; session revoked",
      );

      throw this.invalidToken();
    }

    return outcome.session;
  }
}
