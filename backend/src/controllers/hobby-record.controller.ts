import { AppDataSource } from "../config/data-source";
import { executeIdempotentRequest } from "../services/idempotency-executor.service";
import { IdempotencyApiScope } from "../utils/idempotency-scope";
import { readIdempotencyKey } from "../utils/idempotency-header";

import type { Response, NextFunction } from "express";

import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

import { HobbyRecordService } from "../services/hobby-record.service";

import type { AuthRequest } from "../middlewares/auth.middleware";

import type {
  CreateHobbyRecordBody,
  UpdateHobbyRecordBody,
  HobbyRecordIdParams,
  HobbyRecordHobbyIdParams,
} from "../schemas/hobby-record.schema";

import type { UpdateHobbyRecordDto } from "../dto/update-hobby-record.dto";

const hobbyRecordService = new HobbyRecordService();

// 검증된 데이터가 없는 경우 내부 오류 처리
function requireValidated<T>(value: T | undefined): T {
  if (value === undefined) {
    throw new AppError(
      500,
      ErrorCode.INTERNAL_SERVER_ERROR,
      "서버 오류가 발생했습니다.",
    );
  }

  return value;
}

// 취미 기록 생성
export const createHobbyRecord = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    if (!req.user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const body = requireValidated(
      res.locals.validated?.body as CreateHobbyRecordBody | undefined,
    );

    const result = await executeIdempotentRequest(
      AppDataSource.manager,
      {
        context: {
          userId: req.user.userId,
          apiScope: IdempotencyApiScope.HOBBY_RECORD_CREATE,
          key: readIdempotencyKey(req),
          method: req.method,
          params: {},
          query: {},
          body,
        },

        async operation(manager, context) {
          const hobbyRecord =
            await hobbyRecordService.createHobbyRecord(
              {
                ...(context.body as CreateHobbyRecordBody),
                userId: context.userId,
              },
              manager,
            );

          return {
            statusCode: 201,
            body: {
              message: "기록 작성 성공",
              data: hobbyRecord,
            },
          };
        },
      },
    );

    return res.status(result.statusCode).json(result.body);
  } catch (error) {
    next(error);
  }
};

// 전체 취미 기록 조회
export const getHobbyRecords = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    if (!req.user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const records = await hobbyRecordService.getHobbyRecords(req.user.userId);

    return res.status(200).json({
      message: "기록 목록 조회 성공",
      data: records,
    });
  } catch (error) {
    next(error);
  }
};

// 취미별 기록 조회
export const getHobbyRecordsByHobby = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    if (!req.user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const params = requireValidated(
      res.locals.validated?.params as HobbyRecordHobbyIdParams | undefined,
    );

    const records = await hobbyRecordService.getHobbyRecordsByHobby(
      req.user.userId,
      params.hobbyId,
    );

    return res.status(200).json({
      message: "취미별 기록 조회 성공",
      data: records,
    });
  } catch (error) {
    next(error);
  }
};

// 취미 기록 상세 조회
export const getHobbyRecordById = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    if (!req.user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const params = requireValidated(
      res.locals.validated?.params as HobbyRecordIdParams | undefined,
    );

    const record = await hobbyRecordService.getHobbyRecordById(
      req.user.userId,
      params.id,
    );

    return res.status(200).json({
      message: "기록 상세 조회 성공",
      data: record,
    });
  } catch (error) {
    next(error);
  }
};

// 취미 기록 수정
export const updateHobbyRecord = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    if (!req.user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const params = requireValidated(
      res.locals.validated?.params as HobbyRecordIdParams | undefined,
    );

    const body = requireValidated(
      res.locals.validated?.body as UpdateHobbyRecordBody | undefined,
    );

    const updateDto: UpdateHobbyRecordDto = {};

    if (body.title !== undefined) {
      updateDto.title = body.title;
    }

    if (body.content !== undefined) {
      updateDto.content = body.content;
    }

    if (body.activityDate !== undefined) {
      updateDto.activityDate = body.activityDate;
    }

    if (body.goalAchieved !== undefined) {
      updateDto.goalAchieved = body.goalAchieved;
    }

    const result = await executeIdempotentRequest(
      AppDataSource.manager,
      {
        context: {
          userId: req.user.userId,
          apiScope: IdempotencyApiScope.HOBBY_RECORD_UPDATE,
          key: readIdempotencyKey(req),
          method: req.method,
          params,
          query: {},
          body: updateDto,
        },

        async operation(manager, context) {
          const hobbyRecord =
            await hobbyRecordService.updateHobbyRecord(
              context.userId,
              (context.params as HobbyRecordIdParams).id,
              context.body as UpdateHobbyRecordDto,
              manager,
            );

          return {
            statusCode: 200,
            body: {
              message: "기록 수정 성공",
              data: hobbyRecord,
            },
          };
        },
      },
    );

    return res.status(result.statusCode).json(result.body);
  } catch (error) {
    next(error);
  }
};

// 취미 기록 삭제
export const deleteHobbyRecord = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    if (!req.user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const params = requireValidated(
      res.locals.validated?.params as HobbyRecordIdParams | undefined,
    );

    const result = await executeIdempotentRequest(
      AppDataSource.manager,
      {
        context: {
          userId: req.user.userId,
          apiScope: IdempotencyApiScope.HOBBY_RECORD_DELETE,
          key: readIdempotencyKey(req),
          method: req.method,
          params,
          query: {},
          body: {},
        },

        async operation(manager, context) {
          const deletedRecord =
            await hobbyRecordService.deleteHobbyRecord(
              context.userId,
              (context.params as HobbyRecordIdParams).id,
              manager,
            );

          return {
            statusCode: 200,
            body: {
              message: "기록 삭제 성공",
              data: deletedRecord,
            },
          };
        },
      },
    );

    return res.status(result.statusCode).json(result.body);
  } catch (error) {
    next(error);
  }
};
