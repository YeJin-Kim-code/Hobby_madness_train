import {
  describe,
  it,
  expect
} from "vitest";

import {
  maskAiPersonalInformation
} from "../../../src/utils/ai-privacy.util";

import {
  buildAiSummaryInput
} from "../../../src/services/ai-summary-input";

import {
  buildAiAnalysisInput
} from "../../../src/services/ai-analysis-input";

import {
  buildAiSummaryPrompt
} from "../../../src/services/ai-summary-prompt";

import {
  buildAiAnalysisPrompt
} from "../../../src/services/ai-analysis-prompt";

const email = "privacy-test@example.com";
const secondEmail = "another-test@example.org";
const phone = "010-0000-0000";
const residentNumber = "000000-1234567";

const privateValues = [
  email,
  secondEmail,
  phone,
  residentNumber
];

const mixed =
  "Email " + email +
  " Phone " + phone +
  " ID " + residentNumber +
  " Contact " + secondEmail;

function expectMasked(
  output: string,
  originals: readonly string[]
) {
  expect(typeof output).toBe("string");

  for (const original of originals) {
    expect(output).not.toContain(original);
  }
}

function record(
  name: string,
  title: string,
  content: string
) {
  return {
    hobby: { name },
    title,
    content,
    goalAchieved: true
  };
}

