// Keep the original transaction when the network has yet to confirm it.
function isSubmitted(response) {
  return [
    response.status,
    response.intent_status,
    response.evidence_intent_status,
    response.resolve_intent_status,
    response.dispute_intent_status,
    response.cancel_intent_status,
  ].includes("submitted");
}

export async function confirmSubmission(path, response, post, wait = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms))) {
  let current = response;
  for (let attempt = 0; isSubmitted(current); attempt++) {
    if (!current.intent_id || !current.tx_hash) {
      throw new Error("La operación sigue pendiente de confirmación en Stellar Testnet.");
    }
    if (attempt >= 4) {
      throw new Error("La transacción sigue pendiente en Stellar Testnet. Verifica su estado antes de repetir la operación.");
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
