import "reflect-metadata";
import { describe, expect, it } from "vitest";
import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  getMetadataArgsStorage
} from "typeorm";

@Entity("test_metadata_probe")
class MetadataProbe {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  name!: string;

  @Column()
  enabled!: boolean;
}

describe("TypeScript and TypeORM compatibility", () => {
  it("executes TypeScript tests", () => {
    const value: number = 42;
    expect(value).toBe(42);
  });

  it("preserves numeric decorator metadata", () => {
    expect(
      Reflect.getMetadata(
        "design:type",
        MetadataProbe.prototype,
        "id"
      )
    ).toBe(Number);
  });

  it("preserves string decorator metadata", () => {
    expect(
      Reflect.getMetadata(
        "design:type",
        MetadataProbe.prototype,
        "name"
      )
    ).toBe(String);
  });

  it("preserves boolean decorator metadata", () => {
    expect(
      Reflect.getMetadata(
        "design:type",
        MetadataProbe.prototype,
        "enabled"
      )
    ).toBe(Boolean);
  });

  it("registers the TypeORM entity", () => {
    const table = getMetadataArgsStorage()
      .tables.find(
        item => item.target === MetadataProbe
      );

    expect(table?.name).toBe(
      "test_metadata_probe"
    );
  });

  it("infers TypeORM column types", () => {
    const columns = getMetadataArgsStorage()
      .columns.filter(
        item => item.target === MetadataProbe
      );

    expect(columns).toHaveLength(3);

    expect(
      columns.find(
        item => item.propertyName === "name"
      )?.options.type
    ).toBe(String);

    expect(
      columns.find(
        item => item.propertyName === "enabled"
      )?.options.type
    ).toBe(Boolean);
  });
});