describe("AI privacy masking policy", () => {
  it("masks a standard email address", () => {
    const result =
      maskAiPersonalInformation(email);

    expectMasked(result, [email]);

    expect(result.length)
      .toBeGreaterThan(0);
  });

  it("masks an uppercase email address", () => {
    const value =
      "PRIVACY@EXAMPLE.COM";

    expectMasked(
      maskAiPersonalInformation(value),
      [value]
    );
  });

  it("masks an email with a subdomain", () => {
    const value =
      "test@sub.example.com";

    expectMasked(
      maskAiPersonalInformation(value),
      [value]
    );
  });

  it("masks multiple email addresses", () => {
    expectMasked(
      maskAiPersonalInformation(
        email + " and " + secondEmail
      ),
      [email, secondEmail]
    );
  });

  it("masks repeated email occurrences", () => {
    expectMasked(
      maskAiPersonalInformation(
        [email, email, email].join(" ")
      ),
      [email]
    );
  });

  it("masks an email embedded in ordinary text", () => {
    const result =
      maskAiPersonalInformation(
        "Contact " + email + " for details"
      );

    expectMasked(result, [email]);

    expect(result)
      .toContain("Contact ");

    expect(result)
      .toContain(" for details");
  });

  it("masks an email surrounded by punctuation", () => {
    const result =
      maskAiPersonalInformation(
        "(" + email + ")"
      );

    expectMasked(result, [email]);

    expect(result.startsWith("("))
      .toBe(true);

    expect(result.endsWith(")"))
      .toBe(true);
  });

  it("masks a standard mobile phone pattern", () => {
    const result =
      maskAiPersonalInformation(phone);

    expectMasked(result, [phone]);

    expect(result.length)
      .toBeGreaterThan(0);
  });

  it("masks a phone number inside ordinary text", () => {
    const result =
      maskAiPersonalInformation(
        "Call " + phone + " tomorrow"
      );

    expectMasked(result, [phone]);

    expect(result).toContain("Call ");

    expect(result)
      .toContain(" tomorrow");
  });

  it("masks repeated phone numbers", () => {
    expectMasked(
      maskAiPersonalInformation(
        phone + " and " + phone
      ),
      [phone]
    );
  });

  it("masks a resident registration number pattern", () => {
    const result =
      maskAiPersonalInformation(
        residentNumber
      );

    expectMasked(
      result,
      [residentNumber]
    );

    expect(result.length)
      .toBeGreaterThan(0);
  });

  it("masks repeated resident number patterns", () => {
    expectMasked(
      maskAiPersonalInformation(
        residentNumber +
        " and " +
        residentNumber
      ),
      [residentNumber]
    );
  });

  it("masks multiple categories of personal information", () => {
    const result =
      maskAiPersonalInformation(mixed);

    expectMasked(
      result,
      privateValues
    );

    expect(result).toContain("Email");
    expect(result).toContain("Phone");
    expect(result).toContain("Contact");
  });

  it("preserves ordinary hobby text", () => {
    const value =
      "Finished reading a book today.";

    expect(
      maskAiPersonalInformation(value)
    ).toBe(value);
  });

  it("preserves ordinary Korean text", () => {
    const value =
      "\uC624\uB298 \uB4F1\uC0B0\uC744 \uD588\uB2E4.";

    expect(
      maskAiPersonalInformation(value)
    ).toBe(value);
  });

  it("preserves ordinary short numeric values", () => {
    const value =
      "Read 30 pages in 45 minutes.";

    expect(
      maskAiPersonalInformation(value)
    ).toBe(value);
  });

  it("preserves empty input", () => {
    expect(
      maskAiPersonalInformation("")
    ).toBe("");
  });

  it("produces deterministic masking results", () => {
    expect(
      maskAiPersonalInformation(mixed)
    ).toBe(
      maskAiPersonalInformation(mixed)
    );
  });

  it("is idempotent for already masked text", () => {
    const masked =
      maskAiPersonalInformation(mixed);

    expect(
      maskAiPersonalInformation(masked)
    ).toBe(masked);
  });

  it("masks personal information in summary titles", () => {
    const result =
      buildAiSummaryInput({
        title: email,
        content: "Normal body"
      });

    expectMasked(
      result.title,
      [email]
    );

    expect(result.content)
      .toBe("Normal body");
  });

  it("masks personal information in summary content", () => {
    const result =
      buildAiSummaryInput({
        title: "Normal title",
        content: mixed
      });

    expectMasked(
      result.content,
      privateValues
    );

    expect(result.title)
      .toBe("Normal title");
  });

  it("masks summary fields independently", () => {
    const result =
      buildAiSummaryInput({
        title: email,
        content: phone
      });

    expectMasked(
      result.title,
      [email]
    );

    expectMasked(
      result.content,
      [phone]
    );
  });

  it("masks before truncating summary titles", () => {
    const prefix =
      "a".repeat(190) + " ";

    const expected =
      Array.from(
        maskAiPersonalInformation(
          prefix + email
        )
      ).slice(0, 200)
        .join("")
        .trimEnd();

    const result =
      buildAiSummaryInput({
        title: prefix + email,
        content: "Body"
      });

    expect(result.title)
      .toBe(expected);

    expect(result.title)
      .not.toContain("privacy-test");
  });

  it("masks before truncating summary content", () => {
    const prefix =
      "a".repeat(4990) + " ";

    const expected =
      Array.from(
        maskAiPersonalInformation(
          prefix + email
        )
      ).slice(0, 5000)
        .join("")
        .trimEnd();

    const result =
      buildAiSummaryInput({
        title: "Title",
        content: prefix + email
      });

    expect(result.content)
      .toBe(expected);

    expect(result.content)
      .not.toContain("privacy-test");
  });

  it("masks personal information in hobby names", () => {
    const result =
      buildAiAnalysisInput([
        record(
          email,
          "Normal title",
          "Normal content"
        )
      ]);

    expect(result.records)
      .toHaveLength(1);

    expectMasked(
      result.records[0]!.hobbyName,
      [email]
    );
  });

  it("masks personal information in record titles", () => {
    const result =
      buildAiAnalysisInput([
        record(
          "Reading",
          phone,
          "Normal content"
        )
      ]);

    expectMasked(
      result.records[0]!.title,
      [phone]
    );
  });

  it("masks personal information in record content", () => {
    const result =
      buildAiAnalysisInput([
        record(
          "Reading",
          "Normal title",
          mixed
        )
      ]);

    expectMasked(
      result.records[0]!.content,
      privateValues
    );
  });

  it("preserves non-sensitive record fields and goal flags", () => {
    const result =
      buildAiAnalysisInput([
        record(
          "Reading",
          email,
          "Finished a book"
        )
      ]);

    const item = result.records[0]!;

    expect(item.hobbyName)
      .toBe("Reading");

    expect(item.content)
      .toBe("Finished a book");

    expect(item.goalAchieved)
      .toBe(true);

    expectMasked(item.title, [email]);
  });

  it("masks every sampled record independently", () => {
    const result =
      buildAiAnalysisInput([
        record(email, phone, mixed),
        record(secondEmail, email, mixed),
        record("Reading", phone, mixed)
      ]);

    expect(result.sampledRecordCount)
      .toBe(3);

    expectMasked(
      result.serializedRecords,
      privateValues
    );

    expect(JSON.parse(
      result.serializedRecords
    )).toEqual(result.records);
  });

  it("masks before truncating analysis record content", () => {
    const prefix =
      "a".repeat(490) + " ";

    const expected =
      Array.from(
        maskAiPersonalInformation(
          prefix + email
        )
      ).slice(0, 500)
        .join("")
        .trimEnd();

    const result =
      buildAiAnalysisInput([
        record(
          "Reading",
          "Title",
          prefix + email
        )
      ]);

    expect(result.records[0]!.content)
      .toBe(expected);

    expect(result.records[0]!.content)
      .not.toContain("privacy-test");
  });

  it("excludes original personal information from summary prompts", () => {
    const request =
      buildAiSummaryPrompt({
        title: email,
        content: mixed
      });

    expectMasked(
      request.userPrompt,
      privateValues
    );

    expectMasked(
      request.systemPrompt,
      privateValues
    );

    expect(JSON.parse(
      request.userPrompt
    )).toEqual(
      buildAiSummaryInput({
        title: email,
        content: mixed
      })
    );
  });

  it("excludes original personal information from analysis prompts", () => {
    const sources = [
      record(email, phone, mixed),
      record(
        secondEmail,
        residentNumber,
        mixed
      )
    ];

    const result =
      buildAiAnalysisPrompt(sources);

    expectMasked(
      result.request.userPrompt,
      privateValues
    );

    expectMasked(
      result.request.systemPrompt,
      privateValues
    );

    expect(JSON.parse(
      result.request.userPrompt
    )).toEqual(
      buildAiAnalysisInput(sources)
        .records
    );
  });

  it("does not mutate original summary data", () => {
    const source = Object.freeze({
      title: email,
      content: mixed
    });

    const before =
      JSON.stringify(source);

    buildAiSummaryPrompt(source);

    expect(JSON.stringify(source))
      .toBe(before);
  });

  it("does not mutate original analysis records", () => {
    const sources = Object.freeze([
      Object.freeze({
        hobby: Object.freeze({
          name: email
        }),
        title: phone,
        content: mixed,
        goalAchieved: true
      })
    ]);

    const before =
      JSON.stringify(sources);

    buildAiAnalysisPrompt(sources);

    expect(JSON.stringify(sources))
      .toBe(before);
  });

  it("does not contaminate later non-sensitive requests", () => {
    buildAiSummaryPrompt({
      title: email,
      content: mixed
    });

    buildAiAnalysisPrompt([
      record(email, phone, mixed)
    ]);

    expect(JSON.parse(
      buildAiSummaryPrompt({
        title: "Reading",
        content: "Finished a book"
      }).userPrompt
    )).toEqual({
      title: "Reading",
      content: "Finished a book"
    });
  });
});


