import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

import { AppDataSource } from "../config/data-source";

import { Hobby } from "../entities/hobby.entity";
import { User } from "../entities/user.entity";
import { UserHobby } from "../entities/user-hobby.entity";

export class HobbyService {
  private hobbyRepository = AppDataSource.getRepository(Hobby);

  private userRepository = AppDataSource.getRepository(User);

  private userHobbyRepository = AppDataSource.getRepository(UserHobby);

  /*
   * 관심 취미 API 응답 데이터 변환
   *
   * Entity 전체를 반환하지 않고
   * 클라이언트에 필요한 필드만 반환한다.
   *
   * User 객체 및 비밀번호 해시 노출 방지
   */
  private toUserHobbyResponse(userHobby: UserHobby) {
    return {
      id: userHobby.id,

      hobby: {
        id: userHobby.hobby.id,
        name: userHobby.hobby.name,
        description: userHobby.hobby.description,
      },

      isPinned: userHobby.isPinned,
      createdAt: userHobby.createdAt,
    };
  }

  /*
   * 전체 취미 목록 + 현재 사용자의 선택 여부 조회
   */
  async getHobbies(userId: number) {
    /*
     * 전체 취미와 사용자 취미를 동시에 조회한다.
     */
    const [hobbies, userHobbies] = await Promise.all([
      this.hobbyRepository.find({
        order: {
          id: "ASC",
        },
      }),

      this.userHobbyRepository.find({
        where: {
          user: {
            id: userId,
          },
          isPinned: true,
        },

        relations: {
          hobby: true,
        },
      }),
    ]);

    /*
     * 사용자가 선택한 hobby ID를 Set으로 만든다.
     *
     * Set을 사용하면 특정 ID가 존재하는지 빠르게 확인할 수 있다.
     */
    const pinnedHobbyIds = new Set(
      userHobbies.map((userHobby) => Number(userHobby.hobby.id)),
    );

    /*
     * 전체 Hobby 데이터에 isPinned 값을 추가해서
     * 프론트로 반환한다.
     */
    return hobbies.map((hobby) => ({
      id: hobby.id,
      name: hobby.name,
      description: hobby.description,

      isPinned: pinnedHobbyIds.has(Number(hobby.id)),
    }));
  }

  /*
   * 취미 선택
   */
  async pinHobby(userId: number, hobbyId: number) {
    return AppDataSource.transaction("READ COMMITTED", async (manager) => {
      const userRepository =
        manager.getRepository(User);

      const hobbyRepository =
        manager.getRepository(Hobby);

      const userHobbyRepository =
        manager.getRepository(UserHobby);

      const user = await userRepository.findOne({
        where: {
          id: userId,
        },
      });

      if (!user) {
        throw new AppError(
          404,
          ErrorCode.USER_NOT_FOUND,
          "사용자를 찾을 수 없습니다.",
        );
      }

      const hobby = await hobbyRepository.findOne({
        where: {
          id: hobbyId,
        },
      });

      if (!hobby) {
        throw new AppError(
          404,
          ErrorCode.HOBBY_NOT_FOUND,
          "취미를 찾을 수 없습니다.",
        );
      }

      // Atomic insert or reactivation using the composite
      // UNIQUE constraint on (user_id, hobby_id).
      await manager.query(
        "INSERT INTO user_hobbies " +
          "(user_id, hobby_id, is_pinned) " +
          "VALUES (?, ?, 1) " +
          "ON DUPLICATE KEY UPDATE is_pinned = 1",
        [userId, hobbyId],
      );

      const savedUserHobby =
        await userHobbyRepository.findOne({
          where: {
            user: {
              id: userId,
            },
            hobby: {
              id: hobbyId,
            },
          },
          relations: {
            user: true,
            hobby: true,
          },
        });

      if (!savedUserHobby || !savedUserHobby.isPinned) {
        throw new Error(
          "User hobby upsert integrity violation"
        );
      }

      return this.toUserHobbyResponse(savedUserHobby);
    });
  }

  /*
   * 취미 선택 해제
   */
  async unpinHobby(userId: number, hobbyId: number) {
    const userHobby = await this.userHobbyRepository.findOne({
      where: {
        user: {
          id: userId,
        },

        hobby: {
          id: hobbyId,
        },
      },

      relations: {
        user: true,
        hobby: true,
      },
    });

    if (!userHobby) {
      throw new AppError(
        404,
        ErrorCode.HOBBY_NOT_PINNED,
        "관심 취미로 등록되어 있지 않습니다.",
      );
    }

    /*
     * DB row 자체를 삭제하지 않고 상태만 false로 변경한다.
     */
    userHobby.isPinned = false;

    const savedUserHobby = await this.userHobbyRepository.save(userHobby);

    // 민감정보가 제외된 응답 객체 반환
    return this.toUserHobbyResponse(savedUserHobby);
  }
}
