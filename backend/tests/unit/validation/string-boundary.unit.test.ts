import {
  describe,
  expect,
  it
} from "vitest";

import type { ZodType } from "zod";

import {
  requiredStringSchema,
  optionalStringSchema,
  rawStringSchema
} from "../../../src/schemas/common/primitive.schema";

import {
  emailSchema,
  nicknameSchema,
  signupPasswordSchema,
  loginPasswordSchema
} from "../../../src/schemas/auth.schema";

import {
  recordTitleSchema,
  recordContentSchema
} from "../../../src/schemas/hobby-record.schema";

import {
  postTitleSchema,
  postContentSchema
} from "../../../src/schemas/post.schema";

import {
  commentContentSchema
} from "../../../src/schemas/comment.schema";

import {
  expectValidInput,
  expectInvalidInput
} from "../../helpers/validation.helper";

type StringCase = {
  name: string;
  schema: ZodType;
  max: number;
};

const cases: StringCase[] = [
  {
    name: "Required string",
    schema: requiredStringSchema(100),
    max: 100
  },
  {
    name: "Optional string",
    schema: optionalStringSchema(100),
    max: 100
  },
  {
    name: "Nickname",
    schema: nicknameSchema,
    max: 30
  },
  {
    name: "Record title",
    schema: recordTitleSchema,
    max: 255
  },
  {
    name: "Record content",
    schema: recordContentSchema,
    max: 10000
  },
  {
    name: "Post title",
    schema: postTitleSchema,
    max: 255
  },
  {
    name: "Post content",
    schema: postContentSchema,
    max: 10000
  },
  {
    name: "Comment content",
    schema: commentContentSchema,
    max: 300
  }
];

for (const entry of cases) {
  describe(entry.name + " string boundaries", () => {
    it("rejects an empty string", () => {
      expectInvalidInput(entry.schema, "");
    });

    it("rejects spaces only", () => {
      expectInvalidInput(entry.schema, "   ");
    });

    it("rejects tabs and line breaks only", () => {
      expectInvalidInput(entry.schema, "\t\r\n");
    });

    it("accepts the minimum length", () => {
      expect(expectValidInput(
        entry.schema, "a"
      )).toBe("a");
    });

    it("accepts one below maximum length", () => {
      const value = "a".repeat(entry.max - 1);

      expect(expectValidInput(
        entry.schema, value
      )).toBe(value);
    });

    it("accepts the maximum length", () => {
      const value = "a".repeat(entry.max);

      expect(expectValidInput(
        entry.schema, value
      )).toBe(value);
    });

    it("rejects one above maximum length", () => {
      expectInvalidInput(
        entry.schema,
        "a".repeat(entry.max + 1)
      );
    });

    it("trims leading spaces", () => {
      expect(expectValidInput(
        entry.schema, "  abc"
      )).toBe("abc");
    });

    it("trims trailing spaces", () => {
      expect(expectValidInput(
        entry.schema, "abc  "
      )).toBe("abc");
    });

    it("trims tabs and line breaks", () => {
      expect(expectValidInput(
        entry.schema, "\t abc \r\n"
      )).toBe("abc");
    });

    it("preserves internal spaces", () => {
      expect(expectValidInput(
        entry.schema, "a  b"
      )).toBe("a  b");
    });

    it("validates length after trimming", () => {
      const value = "a".repeat(entry.max);

      expect(expectValidInput(
        entry.schema,
        "  " + value + "  "
      )).toBe(value);
    });

    it("rejects excessive length after trimming", () => {
      expectInvalidInput(
        entry.schema,
        " " + "a".repeat(entry.max + 1) + " "
      );
    });

    it("accepts Korean characters", () => {
      const value = "\uD55C\uAE00";

      expect(expectValidInput(
        entry.schema, value
      )).toBe(value);
    });

    it("accepts Korean at the length limit", () => {
      const value = "\uAC00".repeat(entry.max);

      expect(expectValidInput(
        entry.schema, value
      )).toBe(value);
    });

    it("rejects Korean above the length limit", () => {
      expectInvalidInput(
        entry.schema,
        "\uAC00".repeat(entry.max + 1)
      );
    });
  });
}

describe("Configurable minimum string length", () => {
  const schema = requiredStringSchema(10, 3);

  it("rejects below minimum", () => {
    expectInvalidInput(schema, "ab");
  });

  it("accepts exact minimum", () => {
    expect(expectValidInput(
      schema, "abc"
    )).toBe("abc");
  });

  it("checks minimum after trimming", () => {
    expectInvalidInput(schema, "  ab  ");
  });

  it("accepts exact maximum", () => {
    expectValidInput(schema, "a".repeat(10));
  });

  it("rejects above maximum", () => {
    expectInvalidInput(schema, "a".repeat(11));
  });
});