describe("AI privacy long input regression", () => {
  it("preserves long text without an email separator", () => {
    const value = "a".repeat(100000);
    expect(maskAiPersonalInformation(value)).toBe(value);
  });

  it("masks an email with a long local part", () => {
    const value = "a".repeat(100000) + "@example.com";
    expect(maskAiPersonalInformation(value)).toBe("[EMAIL]");
  });

  it("preserves a long malformed email candidate", () => {
    const value = "a".repeat(100000) + "@invalid";
    expect(maskAiPersonalInformation(value)).toBe(value);
  });

  it("masks adjacent email candidates consistently", () => {
    const value = "a@example.com@another.org";
    expect(maskAiPersonalInformation(value))
      .toBe("[EMAIL]@another.org");
  });

  it("preserves Unicode and masks email boundaries", () => {
    const value =
      "\uAC00" + "test@example.com" + "\u{1F680}";

    expect(maskAiPersonalInformation(value))
      .toBe("\uAC00[EMAIL]\u{1F680}");
  });
});

import {
    describe as describeEmailBoundary,
    it as itEmailBoundary,
    expect as expectEmailBoundary
} from "vitest";

import {
    maskAiPersonalInformation as maskEmailBoundary
} from "../../../src/utils/ai-privacy.util";

describeEmailBoundary("Adjacent email masking regression", () => {
    itEmailBoundary("masks adjacent emails separated by plus", () => {
        expectEmailBoundary(
            maskEmailBoundary("a@example.com+foo@example.org")
        ).toBe("[EMAIL][EMAIL]");
    });

    itEmailBoundary("masks adjacent emails separated by exclamation", () => {
        expectEmailBoundary(
            maskEmailBoundary("a@example.com!foo@example.org")
        ).toBe("[EMAIL][EMAIL]");
    });

    itEmailBoundary("masks three adjacent emails", () => {
        expectEmailBoundary(
            maskEmailBoundary("a@example.com+b@example.org+c@example.net")
        ).toBe("[EMAIL][EMAIL][EMAIL]");
    });

    itEmailBoundary("preserves unmatched at-sign suffixes", () => {
        expectEmailBoundary(
            maskEmailBoundary("a@example.com@another.org")
        ).toBe("[EMAIL]@another.org");
    });

    itEmailBoundary("preserves long malformed email text", () => {
        const input = "a".repeat(100000) + "@invalid";

        expectEmailBoundary(
            maskEmailBoundary(input)
        ).toBe(input);
    });
});
