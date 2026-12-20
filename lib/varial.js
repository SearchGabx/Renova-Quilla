"use client";

const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
const TESTNET_RPC = "https://soroban-testnet.stellar.org";

function rejected(error) {
  const message = error?.message ?? "";
  return /reject|cancel|denied|declin/i.test(message);
}

function walletError(error, fallback) {
  const next = new Error(
    rejected(error)
      ? "Firma cancelada en Varial Wallet."
      : (error?.message ?? fallback),
  );
  next.rejected = rejected(error);
  return next;
}

async function sdk() {
  return import("@stellar/varial-sdk");
}

export async function connectVarial() {
  const { isConnected, requestAccess } = await sdk();
  const connected = await isConnected();
  if (!connected.isConnected) {
    throw new Error(
      "Instala Varial Wallet y conéctala a Stellar Testnet para firmar.",
    );
  }
  const access = await requestAccess();
  if (access.error) throw walletError(access.error, "No fue posible conectar Varial Wallet.");
  return access.address;
}

const short = (address) => address.slice(0, 4) + "…" + address.slice(-4);

// Varial autoriza cada sitio por cuenta: si cambiaste de cuenta en la extensión,
// localhost queda "not connected" y la firma se queda esperando. Antes de firmar
// pedimos acceso si falta y comprobamos que la cuenta activa sea la vinculada.
async function ensureVarialAccount(expected) {
  const { isConnected, isAllowed, requestAccess, getAddress } = await sdk();
  const connected = await isConnected();
  if (!connected.isConnected) {
    throw new Error(
      "Instala Varial Wallet y conéctala a Stellar Testnet para firmar.",
    );
  }
  const allowed = await isAllowed();
  let current = "";
  if (!allowed.isAllowed) {
    const access = await requestAccess();
    if (access.error) {
      throw walletError(access.error, "No fue posible conectar Varial Wallet.");
    }
    current = access.address;
  } else {
    const active = await getAddress();
    current = active.address;
    if (!current) {
      const access = await requestAccess();
      if (access.error) {
        throw walletError(access.error, "No fue posible conectar Varial Wallet.");
      }
      current = access.address;
    }
  }
  if (expected && current && current !== expected) {
    throw new Error(
      "Varial tiene activa la cuenta " +
        short(current) +
        ", pero esta firma corresponde a " +
        short(expected) +
        ". Cambia de cuenta en Varial o vuelve a vincular la wallet.",
    );
  }
}

export async function signTransactionWithVarial(xdr, address) {
  await ensureVarialAccount(address);
  const { signTransaction } = await sdk();
  const result = await signTransaction(xdr, {
    network: "TESTNET",
    networkPassphrase: TESTNET_PASSPHRASE,
    address,
  });
  if (result.error) {
    throw walletError(result.error, "Varial Wallet no pudo firmar la transacción.");
  }
  return result.signedTxXdr;
}

export async function signMessageWithVarial(message, address) {
  await ensureVarialAccount(address);
  const { signMessage } = await sdk();
  const result = await signMessage(message, { address });
  if (result.error) {
    throw walletError(result.error, "Varial Wallet no pudo firmar el mensaje.");
  }
  return result.signedMessage;
}

export async function submitSignedXdr(signedTxXdr) {
  const { TransactionBuilder, rpc } = await import("@stellar/stellar-sdk");
  const server = new rpc.Server(TESTNET_RPC);
  const tx = TransactionBuilder.fromXDR(signedTxXdr, TESTNET_PASSPHRASE);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") {
    throw new Error("Stellar Testnet rechazó la transacción firmada.");
  }
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const current = await server.getTransaction(sent.hash);
    if (current.status === "SUCCESS") return sent.hash;
    if (current.status === "FAILED") {
      throw new Error("La transacción falló en Stellar Testnet.");
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw new Error(
    "La transacción sigue pendiente en Stellar Testnet. Vuelve a intentar la conciliación.",
  );
}

export async function api(path, method, body) {
  const writing = method && method !== "GET";
  const response = await fetch("/api/v1" + path, {
    method: method ?? "GET",
    headers: writing ? { "Content-Type": "application/json" } : undefined,
    body: writing ? JSON.stringify(body ?? {}) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message ?? "Servicio temporalmente no disponible.");
  }
  return data;
}
