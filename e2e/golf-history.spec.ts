import { expect, test, type Page } from "@playwright/test";

/*
 * Swing history, on rows written straight into the real IndexedDB the app
 * opened: list, edit, delete and undo.
 */

async function seed(page: Page) {
  await page.goto("/golf/progress");
  await expect(
    page.getByRole("heading", { name: "No saved swings yet" }),
  ).toBeVisible();
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("bikefit");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const tx = db.transaction("analyses", "readwrite");
    for (const [i, value] of [2.6, 3.0].entries()) {
      tx.objectStore("analyses").put({
        id: `seed-${i}`,
        sport: "golf",
        variant: "swing-dtl",
        overall: 6 + i,
        createdAt: Date.UTC(2026, 5, 1 + i, 12),
        metrics: [
          {
            key: "tempo",
            label: "Tempo",
            value,
            target: { low: 2.5, high: 3.5, margin: 0.5, unit: "ratio" },
            verdict: "in_range",
            score: 9,
          },
        ],
      });
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
  await page.reload();
}

test("swing history lists, edits, deletes and undoes", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  await seed(page);

  await expect(
    page.getByRole("heading", { level: 1, name: "Your swings" }),
  ).toBeVisible();
  await expect(
    page.getByRole("img", { name: "Tempo over 2 swings: from 2.6:1 to 3.0:1" }),
  ).toBeVisible();

  await page.getByRole("button", { name: /^Edit details/ }).first().click();
  await page.getByRole("textbox", { name: "Club", exact: true }).fill("7 iron");
  await page.getByRole("textbox", { name: "Club speed (mph)" }).fill("80");
  await page.getByRole("textbox", { name: "Ball speed (mph)" }).fill("108");
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByText("1.35")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Club: 7 iron")).toBeVisible();

  await page.getByRole("button", { name: /^Delete swing from/ }).first().click();
  await page.getByRole("button", { name: "Delete swing", exact: true }).click();
  await expect(page.getByText("Club: 7 iron")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Club: 7 iron")).toBeVisible();
  expect(errors).toEqual([]);
});

test("swing history is golf only", async ({ page }) => {
  const res = await page.goto("/running/progress");
  expect(res?.status()).toBe(404);
});
