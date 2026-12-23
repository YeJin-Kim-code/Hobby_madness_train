import {
  describe,
  expect,
  it
} from "vitest";

import type { ZodType } from "zod";

import {
  signupBodySchema,
  loginBodySchema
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
  expectValidInput,
  expectInvalidInput,
  omitInputField
} from "../../helpers/validation.helper";

type RequiredFieldCase = {
  name: string;
  schema: ZodType;
  validInput: Record<string, unknown>;
  requiredFields: string[];
};

const recordInput = {
  hobbyId: 1,
  title: "Test record",
  content: "Test record content",
  activityDate: "2026-12-17",
  goalAchieved: true
};

const postInput = {
  hobbyId: 1,
  title: "Test post",
  content: "Test post content"
};

const commentInput = {
  content: "Test comment content"
};

const cases: RequiredFieldCase[] = [
  {
    name: "Signup",
    schema: signupBodySchema,
    validInput: {
      email: "required-fields@example.com",
      password: "StrongTest123!",
      nickname: "TestUser"
    },
    requiredFields: [
      "email",
      "password",
      "nickname"
    ]
  },
  {
    name: "Login",
    schema: loginBodySchema,
    validInput: {
      email: "required-fields@example.com",
      password: "StrongTest123!"
    },
    requiredFields: [
      "email",
      "password"
    ]
  },
  {
    name: "Hobby record creation",
    schema: createHobbyRecordBodySchema,
    validInput: recordInput,
    requiredFields: [
      "hobbyId",
      "title",
      "content",
      "activityDate"
    ]
  },
  {
    name: "Post creation",
    schema: createPostBodySchema,
    validInput: postInput,
    requiredFields: [
      "hobbyId",
      "title",
      "content"
    ]
  },
  {
    name: "Post update",
    schema: updatePostBodySchema,
    validInput: postInput,
    requiredFields: [
      "hobbyId",
      "title",
      "content"
    ]
  },
  {
    name: "Comment creation",
    schema: createCommentBodySchema,
    validInput: commentInput,
    requiredFields: ["content"]
  },
  {
    name: "Comment update",
    schema: updateCommentBodySchema,
    validInput: commentInput,
    requiredFields: ["content"]
  }
];

for (const testCase of cases) {
  describe(testCase.name + " required fields", () => {
    it("accepts the complete valid input", () => {
      expectValidInput(
        testCase.schema,
        testCase.validInput
      );
    });

    for (const field of testCase.requiredFields) {
      it("rejects missing " + field, () => {
        expectValidInput(
          testCase.schema,
          testCase.validInput
        );

        const input = omitInputField(
          testCase.validInput,
          field
        );

        expect(
          Object.prototype.hasOwnProperty.call(
            input,
            field
          )
        ).toBe(false);

        expectInvalidInput(
          testCase.schema,
          input,
          field
        );
      });

      it("rejects undefined " + field, () => {
        expectValidInput(
          testCase.schema,
          testCase.validInput
        );

        expectInvalidInput(
          testCase.schema,
          {
            ...testCase.validInput,
            [field]: undefined
          },
          field
        );
      });
    }

    it("rejects an empty request body", () => {
      expectInvalidInput(
        testCase.schema,
        {}
      );
    });

    it("rejects an undefined request body", () => {
      expectInvalidInput(
        testCase.schema,
        undefined
      );
    });

    it("preserves the original valid fixture", () => {
      const original = {
        ...testCase.validInput
      };

      for (const field of testCase.requiredFields) {
        omitInputField(
          testCase.validInput,
          field
        );
      }

      expect(testCase.validInput)
        .toEqual(original);

      expectValidInput(
        testCase.schema,
        testCase.validInput
      );
    });
  });
}

describe("Hobby record default values", () => {
  it("defaults omitted goalAchieved to false", () => {
    const input = omitInputField(
      recordInput,
      "goalAchieved"
    );

    const result =
      createHobbyRecordBodySchema.parse(input);

    expect(result.goalAchieved).toBe(false);
  });

  it("defaults undefined goalAchieved to false", () => {
    const result =
      createHobbyRecordBodySchema.parse({
        ...recordInput,
        goalAchieved: undefined
      });

    expect(result.goalAchieved).toBe(false);
  });
});

describe("Hobby record partial update", () => {
  it("rejects an empty update", () => {
    expectInvalidInput(
      updateHobbyRecordBodySchema,
      {}
    );
  });

  it("rejects an update containing only undefined", () => {
    expectInvalidInput(
      updateHobbyRecordBodySchema,
      {
        title: undefined,
        content: undefined,
        activityDate: undefined,
        goalAchieved: undefined
      }
    );
  });

  it("accepts a title-only update", () => {
    expectValidInput(
      updateHobbyRecordBodySchema,
      { title: "Updated title" }
    );
  });

  it("accepts a content-only update", () => {
    expectValidInput(
      updateHobbyRecordBodySchema,
      { content: "Updated content" }
    );
  });

  it("accepts an activityDate-only update", () => {
    expectValidInput(
      updateHobbyRecordBodySchema,
      { activityDate: "2026-12-17" }
    );
  });

  it("accepts false as the only updated value", () => {
    const result =
      updateHobbyRecordBodySchema.parse({
        goalAchieved: false
      });

    expect(result).toEqual({
      goalAchieved: false
    });
  });
});
