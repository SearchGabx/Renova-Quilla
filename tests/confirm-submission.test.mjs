import test from "node:test";
import assert from "node:assert/strict";
import { confirmSubmission } from "../lib/confirm-submission.js";

test("waits for escrow deployment confirmation", async () => {
  let calls = 0;
  const result = await confirmSubmission("/projects", {
    status: "submitted", intent_id: "intent", tx_hash: "hash",
  }, async (path, method, body) => {
    assert.equal(path, "/projects");
    assert.equal(method, "POST");
    assert.deepEqual(body, { intent_id: "intent", status: "confirmed", tx_hash: "hash" });
    return ++calls < 6
      ? { status: "submitted", intent_id: "intent", tx_hash: "hash" }
      : { status: "confirmed", trustless_contract_id: "contract" };
  }, async () => {});
  assert.equal(result.trustless_contract_id, "contract");
  assert.equal(calls, 6);
});

test("stops when confirmation remains pending", async () => {
  const pending = { status: "submitted", intent_id: "intent", tx_hash: "hash" };
  await assert.rejects(confirmSubmission("/projects", pending, async () => pending,
    async () => {}), /sigue pendiente/);
});

test("preserves approved milestone phase information", async () => {
  const approved = { status: "Approved", next_phase: "release" };
  assert.equal(await confirmSubmission("/approve", approved, () => {
    throw new Error("Unexpected request");
  }), approved);
});
