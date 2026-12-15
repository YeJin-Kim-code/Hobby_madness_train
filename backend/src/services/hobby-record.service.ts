import type { EntityManager } from "typeorm";
import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

import { AppDataSource } from '../config/data-source';
import { HobbyRecord } from '../entities/hobby-record.entity';
import { User } from '../entities/user.entity';
import { Hobby } from '../entities/hobby.entity';
import { Stamp, StampType } from '../entities/stamp.entity';
import { CreateHobbyRecordDto } from '../dto/create-hobby-record.dto';
import { UpdateHobbyRecordDto } from '../dto/update-hobby-record.dto';

import { AiHobbyDataRevisionService } from "./ai-hobby-data-revision.service";

export class HobbyRecordService {
  private readonly aiRevisionService =
    new AiHobbyDataRevisionService();

  private hobbyRecordRepository = AppDataSource.getRepository(HobbyRecord);
  private userRepository = AppDataSource.getRepository(User);
  private hobbyRepository = AppDataSource.getRepository(Hobby);
  private stampRepository = AppDataSource.getRepository(Stamp);

  async createHobbyRecord(
    createHobbyRecordDto: CreateHobbyRecordDto,
    transactionManager?: EntityManager,
  ) {
    const operation = async (manager: EntityManager) => {
      const userRepository = manager.getRepository(User);
      const hobbyRepository = manager.getRepository(Hobby);
      const hobbyRecordRepository = manager.getRepository(HobbyRecord);
      const stampRepository = manager.getRepository(Stamp);

      const { userId, hobbyId, title, content, activityDate, goalAchieved } =
        createHobbyRecordDto;

      const user = await userRepository.findOne({
        where: { id: userId },
      });

      if (!user) {
        throw new AppError(404, ErrorCode.USER_NOT_FOUND, "존재하지 않는 사용자입니다.");
      }

      const hobby = await hobbyRepository.findOne({
        where: { id: hobbyId },
      });

      if (!hobby) {
        throw new AppError(404, ErrorCode.HOBBY_NOT_FOUND, "존재하지 않는 취미입니다.");
      }

      await this.aiRevisionService.increment(
        manager,
        userId,
      );

      const hobbyRecord = hobbyRecordRepository.create({
        user,
        hobby,
        title,
        content,
        activityDate,
        goalAchieved: goalAchieved ?? false,
      });

      const savedRecord = await hobbyRecordRepository.save(hobbyRecord);

      const stamp = stampRepository.create({
        user,
        hobby,
        record: savedRecord,
        stampType: savedRecord.goalAchieved
          ? StampType.GOAL_ACHIEVED
          : StampType.RECORD_CREATED,
      });

      await stampRepository.save(stamp);

      return {
        id: savedRecord.id,
        title: savedRecord.title,
        content: savedRecord.content,
        activityDate: savedRecord.activityDate,
        goalAchieved: savedRecord.goalAchieved,
        user: {
          id: user.id,
          email: user.email,
          nickname: user.nickname,
        },
        hobby: {
          id: hobby.id,
          name: hobby.name,
        },
        createdAt: savedRecord.createdAt,
        updatedAt: savedRecord.updatedAt,
      };
    };

    if (transactionManager) {
      if (!transactionManager.queryRunner?.isTransactionActive) {
        throw new Error("An active transaction is required.");
      }

      return operation(transactionManager);
    }

    return AppDataSource.transaction(operation);
  }

  async getHobbyRecords(userId: number) {
    const records = await this.hobbyRecordRepository.find({
      where: {
        user: { id: userId },
      },
      relations: {
        user: true,
        hobby: true,
      },
      order: {
        createdAt: 'DESC',
      },
    });

    return records.map((record) => ({
      id: record.id,
      title: record.title,
      content: record.content,
      activityDate: record.activityDate,
      goalAchieved: record.goalAchieved,
      hobby: {
        id: record.hobby.id,
        name: record.hobby.name,
      },
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    }));
  }

  async getHobbyRecordsByHobby(userId: number, hobbyId: number) {
    const records = await this.hobbyRecordRepository.find({
      where: {
        user: { id: userId },
        hobby: { id: hobbyId },
      },
      relations: {
        user: true,
        hobby: true,
      },
      order: {
        createdAt: 'DESC',
      },
    });

    return records.map((record) => ({
      id: record.id,
      title: record.title,
      content: record.content,
      activityDate: record.activityDate,
      goalAchieved: record.goalAchieved,
      hobby: {
        id: record.hobby.id,
        name: record.hobby.name,
      },
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    }));
  }

