export async function confirmSubmission(path, response, post, wait = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms))) {
  let current = response;
  const pending = (r) => [r.status, r.intent_status, r.evidence_intent_status,
    r.resolve_intent_status, r.dispute_intent_status, r.cancel_intent_status].includes("submitted");
  for (let attempt = 0; pending(current); attempt++) {
    if (attempt >= 12 || !current.intent_id || !current.tx_hash) {
      throw new Error("La operación sigue pendiente en Stellar Testnet. Verifica su estado antes de repetirla.");
    }
    await wait(1500);
    current = await post(path, "POST", {
      intent_id: current.intent_id,
      status: "confirmed",
      tx_hash: current.tx_hash,
    });
  }
  return current;
}