describe("Optional string policy", () => {
  const schema = optionalStringSchema(10, 3);

  it("accepts undefined", () => {
    expect(expectValidInput(
      schema, undefined
    )).toBeUndefined();
  });

  it("rejects null", () => {
    expectInvalidInput(schema, null);
  });

  it("rejects empty input", () => {
    expectInvalidInput(schema, "");
  });

  it("rejects whitespace only", () => {
    expectInvalidInput(schema, "   ");
  });

  it("enforces the configured minimum", () => {
    expectInvalidInput(schema, "ab");
  });

  it("trims supplied input", () => {
    expect(expectValidInput(
      schema, " abc "
    )).toBe("abc");
  });
});

describe("Raw string preservation", () => {
  const schema = rawStringSchema(1, 10);

  it("rejects empty input", () => {
    expectInvalidInput(schema, "");
  });

  it("preserves leading spaces", () => {
    expect(expectValidInput(
      schema, " abc"
    )).toBe(" abc");
  });

  it("preserves trailing spaces", () => {
    expect(expectValidInput(
      schema, "abc "
    )).toBe("abc ");
  });

  it("preserves internal spaces", () => {
    expect(expectValidInput(
      schema, "a  b"
    )).toBe("a  b");
  });

  it("preserves whitespace-only input", () => {
    expect(expectValidInput(
      schema, "   "
    )).toBe("   ");
  });

  it("accepts exact maximum", () => {
    expectValidInput(schema, "a".repeat(10));
  });

  it("rejects above maximum", () => {
    expectInvalidInput(schema, "a".repeat(11));
  });

  it("counts spaces toward the length limit", () => {
    expectInvalidInput(
      schema, " " + "a".repeat(10)
    );
  });
});

describe("Password length and UTF-8 byte boundaries", () => {
  const schemas = [
    { name: "Signup", schema: signupPasswordSchema },
    { name: "Login", schema: loginPasswordSchema }
  ];

  for (const entry of schemas) {
    describe(entry.name, () => {
      it("rejects an empty password", () => {
        expectInvalidInput(entry.schema, "");
      });

      it("preserves leading and trailing spaces", () => {
        const value = " StrongTest123! ";

        expect(expectValidInput(
          entry.schema, value
        )).toBe(value);
      });

      it("accepts exactly 72 ASCII bytes", () => {
        const value = "Aa1!" + "a".repeat(68);

        expect(Buffer.byteLength(
          value, "utf8"
        )).toBe(72);

        expectValidInput(entry.schema, value);
      });

      it("rejects 73 ASCII bytes", () => {
        expectInvalidInput(
          entry.schema,
          "Aa1!" + "a".repeat(69)
        );
      });

      it("accepts exactly 72 UTF-8 bytes", () => {
        const value =
          "Aa1!aa" + "\uAC00".repeat(22);

        expect(Buffer.byteLength(
          value, "utf8"
        )).toBe(72);

        expectValidInput(entry.schema, value);
      });

      it("rejects 73 UTF-8 bytes", () => {
        const value =
          "Aa1!aaa" + "\uAC00".repeat(22);

        expect(Buffer.byteLength(
          value, "utf8"
        )).toBe(73);

        expectInvalidInput(entry.schema, value);
      });

      it("rejects multibyte overflow", () => {
        const value =
          "Aa1!" + "\uAC00".repeat(30);

        expect(value.length).toBeLessThan(72);

        expect(Buffer.byteLength(
          value, "utf8"
        )).toBeGreaterThan(72);

        expectInvalidInput(entry.schema, value);
      });
    });
  }

  it("accepts a one-character login password", () => {
    expect(expectValidInput(
      loginPasswordSchema, "a"
    )).toBe("a");
  });
});

describe("Email whitespace validation", () => {
  it("rejects an empty email", () => {
    expectInvalidInput(emailSchema, "");
  });

  it("rejects whitespace-only email", () => {
    expectInvalidInput(emailSchema, "   ");
  });

  it("rejects internal email spaces", () => {
    expectInvalidInput(
      emailSchema, "test user@example.com"
    );
  });

  it("rejects internal email tabs", () => {
    expectInvalidInput(
      emailSchema, "test\tuser@example.com"
    );
  });

  it("accepts a valid email", () => {
    expectValidInput(
      emailSchema, "test@example.com"
    );
  });
});