  async getHobbyRecordById(userId: number, recordId: number) {
    const record = await this.hobbyRecordRepository.findOne({
      where: {
        id: recordId,
        user: { id: userId },
      },
      relations: {
        user: true,
        hobby: true,
      },
    });

    if (!record) {
      throw new AppError(404, ErrorCode.HOBBY_RECORD_NOT_FOUND, "기록을 찾을 수 없습니다.");
    }

    return {
      id: record.id,
      title: record.title,
      content: record.content,
      activityDate: record.activityDate,
      goalAchieved: record.goalAchieved,
      hobby: {
        id: record.hobby.id,
        name: record.hobby.name,
      },
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  async updateHobbyRecord(
    userId: number,
    recordId: number,
    updateHobbyRecordDto: UpdateHobbyRecordDto,
    transactionManager?: EntityManager,
  ) {
    const operation = async (manager: EntityManager) => {
      await this.aiRevisionService.increment(
        manager,
        userId,
      );

      const hobbyRecordRepository =
        manager.getRepository(HobbyRecord);

      const stampRepository =
        manager.getRepository(Stamp);

      const record = await hobbyRecordRepository.findOne({
        where: {
          id: recordId,
        },
        relations: {
          user: true,
          hobby: true,
        },
        lock: {
          mode: "pessimistic_write",
        },
      });

      if (!record) {
        throw new AppError(
          404,
          ErrorCode.HOBBY_RECORD_NOT_FOUND,
          "기록을 찾을 수 없습니다."
        );
      }

      if (record.user.id !== userId) {
        throw new AppError(
          403,
          ErrorCode.FORBIDDEN,
          "수정 권한이 없습니다."
        );
      }

      const stamp = await stampRepository.findOne({
        where: {
          record: { id: record.id },
        },
        relations: {
          user: true,
          hobby: true,
        },
        lock: {
          mode: "pessimistic_write",
        },
      });

      if (
        !stamp ||
        stamp.user.id !== record.user.id ||
        String(stamp.hobby.id) !== String(record.hobby.id) ||
        stamp.stampType !== (
          record.goalAchieved
            ? StampType.GOAL_ACHIEVED
            : StampType.RECORD_CREATED
        )
      ) {
        throw new Error(
          "Record and stamp integrity violation"
        );
      }

      record.title =
        updateHobbyRecordDto.title ?? record.title;

      record.content =
        updateHobbyRecordDto.content ?? record.content;

      record.activityDate =
        updateHobbyRecordDto.activityDate ?? record.activityDate;

      record.goalAchieved =
        updateHobbyRecordDto.goalAchieved ?? record.goalAchieved;

      const expectedStampType = record.goalAchieved
        ? StampType.GOAL_ACHIEVED
        : StampType.RECORD_CREATED;

      await hobbyRecordRepository.save(record);

      if (stamp.stampType !== expectedStampType) {
        stamp.stampType = expectedStampType;
        await stampRepository.save(stamp);
      }

      return {
        id: record.id,
        title: record.title,
        content: record.content,
        activityDate: record.activityDate,
        goalAchieved: record.goalAchieved,
        hobby: {
          id: record.hobby.id,
          name: record.hobby.name,
        },
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      };
    };

    if (transactionManager) {
      if (!transactionManager.queryRunner?.isTransactionActive) {
        throw new Error("An active transaction is required.");
      }

      return operation(transactionManager);
    }

    return AppDataSource.transaction(operation);
  }

  async deleteHobbyRecord(
    userId: number,
    recordId: number,
    transactionManager?: EntityManager,
  ) {
    const operation = async (manager: EntityManager) => {
      await this.aiRevisionService.increment(
        manager,
        userId,
      );

      const hobbyRecordRepository =
        manager.getRepository(HobbyRecord);

      const record = await hobbyRecordRepository.findOne({
        where: {
          id: recordId,
        },
        relations: {
          user: true,
        },
        lock: {
          mode: "pessimistic_write",
        },
      });

      if (!record) {
        throw new AppError(
          404,
          ErrorCode.HOBBY_RECORD_NOT_FOUND,
          "기록을 찾을 수 없습니다."
        );
      }

      if (record.user.id !== userId) {
        throw new AppError(
          403,
          ErrorCode.FORBIDDEN,
          "삭제 권한이 없습니다."
        );
      }

      const deletedRecordId = record.id;

      // The record foreign key deletes its stamp
      // through ON DELETE CASCADE.
      await hobbyRecordRepository.remove(record);

      return {
        id: deletedRecordId,
      };
    };

    if (transactionManager) {
      if (!transactionManager.queryRunner?.isTransactionActive) {
        throw new Error("An active transaction is required.");
      }

      return operation(transactionManager);
    }

    return AppDataSource.transaction(operation);
  }
}
