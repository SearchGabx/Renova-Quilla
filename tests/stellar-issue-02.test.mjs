import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  Account,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import {
  DEFAULT_TEST_ASSET,
  TESTNET_PASSPHRASE,
  assertNoSecretMaterial,
  buildWalletChallenge,
  copToStroops,
  copToTokenAmount,
  decimalToStroops,
  getStellarConfig,
  hashSep53Message,
  prepareSigningIntent,
  reconcileSigningIntent,
  stroopsToCop,
  stroopsToDecimal,
  validateSigningAccounts,
  verifyStellarSetup,
  verifyTransactionOnTestnet,
  verifyWalletChallengeSignature,
} from "../lib/server/stellar/index.js";

test("COP/token conversion uses exact BigInt stroops and deterministic rounding", () => {
  const exact = copToTokenAmount(1_000_000, DEFAULT_TEST_ASSET, "HALF_UP");
  assert.equal(exact.asset_code, "USDC");
  assert.equal(exact.decimals, 7);
  assert.equal(exact.stroops, "2500000000");
  assert.equal(exact.token_amount, "250.0000000");
  assert.equal(stroopsToCop(BigInt(exact.stroops), 4000), 1_000_000);

  // Repeating decimals: 1 / 3000 = 0.0003333333..., 2 / 3000 = 0.0006666666...
  assert.equal(stroopsToDecimal(copToStroops(1, 3000, "HALF_UP")), "0.0003333");
  assert.equal(stroopsToDecimal(copToStroops(1, 3000, "CEIL")), "0.0003334");
  assert.equal(stroopsToDecimal(copToStroops(2, 3000, "HALF_UP")), "0.0006667");
  assert.equal(stroopsToDecimal(copToStroops(2, 3000, "FLOOR")), "0.0006666");

  assert.equal(decimalToStroops("2.5"), 25_000_000n);
  assert.equal(decimalToStroops("0.0000001"), 1n);

  assert.throws(() => copToStroops(0, 4000), { status: 400 });
  assert.throws(() => copToStroops(-500, 4000), { status: 400 });
  assert.throws(() => copToStroops(100.5, 4000), { status: 400 });
});

test("Non-custodial guard rejects any Stellar secret seed (S...)", () => {
  const kp = Keypair.random();
  assert.doesNotThrow(() => assertNoSecretMaterial(kp.publicKey()));
  assert.throws(() => assertNoSecretMaterial(kp.secret()), { status: 400 });
  assert.throws(
    () => assertNoSecretMaterial({ nested: { secret: kp.secret() } }),
    { status: 400 },
  );
});

test("Stellar config enforces Testnet and validates signing account separation", () => {
  const foundation = Keypair.random().publicKey();
  const approver = Keypair.random().publicKey();
  const disputeResolver = Keypair.random().publicKey();
  const platform = Keypair.random().publicKey();

  const config = getStellarConfig({
    STELLAR_NETWORK: "TESTNET",
    STELLAR_NETWORK_PASSPHRASE: TESTNET_PASSPHRASE,
    FOUNDATION_ADDRESS: foundation,
    APPROVER_ADDRESS: approver,
    RELEASE_SIGNER_ADDRESS: approver,
    DISPUTE_RESOLVER_ADDRESS: disputeResolver,
    PLATFORM_ADDRESS: platform,
    TRUSTLESS_WORK_API_KEY: "test-key",
  });

  const valid = validateSigningAccounts(config.accounts);
  assert.equal(valid.ok, true);
  assert.equal(valid.warnings.length, 1);

  const invalidOverlap = validateSigningAccounts({
    ...config.accounts,
    disputeResolver: platform,
  });
  assert.equal(invalidOverlap.ok, false);

  assert.throws(
    () =>
      getStellarConfig({
        STELLAR_NETWORK: "PUBLIC",
      }),
    { status: 503 },
  );
  assert.throws(
    () =>
      getStellarConfig({
        STELLAR_NETWORK: "TESTNET",
        STELLAR_NETWORK_PASSPHRASE: Networks.PUBLIC,
      }),
    { status: 503 },
  );
});

