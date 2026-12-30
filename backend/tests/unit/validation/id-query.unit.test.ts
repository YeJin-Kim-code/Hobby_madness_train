import {
  describe,
  expect,
  it
} from "vitest";

import type { ZodType } from "zod";

import {
  positiveIdSchema,
  idParamSchema,
  idParamsSchema,
  hobbyIdParamsSchema,
  postIdParamsSchema
} from "../../../src/schemas/common/id.schema";

import {
  recordIdParamSchema,
  hobbyRecordIdParamsSchema,
  hobbyRecordHobbyIdParamsSchema
} from "../../../src/schemas/hobby-record.schema";

import {
  postIdParamSchema
} from "../../../src/schemas/post.schema";

import {
  commentIdParamSchema,
  commentIdParamsSchema,
  commentPostIdParamsSchema
} from "../../../src/schemas/comment.schema";

import {
  authSessionQuerySchema
} from "../../../src/schemas/auth.schema";

import {
  aiEmptyQuerySchema
} from "../../../src/schemas/ai.schema";

import {
  boundedIntegerSchema
} from "../../../src/schemas/common/primitive.schema";

import {
  expectValidInput,
  expectInvalidInput
} from "../../helpers/validation.helper";

type SchemaCase = {
  name: string;
  schema: ZodType;
};

type InputCase = {
  label: string;
  value: unknown;
};

const scalarSchemas: SchemaCase[] = [
  { name: "Common ID", schema: idParamSchema },
  { name: "Record ID", schema: recordIdParamSchema },
  { name: "Post ID", schema: postIdParamSchema },
  { name: "Comment ID", schema: commentIdParamSchema }
];

const invalidIds: InputCase[] = [
  { label: "zero", value: "0" },
  { label: "negative", value: "-1" },
  { label: "fraction", value: "1.5" },
  { label: "alphabetic", value: "abc" },
  { label: "scientific notation", value: "1e3" },
  { label: "leading zero", value: "001" },
  { label: "positive sign", value: "+1" },
  { label: "leading whitespace", value: " 1" },
  { label: "trailing whitespace", value: "1 " },
  { label: "empty string", value: "" },
  { label: "hexadecimal", value: "0x10" },
  { label: "SQL expression", value: "1 OR 1=1" },
  { label: "SQL delimiter", value: "1;SELECT 1" },
  { label: "numeric value", value: 1 },
  { label: "boolean", value: true },
  { label: "null", value: null },
  { label: "undefined", value: undefined },
  { label: "array", value: ["1"] },
  { label: "object", value: { id: "1" } },
  {
    label: "unsafe integer",
    value: "9007199254740992"
  }
];

for (const entry of scalarSchemas) {
  describe(entry.name + " parameter validation", () => {
    for (const input of invalidIds) {
      it("rejects " + input.label, () => {
        expectInvalidInput(
          entry.schema,
          input.value
        );
      });
    }

    it("converts a valid ID to a number", () => {
      expect(expectValidInput(
        entry.schema, "1"
      )).toBe(1);
    });

    it("accepts the signed INT maximum", () => {
      expect(expectValidInput(
        entry.schema, "2147483647"
      )).toBe(2147483647);
    });
  });
}

describe("Resource-specific ID upper limits", () => {
  const schemas = [
    recordIdParamSchema,
    postIdParamSchema,
    commentIdParamSchema
  ];

  for (const [index, schema] of schemas.entries()) {
    it("rejects signed INT overflow " + index, () => {
      expectInvalidInput(
        schema,
        "2147483648"
      );
    });

    it("rejects safe integer maximum " + index, () => {
      expectInvalidInput(
        schema,
        "9007199254740991"
      );
    });
  }
});

