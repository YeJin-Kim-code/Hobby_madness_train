import {
  describe,
  expect,
  it
} from "vitest";

import { z } from "zod";

import {
  expectValidInput,
  expectInvalidInput,
  omitInputField
} from "../../helpers/validation.helper";

import { aiSummaryParamsSchema as schema0 } from "../../../src/schemas/ai.schema";
import { aiEmptyBodySchema as schema1 } from "../../../src/schemas/ai.schema";
import { aiEmptyQuerySchema as schema2 } from "../../../src/schemas/ai.schema";
import { aiSummaryBodySchema as schema3 } from "../../../src/schemas/ai.schema";
import { aiAnalysisBodySchema as schema4 } from "../../../src/schemas/ai.schema";
import { emailSchema as schema5 } from "../../../src/schemas/auth.schema";
import { signupPasswordSchema as schema6 } from "../../../src/schemas/auth.schema";
import { loginPasswordSchema as schema7 } from "../../../src/schemas/auth.schema";
import { nicknameSchema as schema8 } from "../../../src/schemas/auth.schema";
import { signupBodySchema as schema9 } from "../../../src/schemas/auth.schema";
import { loginBodySchema as schema10 } from "../../../src/schemas/auth.schema";
import { authSessionBodySchema as schema11 } from "../../../src/schemas/auth.schema";
import { authSessionQuerySchema as schema12 } from "../../../src/schemas/auth.schema";
import { commentContentSchema as schema13 } from "../../../src/schemas/comment.schema";
import { createCommentBodySchema as schema14 } from "../../../src/schemas/comment.schema";
import { updateCommentBodySchema as schema15 } from "../../../src/schemas/comment.schema";
import { commentPostIdParamsSchema as schema16 } from "../../../src/schemas/comment.schema";
import { commentIdParamSchema as schema17 } from "../../../src/schemas/comment.schema";
import { commentIdParamsSchema as schema18 } from "../../../src/schemas/comment.schema";
import { positiveIdSchema as schema19 } from "../../../src/schemas/common/id.schema";
import { idParamSchema as schema20 } from "../../../src/schemas/common/id.schema";
import { idParamsSchema as schema21 } from "../../../src/schemas/common/id.schema";
import { hobbyIdParamsSchema as schema22 } from "../../../src/schemas/common/id.schema";
import { postIdParamsSchema as schema23 } from "../../../src/schemas/common/id.schema";
import { requiredStringSchema as schema24 } from "../../../src/schemas/common/primitive.schema";
import { optionalStringSchema as schema25 } from "../../../src/schemas/common/primitive.schema";
import { rawStringSchema as schema26 } from "../../../src/schemas/common/primitive.schema";
import { boundedIntegerSchema as schema27 } from "../../../src/schemas/common/primitive.schema";
import { dateOnlySchema as schema28 } from "../../../src/schemas/common/primitive.schema";
import { booleanSchema as schema29 } from "../../../src/schemas/common/primitive.schema";
import { recordTitleSchema as schema30 } from "../../../src/schemas/hobby-record.schema";
import { recordContentSchema as schema31 } from "../../../src/schemas/hobby-record.schema";
import { recordActivityDateSchema as schema32 } from "../../../src/schemas/hobby-record.schema";
import { createHobbyRecordBodySchema as schema33 } from "../../../src/schemas/hobby-record.schema";
import { updateHobbyRecordBodySchema as schema34 } from "../../../src/schemas/hobby-record.schema";
import { recordIdParamSchema as schema35 } from "../../../src/schemas/hobby-record.schema";
import { hobbyRecordIdParamsSchema as schema36 } from "../../../src/schemas/hobby-record.schema";
import { hobbyRecordHobbyIdParamsSchema as schema37 } from "../../../src/schemas/hobby-record.schema";
import { hobbyPinParamsSchema as schema38 } from "../../../src/schemas/hobby.schema";
import { postTitleSchema as schema39 } from "../../../src/schemas/post.schema";
import { postContentSchema as schema40 } from "../../../src/schemas/post.schema";
import { createPostBodySchema as schema41 } from "../../../src/schemas/post.schema";
import { updatePostBodySchema as schema42 } from "../../../src/schemas/post.schema";
import { postIdParamSchema as schema43 } from "../../../src/schemas/post.schema";
import { postIdParamsSchema as schema44 } from "../../../src/schemas/post.schema";

