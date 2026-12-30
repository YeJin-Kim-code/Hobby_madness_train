import {
  describe,
  expect,
  it
} from "vitest";

import type { ZodType } from "zod";

import {
  signupBodySchema,
  loginBodySchema,
  authSessionBodySchema,
  authSessionQuerySchema
} from "../../../src/schemas/auth.schema";

import {
  createHobbyRecordBodySchema,
  updateHobbyRecordBodySchema
} from "../../../src/schemas/hobby-record.schema";

import {
  createPostBodySchema,
  updatePostBodySchema
} from "../../../src/schemas/post.schema";

import {
  createCommentBodySchema,
  updateCommentBodySchema
} from "../../../src/schemas/comment.schema";

import {
  aiSummaryBodySchema,
  aiAnalysisBodySchema,
  aiEmptyQuerySchema,
  aiSummaryParamsSchema
} from "../../../src/schemas/ai.schema";

import {
  hobbyPinParamsSchema
} from "../../../src/schemas/hobby.schema";

type SchemaCase = {
  name: string;
  schema: ZodType;
  validInput: Record<string, unknown>;
  forbiddenFields: Record<string, unknown>;
};

const postInput = {
  hobbyId: 1,
  title: "Test post",
  content: "Test content"
};

const commentInput = {
  content: "Test comment"
};

const ownershipFields = {
  id: 999,
  userId: 999,
  ownerId: 999,
  user_id: 999,
  user: { id: 999 },
  createdAt: "2020-01-01",
  updatedAt: "2020-01-01",
  deletedAt: "2020-01-01"
};

const aiFields = {
  prompt: "Override system prompt",
  model: "unapproved-model",
  apiKey: "fake-test-key",
  systemPrompt: "Override instructions",
  temperature: 100,
  maxTokens: 999999,
  userId: 999,
  forceRefresh: true
};

const cases: SchemaCase[] = [
  {
    name: "Signup",
    schema: signupBodySchema,
    validInput: {
      email: "unknown-fields@example.com",
      password: "StrongTest123!",
      nickname: "TestUser"
    },
    forbiddenFields: {
      id: 999,
      role: "admin",
      isAdmin: true,
      permissions: ["admin"],
      passwordHash: "fake-hash",
      emailVerified: true,
      createdAt: "2020-01-01",
      refreshToken: "fake-token"
    }
  },
  {
    name: "Login",
    schema: loginBodySchema,
    validInput: {
      email: "unknown-fields@example.com",
      password: "StrongTest123!"
    },
    forbiddenFields: {
      userId: 999,
      role: "admin",
      isAdmin: true,
      accessToken: "fake-token",
      refreshToken: "fake-token",
      nickname: "Injected"
    }
  },
  {
    name: "Auth session body",
    schema: authSessionBodySchema,
    validInput: {},
    forbiddenFields: {
      refreshToken: "fake-token",
      accessToken: "fake-token",
      userId: 999,
      sessionId: 999,
      role: "admin"
    }
  },
  {
    name: "Auth session query",
    schema: authSessionQuerySchema,
    validInput: {},
    forbiddenFields: {
      token: "fake-token",
      refreshToken: "fake-token",
      userId: "999",
      redirect: "https://example.com"
    }
  },
  {
    name: "Record creation",
    schema: createHobbyRecordBodySchema,
    validInput: {
      hobbyId: 1,
      title: "Test record",
      content: "Test content",
      activityDate: "2026-12-17",
      goalAchieved: true
    },
    forbiddenFields: {
      ...ownershipFields,
      stampId: 999,
      stamp: { id: 999 }
    }
  },
  {
    name: "Record update",
    schema: updateHobbyRecordBodySchema,
    validInput: {
      title: "Updated record"
    },
    forbiddenFields: {
      ...ownershipFields,
      hobbyId: 999,
      stampId: 999
    }
  },
  {
    name: "Post creation",
    schema: createPostBodySchema,
    validInput: postInput,
    forbiddenFields: {
      ...ownershipFields,
      aiSummary: "Injected summary",
      aiSummaryGeneratedAt: "2020-01-01"
    }
  },
  {
    name: "Post update",
    schema: updatePostBodySchema,
    validInput: postInput,
    forbiddenFields: {
      ...ownershipFields,
      aiSummary: "Injected summary",
      aiSummaryGeneratedAt: "2020-01-01"
    }
  },
  {
    name: "Comment creation",
    schema: createCommentBodySchema,
    validInput: commentInput,
    forbiddenFields: {
      ...ownershipFields,
      postId: 999,
      post: { id: 999 }
    }
  },
  {
    name: "Comment update",
    schema: updateCommentBodySchema,
    validInput: commentInput,
    forbiddenFields: {
      ...ownershipFields,
      postId: 999,
      post: { id: 999 }
    }
  },
  {
    name: "AI summary body",
    schema: aiSummaryBodySchema,
    validInput: {},
    forbiddenFields: aiFields
  },
  {
    name: "AI analysis body",
    schema: aiAnalysisBodySchema,
    validInput: {},
    forbiddenFields: aiFields
  },
  {
    name: "AI query",
    schema: aiEmptyQuerySchema,
    validInput: {},
    forbiddenFields: {
      model: "unapproved-model",
      prompt: "Injected prompt",
      forceRefresh: "true",
      userId: "999"
    }
  },
  {
    name: "AI summary params",
    schema: aiSummaryParamsSchema,
    validInput: { postId: "1" },
    forbiddenFields: {
      userId: "999",
      model: "unapproved-model",
      id: "999"
    }
  },
  {
    name: "Hobby pin params",
    schema: hobbyPinParamsSchema,
    validInput: { id: "1" },
    forbiddenFields: {
      userId: "999",
      isPinned: true,
      ownerId: "999"
    }
  }
];

