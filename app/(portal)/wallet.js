"use client";

/*
  Firma no custodial con Varial Wallet (antes Freighter), vía @stellar/varial-sdk.
  La clave nunca sale de la extensión: Renova recibe el XDR firmado, lo envía a Stellar Testnet
  y concilia el hash con el backend (docs/STELLAR_INTEGRATION.md §5).
*/

export class WalletError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind; // missing | cancelled | account | network | submit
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

// Envía el XDR firmado a Horizon Testnet y devuelve el hash de la transacción.
export async function submitToTestnet(horizonUrl, signedXdr) {
  let response;
  try {
    response = await fetch(horizonUrl.replace(/\/$/, "") + "/transactions", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ tx: signedXdr }),
    });
  } catch {
    throw new WalletError(
      "submit",
      "No pudimos conectar con Stellar Testnet. Revisa tu conexión y vuelve a intentar.",
    );
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.hash) {
    const code = data.extras?.result_codes?.transaction;
    throw new WalletError(
      "submit",
      "Stellar Testnet rechazó la transacción" +
        (code ? " (" + code + ")" : "") +
        ". No se movió ningún fondo.",
    );
  }
  return data.hash;
}