const discoveredSchemas = [
  { name: "src/schemas/ai.schema.ts:aiSummaryParamsSchema", schema: schema0 },
  { name: "src/schemas/ai.schema.ts:aiEmptyBodySchema", schema: schema1 },
  { name: "src/schemas/ai.schema.ts:aiEmptyQuerySchema", schema: schema2 },
  { name: "src/schemas/ai.schema.ts:aiSummaryBodySchema", schema: schema3 },
  { name: "src/schemas/ai.schema.ts:aiAnalysisBodySchema", schema: schema4 },
  { name: "src/schemas/auth.schema.ts:emailSchema", schema: schema5 },
  { name: "src/schemas/auth.schema.ts:signupPasswordSchema", schema: schema6 },
  { name: "src/schemas/auth.schema.ts:loginPasswordSchema", schema: schema7 },
  { name: "src/schemas/auth.schema.ts:nicknameSchema", schema: schema8 },
  { name: "src/schemas/auth.schema.ts:signupBodySchema", schema: schema9 },
  { name: "src/schemas/auth.schema.ts:loginBodySchema", schema: schema10 },
  { name: "src/schemas/auth.schema.ts:authSessionBodySchema", schema: schema11 },
  { name: "src/schemas/auth.schema.ts:authSessionQuerySchema", schema: schema12 },
  { name: "src/schemas/comment.schema.ts:commentContentSchema", schema: schema13 },
  { name: "src/schemas/comment.schema.ts:createCommentBodySchema", schema: schema14 },
  { name: "src/schemas/comment.schema.ts:updateCommentBodySchema", schema: schema15 },
  { name: "src/schemas/comment.schema.ts:commentPostIdParamsSchema", schema: schema16 },
  { name: "src/schemas/comment.schema.ts:commentIdParamSchema", schema: schema17 },
  { name: "src/schemas/comment.schema.ts:commentIdParamsSchema", schema: schema18 },
  { name: "src/schemas/common/id.schema.ts:positiveIdSchema", schema: schema19 },
  { name: "src/schemas/common/id.schema.ts:idParamSchema", schema: schema20 },
  { name: "src/schemas/common/id.schema.ts:idParamsSchema", schema: schema21 },
  { name: "src/schemas/common/id.schema.ts:hobbyIdParamsSchema", schema: schema22 },
  { name: "src/schemas/common/id.schema.ts:postIdParamsSchema", schema: schema23 },
  { name: "src/schemas/common/primitive.schema.ts:requiredStringSchema", schema: schema24 },
  { name: "src/schemas/common/primitive.schema.ts:optionalStringSchema", schema: schema25 },
  { name: "src/schemas/common/primitive.schema.ts:rawStringSchema", schema: schema26 },
  { name: "src/schemas/common/primitive.schema.ts:boundedIntegerSchema", schema: schema27 },
  { name: "src/schemas/common/primitive.schema.ts:dateOnlySchema", schema: schema28 },
  { name: "src/schemas/common/primitive.schema.ts:booleanSchema", schema: schema29 },
  { name: "src/schemas/hobby-record.schema.ts:recordTitleSchema", schema: schema30 },
  { name: "src/schemas/hobby-record.schema.ts:recordContentSchema", schema: schema31 },
  { name: "src/schemas/hobby-record.schema.ts:recordActivityDateSchema", schema: schema32 },
  { name: "src/schemas/hobby-record.schema.ts:createHobbyRecordBodySchema", schema: schema33 },
  { name: "src/schemas/hobby-record.schema.ts:updateHobbyRecordBodySchema", schema: schema34 },
  { name: "src/schemas/hobby-record.schema.ts:recordIdParamSchema", schema: schema35 },
  { name: "src/schemas/hobby-record.schema.ts:hobbyRecordIdParamsSchema", schema: schema36 },
  { name: "src/schemas/hobby-record.schema.ts:hobbyRecordHobbyIdParamsSchema", schema: schema37 },
  { name: "src/schemas/hobby.schema.ts:hobbyPinParamsSchema", schema: schema38 },
  { name: "src/schemas/post.schema.ts:postTitleSchema", schema: schema39 },
  { name: "src/schemas/post.schema.ts:postContentSchema", schema: schema40 },
  { name: "src/schemas/post.schema.ts:createPostBodySchema", schema: schema41 },
  { name: "src/schemas/post.schema.ts:updatePostBodySchema", schema: schema42 },
  { name: "src/schemas/post.schema.ts:postIdParamSchema", schema: schema43 },
  { name: "src/schemas/post.schema.ts:postIdParamsSchema", schema: schema44 }
];

type DiscoveredSchema =
  (typeof discoveredSchemas)[number];

type ProductionSchemaEntry = {
  name: string;
  schema: z.ZodType;
};

type SchemaFactoryEntry = {
  name: string;
  schema: (...args: never[]) => unknown;
};

