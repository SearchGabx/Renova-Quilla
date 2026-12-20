// Utilidades puras para validar y construir URLs seguras de QR por transacción.
// Garantiza que ningún QR incluya llaves públicas (G...) ni semillas secretas (S...) de Stellar.

const STELLAR_PUBLIC_KEY_RE = /\bG[A-Z2-7]{55}\b/;
const STELLAR_SECRET_SEED_RE = /\bS[A-Z2-7]{55}\b/;
const TX_HASH_RE = /^[0-9a-f]{64}$/i;
const TX_EXPLORER_URL_RE = /^https:\/\/[a-z0-9.-]+\/.*\/tx\/([0-9a-f]{64})$/i;

export const DEFAULT_TX_EXPLORER_BASE =
  "https://stellar.expert/explorer/testnet/tx";

export function containsStellarKey(value) {
  if (typeof value !== "string" || !value) return false;
  return (
    STELLAR_PUBLIC_KEY_RE.test(value) || STELLAR_SECRET_SEED_RE.test(value)
  );
}

/**
 * Resuelve `{ hash, url }` estrictamente para una transacción confirmada (64 hex).
 * Devuelve `null` si el valor es inválido o contiene cualquier llave pública/privada Stellar.
 */
export function resolveSafeTxQr({ href, hash } = {}) {
  const rawHref = typeof href === "string" ? href.trim() : "";
  const rawHash = typeof hash === "string" ? hash.trim() : "";

  if (containsStellarKey(rawHref) || containsStellarKey(rawHash)) {
    return null;
  }

  if (rawHref) {
    const match = TX_EXPLORER_URL_RE.exec(rawHref);
    if (match) {
      return {
        hash: match[1].toLowerCase(),
        url: rawHref,
      };
    }
  }

  if (rawHash && TX_HASH_RE.test(rawHash)) {
    const normalized = rawHash.toLowerCase();
    return {
      hash: normalized,
      url: `${DEFAULT_TX_EXPLORER_BASE}/${normalized}`,
    };
  }

  return null;
}
