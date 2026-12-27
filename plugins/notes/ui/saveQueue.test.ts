import { expect, test } from "vitest";
import { createSaveQueue } from "./saveQueue";

test("a switch waits for the latest edit even when an autosave is pending", async () => {
  const state = { note: { id: 1, body: "old" }, draft: "first" };
  const writes: string[] = [];
  const save = createSaveQueue(() => state, async (body, id) => {
    writes.push(body);
    return { body, id };
  }, saved => { state.note = saved; }, String);
  const first = save();
  await Promise.resolve();
  state.draft = "second";
  const switchNote = save();
  expect(await first).toBe(false);
  expect(await switchNote).toBe(true);
  expect(writes).toEqual(["first", "second"]);
  expect(state.note.body).toBe("second");
});

test("failure preserves the draft and allows retry", async () => {
  const state = { note: { id: 1, body: "" }, draft: "edit" };
  let fail = true;
  const save = createSaveQueue(() => state, async (body, id) => {
    if (fail) throw new Error("write failed");
    return { body, id };
  }, saved => { state.note = saved; }, String);
  await expect(save()).rejects.toThrow("write failed");
  expect(state.draft).toBe("edit");
  expect(state.note.body).toBe("");
  fail = false;
  expect(await save()).toBe(true);
  expect(state.note.body).toBe("edit");
});
