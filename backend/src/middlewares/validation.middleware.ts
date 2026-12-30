import type { RequestHandler } from "express";
import type { ZodType } from "zod";

import { AppError } from "../errors/AppError";
import type { ErrorDetail } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

type ValidationSource = "body" | "params" | "query";

export type RequestValidationSchemas = Partial<
  Record<ValidationSource, ZodType>
>;

export function validateRequest(
  schemas: RequestValidationSchemas,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const validated: Partial<Record<ValidationSource, unknown>> = {};

      const details: ErrorDetail[] = [];

      const sources: ValidationSource[] = ["body", "params", "query"];

      for (const source of sources) {
        const schema = schemas[source];

        if (!schema) {
          continue;
        }

        const result = await schema.safeParseAsync(req[source]);

        if (!result.success) {
          for (const issue of result.error.issues) {
            const path = issue.path.map(String).join(".");

            details.push({
              field: path ? `${source}.${path}` : source,
              message: "올바르지 않은 입력값입니다.",
            });
          }

          continue;
        }

        validated[source] = result.data;
      }

      if (details.length > 0) {
        throw new AppError(
          400,
          ErrorCode.VALIDATION_ERROR,
          "입력값을 확인해주세요.",
          details,
        );
      }

      res.locals.validated = validated;

      next();
    } catch (error) {
      next(error);
    }
  };
}
