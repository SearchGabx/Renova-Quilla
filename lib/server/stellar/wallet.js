import { createHash, randomBytes } from "node:crypto";
import {
  Account,
  Keypair,
  Operation,
  StrKey,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { check } from "../db.js";
import { assertNoSecretMaterial } from "./asset.js";
import {
  DEFAULT_CHALLENGE_TTL_SECONDS,
  TESTNET_NETWORK,
  TESTNET_PASSPHRASE,
} from "./config.js";

const SEP53_PREFIX = "Stellar Signed Message:\n";

export function hashSep53Message(message) {
  return createHash("sha256")
    .update(SEP53_PREFIX, "utf8")
    .update(message, "utf8")
    .digest();
}

function decodeSignatureBytes(signature) {
  check(
    typeof signature === "string" && signature.trim().length > 0,
    "Firma inválida.",
    400,
  );
  const trimmed = signature.trim();
  const isHex = /^[0-9a-fA-F]{128}$/.test(trimmed);
  const bytes = Buffer.from(trimmed, isHex ? "hex" : "base64");
  check(
    bytes.length === 64,
    "La firma Ed25519 debe tener exactamente 64 bytes.",
    400,
  );
  return bytes;
}

/**
 * Creates a single-use wallet ownership challenge for Varial Wallet.
 * Supports both Varial/Freighter signTransaction (challenge_xdr) and SEP-53 signMessage (challenge_message).
 */
export function buildWalletChallenge({
  userId,
  stellarAddress,
  ttlSeconds = DEFAULT_CHALLENGE_TTL_SECONDS,
  now = new Date(),
  networkPassphrase = TESTNET_PASSPHRASE,
}) {
  assertNoSecretMaterial(stellarAddress);
  check(
    typeof stellarAddress === "string" &&
      StrKey.isValidEd25519PublicKey(stellarAddress),
    "Dirección pública de Stellar inválida.",
    400,
  );
  check(
    networkPassphrase === TESTNET_PASSPHRASE,
    "Solo se permiten retos de firma en Stellar Testnet.",
    400,
  );

  const issuedAt = new Date(now.getTime());
  const expiresAt = new Date(issuedAt.getTime() + ttlSeconds * 1000);
  const nonce = randomBytes(32).toString("hex");
  const minTime = Math.floor(issuedAt.getTime() / 1000);
  const maxTime = Math.floor(expiresAt.getTime() / 1000);

  const challengeMessage = [
    "Renova · Verificación de propiedad de wallet",
    `Red: ${TESTNET_NETWORK}`,
    `Passphrase: ${networkPassphrase}`,
    `Usuario: ${userId}`,
    `Dirección: ${stellarAddress}`,
    `Nonce: ${nonce}`,
    `Emitido: ${issuedAt.toISOString()}`,
    `Caduca: ${expiresAt.toISOString()}`,
  ].join("\n");

  // Sequence 0 guarantees this ManageData transaction can NEVER be executed on-chain,
  // matching SEP-10 non-executable authentication challenge semantics.
  const challengeTx = new TransactionBuilder(new Account(stellarAddress, "0"), {
    fee: "100",
    networkPassphrase,
    timebounds: { minTime, maxTime },
  })
    .addOperation(
      Operation.manageData({
        name: "renova_wallet_auth",
        value: nonce,
      }),
    )
    .build();

  return {
    stellar_address: stellarAddress,
    network: TESTNET_NETWORK,
    network_passphrase: networkPassphrase,
    nonce,
    challenge_message: challengeMessage,
    challenge_xdr: challengeTx.toXDR(),
    challenge_tx_hash: Buffer.from(challengeTx.hash()).toString("hex"),
    issued_at: issuedAt,
    expires_at: expiresAt,
  };
}

/**
 * Verifies a signed wallet ownership challenge against:
 * - single-use status (rejects replayed or cancelled challenges)
 * - expiration window
 * - Stellar Testnet network passphrase
 * - cryptographic Ed25519 signature by the exact target stellar_address (rejects foreign signatures)
 */
export function verifyWalletChallengeSignature({
  challenge,
  stellarAddress,
  networkPassphrase,
  signature,
  signedXdr,
  now = new Date(),
}) {
  assertNoSecretMaterial({
    stellarAddress,
    networkPassphrase,
    signature,
    signedXdr,
  });

  check(Boolean(challenge), "Reto de firma no encontrado.", 404);
  check(
    challenge.status === "pending",
    "El reto ya fue utilizado, cancelado o expirado.",
    409,
  );

  const expiresAt = new Date(challenge.expires_at);
  check(
    now.getTime() < expiresAt.getTime(),
    "El reto de firma ha caducado. Solicita uno nuevo.",
    409,
  );

  if (networkPassphrase !== undefined) {
    check(
      networkPassphrase === challenge.network_passphrase &&
        networkPassphrase === TESTNET_PASSPHRASE,
      "La red firmada no corresponde a Stellar Testnet.",
      400,
    );
  }

  if (stellarAddress !== undefined) {
    check(
      stellarAddress === challenge.stellar_address,
      "La dirección no coincide con la del reto emitido.",
      400,
    );
  }

  check(
    Boolean(signedXdr) || Boolean(signature),
    "Debes enviar signed_xdr o signature para confirmar la posesión de la wallet.",
    400,
  );

  const keypair = Keypair.fromPublicKey(challenge.stellar_address);

  if (signedXdr) {
    let tx;
    try {
      tx = TransactionBuilder.fromXDR(signedXdr, challenge.network_passphrase);
    } catch {
      check(false, "XDR firmado inválido para Stellar Testnet.", 400);
    }

    const txHashBuffer = Buffer.from(tx.hash());
    const txHashHex = txHashBuffer.toString("hex");
    check(
      txHashHex === challenge.challenge_tx_hash,
      "El XDR firmado no corresponde al reto emitido o usa una red distinta.",
      400,
    );

    const signatures = Array.isArray(tx.signatures) ? tx.signatures : [];
    check(signatures.length > 0, "El XDR no contiene firmas.", 400);

    const valid = signatures.some((decorated) => {
      try {
        const rawSig =
          typeof decorated.signature === "function"
            ? decorated.signature()
            : decorated.signature;
        const sigBytes = rawSig?.value
          ? Buffer.from(rawSig.value)
          : Buffer.from(rawSig);
        return keypair.verify(txHashBuffer, sigBytes);
      } catch {
        return false;
      }
    });
    check(
      valid,
      "La firma no corresponde a la dirección pública indicada.",
      403,
    );

    const signatureHash = createHash("sha256")
      .update("xdr:")
      .update(signedXdr.trim())
      .digest("hex");

    return { mode: "xdr", signatureHash };
  }

  const signatureBytes = decodeSignatureBytes(signature);
  const digest = hashSep53Message(challenge.challenge_message);
  let valid = false;
  try {
    valid = keypair.verify(digest, signatureBytes);
  } catch {
    valid = false;
  }
  check(valid, "La firma no corresponde a la dirección pública indicada.", 403);

  const signatureHash = createHash("sha256")
    .update("sep53:")
    .update(signatureBytes)
    .digest("hex");

  return { mode: "sep53", signatureHash };
}