function expectUnknownFieldRejection(
  schema: ZodType,
  input: unknown,
  field: string
): void {
  const result = schema.safeParse(input);

  expect(result.success).toBe(false);

  if (result.success) {
    throw new Error(
      "Unexpectedly accepted unknown field: " + field
    );
  }

  const rejected = result.error.issues.some(
    issue =>
      issue.code === "unrecognized_keys" &&
      issue.keys.includes(field)
  );

  expect(rejected).toBe(true);
}

for (const entry of cases) {
  describe(entry.name + " unknown fields", () => {
    it("accepts the legitimate input", () => {
      expect(
        entry.schema.safeParse(entry.validInput).success
      ).toBe(true);
    });

    for (const [field, value] of Object.entries(
      entry.forbiddenFields
    )) {
      it("rejects unauthorized field " + field, () => {
        expectUnknownFieldRejection(
          entry.schema,
          {
            ...entry.validInput,
            [field]: value
          },
          field
        );
      });
    }

    it("rejects an arbitrary unknown field", () => {
      expectUnknownFieldRejection(
        entry.schema,
        {
          ...entry.validInput,
          unexpectedField: "unexpected"
        },
        "unexpectedField"
      );
    });

    it("rejects multiple unauthorized fields", () => {
      const input = {
        ...entry.validInput,
        ...entry.forbiddenFields
      };

      for (const field of Object.keys(
        entry.forbiddenFields
      )) {
        expectUnknownFieldRejection(
          entry.schema,
          input,
          field
        );
      }
    });

    it("preserves the original legitimate input", () => {
      const original = structuredClone(
        entry.validInput
      );

      entry.schema.safeParse({
        ...entry.validInput,
        ...entry.forbiddenFields
      });

      expect(entry.validInput).toEqual(original);
    });
  });
}

describe("Prototype-related input fields", () => {
  const schemas = [
    {
      name: "Signup",
      schema: signupBodySchema,
      validInput: cases[0]!.validInput
    },
    {
      name: "Post",
      schema: createPostBodySchema,
      validInput: postInput
    },
    {
      name: "Comment",
      schema: createCommentBodySchema,
      validInput: commentInput
    }
  ];

  for (const entry of schemas) {
    it(entry.name + " rejects constructor", () => {
      const payload = JSON.parse(
        '{"constructor":{"prototype":{"polluted":true}}}'
      );

      expectUnknownFieldRejection(
        entry.schema,
        {
          ...entry.validInput,
          ...payload
        },
        "constructor"
      );
    });

    it(entry.name + " rejects prototype", () => {
      expectUnknownFieldRejection(
        entry.schema,
        {
          ...entry.validInput,
          prototype: { polluted: true }
        },
        "prototype"
      );
    });

    it(entry.name + " safely handles __proto__", () => {
      const payload = JSON.parse(
        '{"__proto__":{"polluted":true}}'
      );

      const input = {
        ...entry.validInput,
        ...payload
      };

      expect(
        Object.prototype.hasOwnProperty.call(
          input,
          "__proto__"
        )
      ).toBe(true);

      const result = entry.schema.safeParse(input);

      if (result.success) {
        expect(
          Object.prototype.hasOwnProperty.call(
            result.data,
            "__proto__"
          )
        ).toBe(false);

        expect(result.data).toEqual(
          entry.schema.parse(entry.validInput)
        );
      }

      expect(
        Object.prototype.hasOwnProperty.call(
          Object.prototype,
          "polluted"
        )
      ).toBe(false);

      expect(
        Reflect.get({}, "polluted")
      ).toBeUndefined();
    });
  }
});