describe("Common ID contract", () => {
  it("accepts the maximum safe integer parameter", () => {
    expect(expectValidInput(
      idParamSchema,
      "9007199254740991"
    )).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("accepts the maximum safe numeric ID", () => {
    expect(expectValidInput(
      positiveIdSchema,
      Number.MAX_SAFE_INTEGER
    )).toBe(Number.MAX_SAFE_INTEGER);
  });
});

const objectSchemas = [
  {
    name: "Common resource",
    schema: idParamsSchema,
    field: "id"
  },
  {
    name: "Hobby",
    schema: hobbyIdParamsSchema,
    field: "hobbyId"
  },
  {
    name: "Common post",
    schema: postIdParamsSchema,
    field: "postId"
  },
  {
    name: "Hobby record",
    schema: hobbyRecordIdParamsSchema,
    field: "id"
  },
  {
    name: "Record hobby",
    schema: hobbyRecordHobbyIdParamsSchema,
    field: "hobbyId"
  },
  {
    name: "Comment",
    schema: commentIdParamsSchema,
    field: "id"
  },
  {
    name: "Comment post",
    schema: commentPostIdParamsSchema,
    field: "postId"
  }
];

for (const entry of objectSchemas) {
  describe(entry.name + " parameter object", () => {
    it("accepts and transforms a valid ID", () => {
      expect(expectValidInput(
        entry.schema,
        { [entry.field]: "123" }
      )).toEqual({
        [entry.field]: 123
      });
    });

    it("rejects a missing ID", () => {
      expectInvalidInput(
        entry.schema,
        {},
        entry.field
      );
    });

    it("rejects an invalid ID", () => {
      expectInvalidInput(
        entry.schema,
        { [entry.field]: "-1" },
        entry.field
      );
    });

    it("rejects a numeric parameter", () => {
      expectInvalidInput(
        entry.schema,
        { [entry.field]: 123 },
        entry.field
      );
    });

    it("rejects repeated parameter values", () => {
      expectInvalidInput(
        entry.schema,
        { [entry.field]: ["1", "2"] },
        entry.field
      );
    });

    it("rejects additional parameter fields", () => {
      expectInvalidInput(
        entry.schema,
        {
          [entry.field]: "1",
          unexpected: "value"
        }
      );
    });
  });
}

const emptyQuerySchemas: SchemaCase[] = [
  {
    name: "Authentication session query",
    schema: authSessionQuerySchema
  },
  {
    name: "AI empty query",
    schema: aiEmptyQuerySchema
  }
];

for (const entry of emptyQuerySchemas) {
  describe(entry.name, () => {
    it("accepts an empty query object", () => {
      expect(expectValidInput(
        entry.schema, {}
      )).toEqual({});
    });

    const invalidQueries: InputCase[] = [
      { label: "page", value: { page: "1" } },
      { label: "limit", value: { limit: "10" } },
      { label: "sort", value: { sort: "latest" } },
      { label: "search", value: { search: "test" } },
      {
        label: "repeated query",
        value: { page: ["1", "2"] }
      },
      {
        label: "nested query",
        value: { page: { value: "1" } }
      },
      { label: "array", value: [] },
      { label: "null", value: null }
    ];

    for (const input of invalidQueries) {
      it("rejects " + input.label, () => {
        expectInvalidInput(
          entry.schema,
          input.value
        );
      });
    }
  });
}

describe("Reusable pagination integer boundaries", () => {
  const page = boundedIntegerSchema(1, 1000);
  const limit = boundedIntegerSchema(1, 100);

  it("accepts the minimum page", () => {
    expect(expectValidInput(page, 1)).toBe(1);
  });

  it("accepts the configured maximum page", () => {
    expect(expectValidInput(page, 1000)).toBe(1000);
  });

  it("rejects page zero", () => {
    expectInvalidInput(page, 0);
  });

  it("rejects a negative page", () => {
    expectInvalidInput(page, -1);
  });

  it("rejects page overflow", () => {
    expectInvalidInput(page, 1001);
  });

  it("rejects a fractional page", () => {
    expectInvalidInput(page, 1.5);
  });

  it("accepts the minimum limit", () => {
    expect(expectValidInput(limit, 1)).toBe(1);
  });

  it("accepts the configured maximum limit", () => {
    expect(expectValidInput(limit, 100)).toBe(100);
  });

  it("rejects limit zero", () => {
    expectInvalidInput(limit, 0);
  });

  it("rejects a negative limit", () => {
    expectInvalidInput(limit, -1);
  });

  it("rejects excessive limits", () => {
    expectInvalidInput(limit, 101);
  });

  it("rejects fractional limits", () => {
    expectInvalidInput(limit, 1.5);
  });

  it("rejects unparsed query strings", () => {
    expectInvalidInput(page, "1");
    expectInvalidInput(limit, "10");
  });

  it("rejects unsafe integers", () => {
    expectInvalidInput(
      page,
      Number.MAX_SAFE_INTEGER + 1
    );
  });
});
