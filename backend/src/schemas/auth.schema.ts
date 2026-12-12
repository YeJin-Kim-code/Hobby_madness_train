import { Buffer } from "node:buffer";
import { z } from "zod";

import {
  requiredStringSchema,
  rawStringSchema,
} from "./common/primitive.schema";

// 이메일 검증
export const emailSchema = z.string().trim().max(254).pipe(z.email());

// 회원가입 비밀번호 검증
export const signupPasswordSchema = rawStringSchema(8, 72).refine(
  (password) => Buffer.byteLength(password, "utf8") <= 72,
  {
    message: "비밀번호는 최대 72바이트까지 가능합니다.",
  },
);

// 로그인 비밀번호 검증
export const loginPasswordSchema = rawStringSchema(1, 72).refine(
  (password) => Buffer.byteLength(password, "utf8") <= 72,
  {
    message: "비밀번호는 최대 72바이트까지 가능합니다.",
  },
);

// 닉네임 검증
export const nicknameSchema = requiredStringSchema(30);

// 회원가입 요청 Body 검증
export const signupBodySchema = z.strictObject({
  email: emailSchema,
  password: signupPasswordSchema,
  nickname: nicknameSchema,
});

// 로그인 요청 Body 검증
export const loginBodySchema = z.strictObject({
  email: emailSchema,
  password: loginPasswordSchema,
});

// 검증 완료된 회원가입 데이터 타입
export type SignupBody = z.infer<typeof signupBodySchema>;

// 검증 완료된 로그인 데이터 타입
export type LoginBody = z.infer<typeof loginBodySchema>;

// Refresh and logout accept no body fields.
export const authSessionBodySchema =
  z.strictObject({}).optional();

// Refresh and logout accept no query parameters.
export const authSessionQuerySchema =
  z.strictObject({});
