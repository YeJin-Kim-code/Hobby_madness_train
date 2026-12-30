import { z } from "zod";

// 필수 문자열: 앞뒤 공백 제거 및 길이 검증
export const requiredStringSchema = (
  maxLength: number,
  minLength: number = 1,
) => z.string().trim().min(minLength).max(maxLength);

// 선택 문자열: 생략 가능하지만,
// 입력된 경우 필수 문자열과 동일하게 검증
export const optionalStringSchema = (
  maxLength: number,
  minLength: number = 1,
) => requiredStringSchema(maxLength, minLength).optional();

// 공백을 제거하지 않는 문자열
// 비밀번호처럼 원본 유지가 필요한 값에 사용
export const rawStringSchema = (minLength: number, maxLength: number) =>
  z.string().min(minLength).max(maxLength);

// 안전한 정수 범위 검증
export const boundedIntegerSchema = (min: number, max: number) =>
  z
    .number()
    .int()
    .min(Number.MIN_SAFE_INTEGER)
    .max(Number.MAX_SAFE_INTEGER)
    .min(min)
    .max(max);

// YYYY-MM-DD 날짜 문자열 검증
export const dateOnlySchema = z.iso.date();

// Boolean 엄격 검증
export const booleanSchema = z.boolean();