test("verifyStellarSetup checks RPC health, Trustless Work API, and Testnet accounts", async () => {
  const foundation = Keypair.random().publicKey();
  const approver = Keypair.random().publicKey();
  const releaseSigner = Keypair.random().publicKey();
  const disputeResolver = Keypair.random().publicKey();
  const platform = Keypair.random().publicKey();

  const config = getStellarConfig({
    FOUNDATION_ADDRESS: foundation,
    APPROVER_ADDRESS: approver,
    RELEASE_SIGNER_ADDRESS: releaseSigner,
    DISPUTE_RESOLVER_ADDRESS: disputeResolver,
    PLATFORM_ADDRESS: platform,
    TRUSTLESS_WORK_API_KEY: "tw-test-key",
  });

  const mockFetch = async (url) => {
    if (url === config.rpcUrl) {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: { status: "healthy", latestLedger: 123456 },
        }),
        { status: 200 },
      );
    }
    if (url === config.trustlessWorkApiUrl) {
      return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
    }
    if (url.startsWith(`${config.horizonUrl}/accounts/`)) {
      return new Response(
        JSON.stringify({
          balances: [
            { asset_type: "native", balance: "10000.0000000" },
            {
              asset_type: "credit_alphanum4",
              asset_code: config.asset.code,
              asset_issuer: config.asset.issuer,
              balance: "500.0000000",
            },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response("Not found", { status: 404 });
  };

  const report = await verifyStellarSetup(config, { fetchImpl: mockFetch });
  assert.equal(report.ok, true);
  assert.equal(report.rpc.latestLedger, 123456);
  assert.equal(report.trustlessWork.ok, true);
  assert.equal(report.accounts.foundation.hasAssetTrustline, true);
});

test("Wallet challenge confirms valid XDR and SEP-53 signatures and rejects foreign, expired, wrong-network, tampered, cancelled, and replayed attempts", () => {
  const owner = Keypair.random();
  const attacker = Keypair.random();
  const now = new Date("2026-12-19T18:00:00.000Z");

  const challenge = {
    id: randomUUID(),
    status: "pending",
    ...buildWalletChallenge({
      userId: randomUUID(),
      stellarAddress: owner.publicKey(),
      ttlSeconds: 300,
      now,
    }),
  };

  // 1. Confirmed XDR signature by rightful owner succeeds
  const tx = TransactionBuilder.fromXDR(
    challenge.challenge_xdr,
    TESTNET_PASSPHRASE,
  );
  tx.sign(owner);
  const confirmedXdr = verifyWalletChallengeSignature({
    challenge,
    stellarAddress: owner.publicKey(),
    networkPassphrase: TESTNET_PASSPHRASE,
    signedXdr: tx.toXDR(),
    now: new Date("2026-12-19T18:01:00.000Z"),
  });
  assert.equal(confirmedXdr.mode, "xdr");
  assert.equal(confirmedXdr.signatureHash.length, 64);

  // 2. Confirmed SEP-53 message signature by rightful owner succeeds
  const sep53Sig = Buffer.from(
    owner.sign(hashSep53Message(challenge.challenge_message)),
  ).toString("base64");
  const confirmedSep53 = verifyWalletChallengeSignature({
    challenge,
    stellarAddress: owner.publicKey(),
    networkPassphrase: TESTNET_PASSPHRASE,
    signature: sep53Sig,
    now: new Date("2026-12-19T18:01:00.000Z"),
  });
  assert.equal(confirmedSep53.mode, "sep53");

  // 3. Foreign signature ("firma ajena") is rejected with 403 (both XDR and SEP-53)
  const foreignTx = TransactionBuilder.fromXDR(
    challenge.challenge_xdr,
    TESTNET_PASSPHRASE,
  );
  foreignTx.sign(attacker);
  assert.throws(
    () =>
      verifyWalletChallengeSignature({
        challenge,
        signedXdr: foreignTx.toXDR(),
        now: new Date("2026-12-19T18:01:00.000Z"),
      }),
    { status: 403 },
  );

  const foreignSep53 = Buffer.from(
    attacker.sign(hashSep53Message(challenge.challenge_message)),
  ).toString("base64");
  assert.throws(
    () =>
      verifyWalletChallengeSignature({
        challenge,
        signature: foreignSep53,
        now: new Date("2026-12-19T18:01:00.000Z"),
      }),
    { status: 403 },
  );

  // 4. Tampered XDR signed by rightful owner is rejected with 400
  const tamperedTx = new TransactionBuilder(
    new Account(owner.publicKey(), "0"),
    { fee: "100", networkPassphrase: TESTNET_PASSPHRASE },
  )
    .addOperation(Operation.manageData({ name: "other", value: "tampered" }))
    .setTimeout(300)
    .build();
  tamperedTx.sign(owner);
  assert.throws(
    () =>
      verifyWalletChallengeSignature({
        challenge,
        signedXdr: tamperedTx.toXDR(),
        now: new Date("2026-12-19T18:01:00.000Z"),
      }),
    { status: 400 },
  );

  // 5. Wrong network passphrase is rejected with 400
  assert.throws(
    () =>
      verifyWalletChallengeSignature({
        challenge,
        networkPassphrase: Networks.PUBLIC,
        signedXdr: tx.toXDR(),
        now: new Date("2026-12-19T18:01:00.000Z"),
      }),
    { status: 400 },
  );

  // 6. Expired challenge is rejected with 409
  assert.throws(
    () =>
      verifyWalletChallengeSignature({
        challenge,
        signedXdr: tx.toXDR(),
        now: new Date("2026-12-19T18:06:00.000Z"),
      }),
    { status: 409 },
  );

  // 7. Replayed (already confirmed) or cancelled challenge is rejected with 409
  assert.throws(
    () =>
      verifyWalletChallengeSignature({
        challenge: { ...challenge, status: "confirmed" },
        signedXdr: tx.toXDR(),
        now: new Date("2026-12-19T18:01:00.000Z"),
      }),
    { status: 409 },
  );
  assert.throws(
    () =>
      verifyWalletChallengeSignature({
        challenge: { ...challenge, status: "cancelled" },
        signedXdr: tx.toXDR(),
        now: new Date("2026-12-19T18:01:00.000Z"),
      }),
    { status: 409 },
  );
});

test("XDR signing intents support cancellation, Testnet hash verification, and idempotent reconciliation", async () => {
  const signer = Keypair.random();
  const user = { id: randomUUID(), role: "donor" };
  const entityId = randomUUID();
  const unsignedXdr = new TransactionBuilder(
    new Account(signer.publicKey(), "1"),
    { fee: "100", networkPassphrase: TESTNET_PASSPHRASE },
  )
    .addOperation(Operation.manageData({ name: "intent", value: "demo" }))
    .setTimeout(300)
    .build()
    .toXDR();

  const intents = new Map();
  const audits = [];
  const mockDb = {
    async query(sql, args = []) {
      if (sql.includes("INSERT INTO stellar_intents")) {
        const record = {
          id: randomUUID(),
          actor_id: args[0],
          operation_type: args[1],
          entity_type: args[2],
          entity_id: args[3],
          signer_address: args[4],
          network: args[5],
          network_passphrase: args[6],
          unsigned_xdr: args[7],
          status: "prepared",
          tx_hash: null,
          ledger: null,
          metadata_json: args[8],
          expires_at: args[9],
        };
        intents.set(record.id, record);
        return { rows: [record] };
      }
      if (sql.includes("INSERT INTO audit_log")) {
        audits.push({ action: args[4], metadata: args[5] });
        return { rows: [] };
      }
      if (sql.includes("SELECT * FROM stellar_intents WHERE id=$1")) {
        const found = intents.get(args[0]);
        return {
          rows: found && found.actor_id === args[1] ? [found] : [],
        };
      }
      if (sql.includes("SELECT id FROM stellar_intents WHERE tx_hash=$1")) {
        const dup = [...intents.values()].filter(
          (i) => i.tx_hash === args[0] && i.id !== args[1],
        );
        return { rows: dup };
      }
      if (sql.includes("UPDATE stellar_intents SET status='cancelled'")) {
        intents.get(args[0]).status = "cancelled";
        return { rows: [] };
      }
      if (sql.includes("UPDATE stellar_intents SET status='confirmed'")) {
        const target = intents.get(args[0]);
        target.status = "confirmed";
        target.tx_hash = args[1];
        target.ledger = args[2];
        return { rows: [] };
      }
      return { rows: [] };
    },
  };

  // Flow A: Cancelled signature
  const cancelledIntent = await prepareSigningIntent(mockDb, {
    user,
    operationType: "donation_direct",
    entityType: "donation",
    entityId,
    signerAddress: signer.publicKey(),
    unsignedXdr,
  });
  const cancelRes = await reconcileSigningIntent(mockDb, {
    user,
    intentId: cancelledIntent.id,
    status: "cancelled",
    reason: "user_rejected_in_varial",
  });
  assert.equal(cancelRes.status, "cancelled");
  assert.equal(cancelRes.idempotent, false);

  const cancelRetry = await reconcileSigningIntent(mockDb, {
    user,
    intentId: cancelledIntent.id,
    status: "cancelled",
  });
  assert.equal(cancelRetry.idempotent, true);

  // Flow B: Confirmed signature reconciled by Testnet tx_hash + idempotent retry
  const confirmedIntent = await prepareSigningIntent(mockDb, {
    user,
    operationType: "donation_direct",
    entityType: "donation",
    entityId,
    signerAddress: signer.publicKey(),
    unsignedXdr,
  });
  const txHash = "a".repeat(64);
  const config = getStellarConfig({});
  const mockFetch = async (url) => {
    if (url === config.rpcUrl) {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: { status: "SUCCESS", ledger: 999888 },
        }),
        { status: 200 },
      );
    }
    return new Response("Not found", { status: 404 });
  };

  const firstConfirm = await reconcileSigningIntent(mockDb, {
    user,
    intentId: confirmedIntent.id,
    status: "confirmed",
    txHash,
    config,
    fetchImpl: mockFetch,
  });
  assert.equal(firstConfirm.status, "confirmed");
  assert.equal(firstConfirm.ledger, 999888);
  assert.equal(firstConfirm.idempotent, false);
  assert.equal(
    firstConfirm.explorer_url,
    `https://stellar.expert/explorer/testnet/tx/${txHash}`,
  );

  // Idempotent retry with same hash
  const retryConfirm = await reconcileSigningIntent(mockDb, {
    user,
    intentId: confirmedIntent.id,
    status: "confirmed",
    txHash,
    config,
    fetchImpl: mockFetch,
  });
  assert.equal(retryConfirm.idempotent, true);

  // Replay of same hash on a DIFFERENT intent is rejected with 409
  const secondIntent = await prepareSigningIntent(mockDb, {
    user,
    operationType: "donation_direct",
    entityType: "donation",
    entityId,
    signerAddress: signer.publicKey(),
    unsignedXdr,
  });
  await assert.rejects(
    () =>
      reconcileSigningIntent(mockDb, {
        user,
        intentId: secondIntent.id,
        status: "confirmed",
        txHash,
        config,
        fetchImpl: mockFetch,
      }),
    { status: 409 },
  );

  // Horizon fallback when Soroban RPC returns NOT_FOUND
  const classicHash = "b".repeat(64);
  const horizonFallback = await verifyTransactionOnTestnet(
    classicHash,
    config,
    {
      fetchImpl: async (url) => {
        if (url === config.rpcUrl) {
          return new Response(
            JSON.stringify({ result: { status: "NOT_FOUND" } }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({ successful: true, ledger: 555111 }),
          { status: 200 },
        );
      },
    },
  );
  assert.equal(horizonFallback.status, "confirmed");
  assert.equal(horizonFallback.source_api, "horizon");
  assert.equal(horizonFallback.ledger, 555111);
  assert.ok(audits.length >= 4);
});
