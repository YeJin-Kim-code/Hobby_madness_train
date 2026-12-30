import {
  describe,
  expect,
  it
} from "vitest";

import type { ZodType } from "zod";

import {
  requiredStringSchema,
  optionalStringSchema,
  rawStringSchema,
  boundedIntegerSchema,
  booleanSchema,
  dateOnlySchema
} from "../../../src/schemas/common/primitive.schema";

import {
  positiveIdSchema
} from "../../../src/schemas/common/id.schema";

import {
  emailSchema,
  nicknameSchema,
  signupPasswordSchema,
  loginPasswordSchema,
  signupBodySchema,
  loginBodySchema
} from "../../../src/schemas/auth.schema";

import {
  recordTitleSchema,
  recordContentSchema,
  recordActivityDateSchema,
  createHobbyRecordBodySchema,
  updateHobbyRecordBodySchema
} from "../../../src/schemas/hobby-record.schema";

import {
  postTitleSchema,
  postContentSchema,
  createPostBodySchema,
  updatePostBodySchema
} from "../../../src/schemas/post.schema";

import {
  commentContentSchema,
  createCommentBodySchema,
  updateCommentBodySchema
} from "../../../src/schemas/comment.schema";

import {
  expectValidInput,
  expectInvalidInput
} from "../../helpers/validation.helper";

type InputCase = {
  label: string;
  value: unknown;
};

type SchemaCase = {
  name: string;
  schema: ZodType;
};

const invalidStrings: InputCase[] = [
  { label: "number", value: 123 },
  { label: "boolean", value: true },
  { label: "null", value: null },
  { label: "array", value: ["text"] },
  { label: "object", value: { text: "value" } }
];

const stringSchemas: SchemaCase[] = [
  {
    name: "Required string",
    schema: requiredStringSchema(100)
  },
  {
    name: "Optional string",
    schema: optionalStringSchema(100)
  },
  {
    name: "Raw string",
    schema: rawStringSchema(1, 100)
  },
  { name: "Email", schema: emailSchema },
  { name: "Nickname", schema: nicknameSchema },
  {
    name: "Signup password",
    schema: signupPasswordSchema
  },
  {
    name: "Login password",
    schema: loginPasswordSchema
  },
  {
    name: "Record title",
    schema: recordTitleSchema
  },
  {
    name: "Record content",
    schema: recordContentSchema
  },
  {
    name: "Post title",
    schema: postTitleSchema
  },
  {
    name: "Post content",
    schema: postContentSchema
  },
  {
    name: "Comment content",
    schema: commentContentSchema
  }
];

describe("Strict string types", () => {
  for (const entry of stringSchemas) {
    describe(entry.name, () => {
      for (const input of invalidStrings) {
        it("rejects " + input.label, () => {
          expectInvalidInput(
            entry.schema,
            input.value
          );
        });
      }
    });
  }
});