function isProductionSchema(
  entry: DiscoveredSchema
): entry is DiscoveredSchema & ProductionSchemaEntry {
  return (
    typeof entry.schema === "object" &&
    entry.schema !== null &&
    "safeParse" in entry.schema &&
    typeof entry.schema.safeParse === "function" &&
    "parse" in entry.schema &&
    typeof entry.schema.parse === "function"
  );
}

function isSchemaFactory(
  entry: DiscoveredSchema
): entry is DiscoveredSchema & SchemaFactoryEntry {
  return typeof entry.schema === "function";
}

const productionSchemas: ProductionSchemaEntry[] =
  discoveredSchemas.filter(isProductionSchema);

const schemaFactories: SchemaFactoryEntry[] =
  discoveredSchemas.filter(isSchemaFactory);

describe("Schema discovery classification", () => {
  it("classifies every discovered export", () => {
    expect(discoveredSchemas).toHaveLength(45);

    expect(
      productionSchemas.length +
      schemaFactories.length
    ).toBe(discoveredSchemas.length);
  });

  it("discovers actual schema objects", () => {
    expect(productionSchemas.length)
      .toBeGreaterThan(0);
  });

  it("discovers schema factory functions", () => {
    expect(schemaFactories.length)
      .toBeGreaterThan(0);
  });

  it("does not silently discard unknown exports", () => {
    for (const entry of discoveredSchemas) {
      expect(
        isProductionSchema(entry) ||
        isSchemaFactory(entry)
      ).toBe(true);
    }
  });

  it("reports the schema inventory", () => {
    console.log(
      "Schema objects: " +
      productionSchemas.length
    );

    console.log(
      "Schema factories: " +
      schemaFactories.length
    );

    for (const entry of schemaFactories) {
      console.log(
        "FACTORY: " + entry.name
      );
    }
  });

  it.each(schemaFactories)(
    "exposes a schema factory: $name",
    ({ schema }) => {
      expect(typeof schema)
        .toBe("function");
    }
  );
});

describe("Production validation schema contract", () => {
  it.each(productionSchemas)(
    "exposes a validation interface: $name",
    ({ schema }) => {
      expect(typeof schema.safeParse)
        .toBe("function");

      expect(typeof schema.parse)
        .toBe("function");
    }
  );

  it.each(productionSchemas)(
    "returns a consistent safeParse result: $name",
    ({ schema }) => {
      const result = schema.safeParse(
        undefined
      );

      expect(typeof result.success)
        .toBe("boolean");

      if (result.success) {
        expect(result)
          .toHaveProperty("data");
      } else {
        expect(
          Array.isArray(result.error.issues)
        ).toBe(true);

        expect(result.error.issues.length)
          .toBeGreaterThan(0);
      }
    }
  );
});

describe("Validation test helper", () => {
  const probe = z.object({
    name: z.string().trim().min(1),
    count: z.number().int().positive()
  });

  it("accepts valid input", () => {
    expect(expectValidInput(
      probe,
      {
        name: "Test",
        count: 1
      }
    )).toEqual({
      name: "Test",
      count: 1
    });
  });

  it("returns transformed schema data", () => {
    expect(expectValidInput(
      probe,
      {
        name: " Test ",
        count: 1
      }
    )).toEqual({
      name: "Test",
      count: 1
    });
  });

  it("rejects invalid input", () => {
    const issues = expectInvalidInput(
      probe,
      {
        name: "",
        count: -1
      }
    );

    expect(issues).toHaveLength(2);
  });

  it("supports field-specific assertions", () => {
    const issues = expectInvalidInput(
      probe,
      {
        name: "",
        count: 1
      },
      "name"
    );

    expect(issues[0]?.path)
      .toBe("name");
  });

  it("returns sanitized issue metadata", () => {
    const issues = expectInvalidInput(
      probe,
      {
        name: 123,
        count: 1
      }
    );

    expect(Object.keys(issues[0] ?? {}).sort())
      .toEqual(["code", "path"]);
  });

  it("supports nested validation paths", () => {
    const nested = z.object({
      user: z.object({
        email: z.email()
      })
    });

    expectInvalidInput(
      nested,
      {
        user: {
          email: "invalid"
        }
      },
      "user.email"
    );
  });

  it("supports missing field generation", () => {
    expect(omitInputField(
      {
        name: "Test",
        count: 1
      },
      "name"
    )).toEqual({
      count: 1
    });
  });

  it("preserves the original input", () => {
    const original = {
      name: "Test",
      count: 1
    };

    omitInputField(
      original,
      "name"
    );

    expect(original).toEqual({
      name: "Test",
      count: 1
    });
  });

  it("supports required field assertions", () => {
    const input = omitInputField(
      {
        name: "Test",
        count: 1
      },
      "count"
    );

    expectInvalidInput(
      probe,
      input,
      "count"
    );
  });
});
