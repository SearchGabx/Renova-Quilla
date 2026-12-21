import test from "node:test";
import assert from "node:assert/strict";
import { confirmSubmission } from "../lib/confirm-submission.js";

test("waits for domain and transaction submissions to finish", async () => {
  const calls = [];
  const result = await confirmSubmission("/approve", {
    status: "Submitted", intent_status: "submitted", intent_id: "intent", tx_hash: "hash",
  }, async (...args) => {
    calls.push(args);
    return calls.length === 1
      ? { status: "submitted", intent_id: "intent", tx_hash: "hash" }
      : { status: "Approved" };
  }, async () => {});
  assert.equal(result.status, "Approved");
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], ["/approve", "POST", {
    intent_id: "intent", status: "confirmed", tx_hash: "hash",
  }]);
});

test("reports a pending transaction after bounded retries", async () => {
  const pending = { status: "submitted", intent_id: "intent", tx_hash: "hash" };
  let calls = 0;
  await assert.rejects(confirmSubmission("/operation", pending, async () => {
    calls++;
    return pending;
  }, async () => {}), /sigue pendiente/);
  assert.equal(calls, 4);
});

test("leaves completed operations unchanged", async () => {
  const complete = { status: "Released" };
  assert.equal(await confirmSubmission("/operation", complete, () => {
    throw new Error("Unexpected request");
  }), complete);
});
