"use client";

/*
  Firma no custodial con Varial Wallet (antes Freighter), vía @stellar/varial-sdk.
  La clave nunca sale de la extensión: Renova recibe el XDR firmado, lo envía a Stellar Testnet
  y concilia el hash con el backend (docs/STELLAR_INTEGRATION.md §5 y §8).
*/

export class WalletError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind; // missing | cancelled | account | network | submit | pending
  }
}

const short = (address) => address.slice(0, 4) + "…" + address.slice(-4);

// El SDK se importa al usarlo: solo funciona en el navegador.
const varial = () => import("@stellar/varial-sdk");

export async function signWithVarial({ xdr, networkPassphrase, address }) {
  const api = await varial();
  const connection = await api.isConnected();
  if (connection.error || !connection.isConnected)
    throw new WalletError(
      "missing",
      "No encontramos Varial Wallet. Instala la extensión, ábrela y vuelve a intentar.",
    );

  const access = await api.requestAccess();
  if (access.error || !access.address)
    throw new WalletError(
      "cancelled",
      "No diste acceso a Varial Wallet. No se movió ningún fondo.",
    );
  if (address && access.address !== address)
    throw new WalletError(
      "account",
      `La cuenta activa en Varial (${short(access.address)}) no es la que debe firmar (${short(address)}). Cámbiala y vuelve a intentar.`,
    );

  const network = await api.getNetworkDetails();
  if (network.error || network.networkPassphrase !== networkPassphrase)
    throw new WalletError(
      "network",
      "Varial no está en Stellar Testnet. Cambia la red en la extensión y vuelve a intentar.",
    );

  const signed = await api.signTransaction(xdr, {
    networkPassphrase,
    address: access.address,
  });
  if (signed.error || !signed.signedTxXdr)
    throw new WalletError(
      "cancelled",
      "La firma no se completó en Varial. No se movió ningún fondo.",
    );
  return signed.signedTxXdr;
}

// Hash de la transacción firmada, calculado antes de enviarla: identifica el pago aunque Horizon no responda.
export async function signedTxHash(signedXdr, networkPassphrase) {
  const { TransactionBuilder } = await import("@stellar/stellar-sdk");
  const bytes = TransactionBuilder.fromXDR(signedXdr, networkPassphrase).hash();
  // en el navegador hash() puede ser un Uint8Array sin toString("hex"): se convierte byte a byte
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/*
  Envía el XDR firmado a Horizon Testnet y devuelve el hash.
  - WalletError "submit": Horizon rechazó la transacción; no se movió ningún fondo y la intención se puede cancelar.
  - WalletError "pending" (con .hash): no sabemos si entró al ledger (red caída, tiempo agotado);
    nunca se cancela, se concilia con el hash y el backend decide.
*/
export async function submitToTestnet(horizonUrl, signedXdr, networkPassphrase) {
  const hash = await signedTxHash(signedXdr, networkPassphrase);
  const pending = () => {
    const error = new WalletError(
      "pending",
      "Stellar Testnet no respondió a tiempo. Verificaremos si tu transacción entró.",
    );
    error.hash = hash;
    return error;
  };
  let response;
  try {
    response = await fetch(horizonUrl.replace(/\/$/, "") + "/transactions", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ tx: signedXdr }),
    });
  } catch {
    throw pending();
  }
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data.hash ?? hash;
  const code = data.extras?.result_codes?.transaction;
  // 400 con códigos de resultado es un rechazo definitivo; 5xx o 504 dejan el resultado en duda
  if (response.status === 400 && code)
    throw new WalletError(
      "submit",
      "Stellar Testnet rechazó la transacción (" + code + "). No se movió ningún fondo.",
    );
  throw pending();
}
