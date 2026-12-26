import { beforeEach, describe, expect, it } from "vitest";

import {
  deleteAnalysis,
  eraseAll,
  hasAnyData,
  latestAnalysis,
  listAnalyses,
  mergeData,
  replaceData,
  restoreAnalysis,
  saveAnalysis,
  updateAnalysis,
  type SavedMetric,
} from "@/lib/db";

/*
 * Saved-analysis storage and lookup. jsdom has no IndexedDB, so db.ts falls
 * back to its in-memory store; eraseAll resets it between tests.
 */

const metric = (key: string, value: number, score: number): SavedMetric => ({
  key,
  label: key,
  value,
  target: { low: 0, high: 10, margin: 2, unit: "deg" },
  verdict: "in_range",
  score,
});

// Two saves in the same millisecond would tie on createdAt; a tiny gap keeps
// ordering deterministic.
const tick = () => new Promise((r) => setTimeout(r, 2));

beforeEach(async () => {
  await eraseAll();
});

describe("saved analyses", () => {
  it("has no previous when nothing is saved", async () => {
    expect(await latestAnalysis("golf", "swing")).toBeUndefined();
  });

  it("returns the most recent for a sport+variant", async () => {
    await saveAnalysis({
      sport: "golf",
      variant: "swing",
      overall: 7,
      metrics: [metric("tempo", 3, 8)],
    });
    await tick();
    const second = await saveAnalysis({
      sport: "golf",
      variant: "swing",
      overall: 8,
      metrics: [metric("tempo", 3, 9)],
    });
    const latest = await latestAnalysis("golf", "swing");
    expect(latest?.id).toBe(second.id);
    expect(latest?.overall).toBe(8);
  });

  it("replaces a corrected clip and still finds the swing before it", async () => {
    const row = (overall: number) => ({
      sport: "golf",
      variant: "swing",
      overall,
      metrics: [],
    });
    const before = await saveAnalysis(row(5));
    await tick();
    const mine = await saveAnalysis(row(6));
    await tick();
    await saveAnalysis(row(7), mine.id);
    expect(await listAnalyses("golf")).toHaveLength(2);
    expect((await latestAnalysis("golf", "swing"))?.overall).toBe(7);
    expect((await latestAnalysis("golf", "swing", mine.id))?.id).toBe(before.id);
  });

  it("scopes strictly by sport and variant", async () => {
    await saveAnalysis({ sport: "golf", variant: "swing", overall: 7, metrics: [] });
    await saveAnalysis({ sport: "lifting", variant: "squat", overall: 5, metrics: [] });
    await saveAnalysis({ sport: "lifting", variant: "bench", overall: 6, metrics: [] });
    expect((await latestAnalysis("golf", "swing"))?.overall).toBe(7);
    expect((await latestAnalysis("lifting", "squat"))?.overall).toBe(5);
    expect((await latestAnalysis("lifting", "bench"))?.overall).toBe(6);
    expect(await latestAnalysis("golf", "face")).toBeUndefined();
  });

  it("excludes a just-saved row via beforeId (gets the prior one)", async () => {
    const a = await saveAnalysis({ sport: "golf", variant: "swing", overall: 7, metrics: [] });
    await tick();
    const b = await saveAnalysis({ sport: "golf", variant: "swing", overall: 8, metrics: [] });
    expect((await latestAnalysis("golf", "swing", b.id))?.id).toBe(a.id);
  });

  it("lists a sport's analyses newest first, ignoring other sports", async () => {
    await saveAnalysis({ sport: "golf", variant: "swing", overall: 7, metrics: [] });
    await tick();
    await saveAnalysis({ sport: "golf", variant: "swing", overall: 8, metrics: [] });
    await saveAnalysis({ sport: "running", variant: "gait", overall: 6, metrics: [] });
    const list = await listAnalyses("golf");
    expect(list.map((a) => a.overall)).toEqual([8, 7]);
  });

  it("erase everything clears saved analyses", async () => {
    await saveAnalysis({ sport: "golf", variant: "swing", overall: 7, metrics: [] });
    await eraseAll();
    expect(await latestAnalysis("golf", "swing")).toBeUndefined();
  });
});

describe("golfer's details and rough reads", () => {
  const row = { sport: "golf", variant: "swing-dtl", overall: 7, metrics: [] };

  it("keeps the typed details and date when a clip is corrected", async () => {
    const mine = await saveAnalysis(row);
    await updateAnalysis(mine.id, { club: "7 iron", note: "windy", launch: { carryYd: 150 } });
    await tick();
    const again = await saveAnalysis({ ...row, overall: 8, rough: true }, mine.id);
    expect(again).toMatchObject({
      overall: 8,
      rough: true,
      club: "7 iron",
      note: "windy",
      launch: { carryYd: 150 },
      createdAt: mine.createdAt,
    });
  });

  it("never compares against a rough read", async () => {
    const good = await saveAnalysis(row);
    await tick();
    await saveAnalysis({ ...row, rough: true });
    expect((await latestAnalysis("golf", "swing-dtl"))?.id).toBe(good.id);
  });

  it("deletes and restores a row whole", async () => {
    const mine = await saveAnalysis({ ...row, club: "driver" });
    await deleteAnalysis(mine.id);
    expect(await listAnalyses("golf")).toEqual([]);
    await restoreAnalysis(mine);
    expect(await listAnalyses("golf")).toEqual([mine]);
  });

  it("replace keeps history unless the backup brings its own", async () => {
    await saveAnalysis(row);
    expect(await hasAnyData()).toBe(true);
    await replaceData({ fits: [], analyses: [] });
    expect(await listAnalyses()).toHaveLength(1);
    const other = { ...row, id: "imported", createdAt: 5 };
    await mergeData({ fits: [], analyses: [other] });
    expect(await listAnalyses()).toHaveLength(2);
    await replaceData({ fits: [], analyses: [other] });
    expect(await listAnalyses()).toEqual([other]);
  });
});