describe("Bounded integer types and ranges", () => {
  const schema = boundedIntegerSchema(-10, 10);

  const valid = [-10, -1, 0, 1, 10];

  for (const value of valid) {
    it("accepts " + value, () => {
      expect(expectValidInput(
        schema,
        value
      )).toBe(value);
    });
  }

  const invalid: InputCase[] = [
    { label: "below minimum", value: -11 },
    { label: "above maximum", value: 11 },
    { label: "fraction", value: 1.5 },
    { label: "negative fraction", value: -1.5 },
    { label: "numeric string", value: "5" },
    { label: "boolean", value: true },
    { label: "null", value: null },
    { label: "array", value: [5] },
    { label: "object", value: { value: 5 } },
    { label: "NaN", value: NaN },
    { label: "Infinity", value: Infinity },
    {
      label: "negative Infinity",
      value: -Infinity
    }
  ];

  for (const input of invalid) {
    it("rejects " + input.label, () => {
      expectInvalidInput(
        schema,
        input.value
      );
    });
  }

  it("accepts the maximum safe integer", () => {
    const wide = boundedIntegerSchema(
      Number.MIN_SAFE_INTEGER,
      Number.MAX_SAFE_INTEGER
    );

    expect(expectValidInput(
      wide,
      Number.MAX_SAFE_INTEGER
    )).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("accepts the minimum safe integer", () => {
    const wide = boundedIntegerSchema(
      Number.MIN_SAFE_INTEGER,
      Number.MAX_SAFE_INTEGER
    );

    expect(expectValidInput(
      wide,
      Number.MIN_SAFE_INTEGER
    )).toBe(Number.MIN_SAFE_INTEGER);
  });

  it("rejects unsafe positive integers", () => {
    const wide = boundedIntegerSchema(
      -Number.MAX_VALUE,
      Number.MAX_VALUE
    );

    expectInvalidInput(
      wide,
      Number.MAX_SAFE_INTEGER + 1
    );
  });

  it("rejects unsafe negative integers", () => {
    const wide = boundedIntegerSchema(
      -Number.MAX_VALUE,
      Number.MAX_VALUE
    );

    expectInvalidInput(
      wide,
      Number.MIN_SAFE_INTEGER - 1
    );
  });
});

describe("Positive numeric ID boundaries", () => {
  const valid = [
    1,
    2147483647,
    Number.MAX_SAFE_INTEGER
  ];

  for (const value of valid) {
    it("accepts " + value, () => {
      expect(expectValidInput(
        positiveIdSchema,
        value
      )).toBe(value);
    });
  }

  const invalid: InputCase[] = [
    { label: "zero", value: 0 },
    { label: "negative", value: -1 },
    { label: "fraction", value: 1.5 },
    { label: "numeric string", value: "1" },
    { label: "boolean", value: true },
    { label: "null", value: null },
    { label: "NaN", value: NaN },
    { label: "Infinity", value: Infinity },
    {
      label: "unsafe integer",
      value: Number.MAX_SAFE_INTEGER + 1
    }
  ];

  for (const input of invalid) {
    it("rejects " + input.label, () => {
      expectInvalidInput(
        positiveIdSchema,
        input.value
      );
    });
  }
});

describe("Strict boolean types", () => {
  it("accepts true", () => {
    expect(expectValidInput(
      booleanSchema,
      true
    )).toBe(true);
  });

  it("accepts false", () => {
    expect(expectValidInput(
      booleanSchema,
      false
    )).toBe(false);
  });

  const invalid: InputCase[] = [
    { label: "true string", value: "true" },
    { label: "false string", value: "false" },
    { label: "zero", value: 0 },
    { label: "one", value: 1 },
    { label: "null", value: null },
    { label: "array", value: [true] },
    { label: "object", value: {} },
    { label: "empty string", value: "" }
  ];

  for (const input of invalid) {
    it("rejects " + input.label, () => {
      expectInvalidInput(
        booleanSchema,
        input.value
      );
    });
  }
});

describe("Date types and calendar boundaries", () => {
  const valid = [
    "2026-12-17",
    "2024-02-29",
    "2000-02-29",
    "1000-01-01",
    "9999-12-31"
  ];

  for (const value of valid) {
    it("accepts " + value, () => {
      expectValidInput(
        recordActivityDateSchema,
        value
      );
    });
  }

  const invalid: InputCase[] = [
    { label: "non-leap date", value: "2026-02-29" },
    { label: "century non-leap date", value: "1900-02-29" },
    { label: "invalid month", value: "2026-13-01" },
    { label: "invalid day", value: "2026-04-31" },
    { label: "zero month", value: "2026-00-01" },
    { label: "zero day", value: "2026-01-00" },
    { label: "short month", value: "2026-1-01" },
    { label: "datetime", value: "2026-12-17T00:00:00Z" },
    { label: "slash format", value: "2026/12/17" },
    { label: "timestamp", value: 1797465600000 },
    { label: "Date object", value: new Date("2026-12-17") },
    { label: "null", value: null }
  ];

  for (const input of invalid) {
    it("rejects " + input.label, () => {
      expectInvalidInput(
        dateOnlySchema,
        input.value
      );

      expectInvalidInput(
        recordActivityDateSchema,
        input.value
      );
    });
  }

  it("rejects dates below the record minimum", () => {
    expectInvalidInput(
      recordActivityDateSchema,
      "0999-12-31"
    );
  });
});

describe("Request body type validation", () => {
  const schemas: SchemaCase[] = [
    { name: "Signup", schema: signupBodySchema },
    { name: "Login", schema: loginBodySchema },
    {
      name: "Record create",
      schema: createHobbyRecordBodySchema
    },
    {
      name: "Record update",
      schema: updateHobbyRecordBodySchema
    },
    {
      name: "Post create",
      schema: createPostBodySchema
    },
    {
      name: "Post update",
      schema: updatePostBodySchema
    },
    {
      name: "Comment create",
      schema: createCommentBodySchema
    },
    {
      name: "Comment update",
      schema: updateCommentBodySchema
    }
  ];

  const invalid: InputCase[] = [
    { label: "null", value: null },
    { label: "array", value: [] },
    { label: "string", value: "body" },
    { label: "number", value: 123 },
    { label: "boolean", value: true }
  ];

  for (const entry of schemas) {
    describe(entry.name, () => {
      for (const input of invalid) {
        it("rejects " + input.label, () => {
          expectInvalidInput(
            entry.schema,
            input.value
          );
        });
      }
    });
  }
});

describe("Nested field type enforcement", () => {
  const record = {
    hobbyId: 1,
    title: "Test record",
    content: "Test content",
    activityDate: "2026-12-17",
    goalAchieved: true
  };

  const post = {
    hobbyId: 1,
    title: "Test post",
    content: "Test content"
  };

  it("rejects string record hobbyId", () => {
    expectInvalidInput(
      createHobbyRecordBodySchema,
      { ...record, hobbyId: "1" },
      "hobbyId"
    );
  });

  it("rejects fractional record hobbyId", () => {
    expectInvalidInput(
      createHobbyRecordBodySchema,
      { ...record, hobbyId: 1.5 },
      "hobbyId"
    );
  });

  it("rejects string goalAchieved", () => {
    expectInvalidInput(
      createHobbyRecordBodySchema,
      { ...record, goalAchieved: "false" },
      "goalAchieved"
    );
  });

  it("rejects numeric goalAchieved", () => {
    expectInvalidInput(
      createHobbyRecordBodySchema,
      { ...record, goalAchieved: 1 },
      "goalAchieved"
    );
  });

  it("rejects null goalAchieved", () => {
    expectInvalidInput(
      createHobbyRecordBodySchema,
      { ...record, goalAchieved: null },
      "goalAchieved"
    );
  });

  it("rejects string boolean in partial update", () => {
    expectInvalidInput(
      updateHobbyRecordBodySchema,
      { goalAchieved: "true" },
      "goalAchieved"
    );
  });

  it("rejects numeric post title", () => {
    expectInvalidInput(
      createPostBodySchema,
      { ...post, title: 123 },
      "title"
    );
  });

  it("rejects string post hobbyId", () => {
    expectInvalidInput(
      createPostBodySchema,
      { ...post, hobbyId: "1" },
      "hobbyId"
    );
  });

  it("rejects object post content", () => {
    expectInvalidInput(
      updatePostBodySchema,
      { ...post, content: {} },
      "content"
    );
  });

  it("rejects array comment content", () => {
    expectInvalidInput(
      createCommentBodySchema,
      { content: ["comment"] },
      "content"
    );
  });
});
