import "fake-indexeddb/auto";

import Dexie from "dexie";
import { describe, expect, it } from "vitest";

import { listAnalyses } from "@/lib/db";

/* The v4 upgrade, run against a real v3 database. */

describe("golf swing rows upgrade", () => {
  it("splits old rows by the numbers they hold and leaves the rest", async () => {
    const old = new Dexie("bikefit");
    old.version(3).stores({
      drafts: "id, updatedAt",
      fits: "id, saved, createdAt, updatedAt",
      profile: "id",
      settings: "id",
      tombstones: "id, deletedAt",
      analyses: "id, sport, createdAt",
    });
    const row = (id: string, sport: string, variant: string, keys: string[]) => ({
      id,
      sport,
      variant,
      overall: 7,
      metrics: keys.map((key) => ({ key })),
      createdAt: 1,
    });
    await old.table("analyses").bulkPut([
      row("a", "golf", "swing", ["tempo", "spineChange"]),
      row("b", "golf", "swing", ["tempo", "hipSlide"]),
      row("c", "golf", "swing", ["spineChange", "shoulderTurn"]),
      row("d", "lifting", "swing", ["hipSlide"]),
      { ...row("e", "golf", "swing", []), metrics: undefined },
    ]);
    old.close();

    const after = await listAnalyses();
    expect(Object.fromEntries(after.map((r) => [r.id, r.variant]))).toEqual({
      a: "swing-dtl",
      b: "swing-face",
      c: "swing-both",
      d: "swing",
      e: "swing-dtl",
    });
  });
});
