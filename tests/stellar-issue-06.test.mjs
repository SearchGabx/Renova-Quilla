import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import {
  Keypair,
  StrKey,
  xdr,
} from "@stellar/stellar-sdk";
import {
  BADGE_ACTIONS,
  executeCredentialTransition,
  getStellarConfig,
  prepareBadgeTransactionXdr,
  queryBadgeOnTestnet,
  readOrganizationCredential,
} from "../lib/server/stellar/index.js";

function randomContractId() {
  return StrKey.encodeContract(randomBytes(32));
}

function makeSorobanSimResult(returnScVal, latestLedger = 420100) {
  const txData = new xdr.SorobanTransactionData({
    ext: xdr.ExtensionPoint.v0(),
    resources: new xdr.SorobanResources({
      footprint: new xdr.LedgerFootprint({ readOnly: [], readWrite: [] }),
      instructions: 100000,
      diskReadBytes: 0,
      writeBytes: 0,
    }),
    resourceFee: xdr.Int64.fromString("50000"),
  });
  return {
    latestLedger,
    minResourceFee: "50000",
    transactionData: txData.toXDR("base64"),
    results: [
      {
        auth: [],
        xdr: returnScVal.toXDR("base64"),
      },
    ],
  };
}

function createBadgeMockDb({ org, approvedCourses = 3 }) {
  const intents = new Map();
  const audits = [];
  const state = {
    org: { ...org },
    approvedCourses,
  };

  const db = {
    state,
    intents,
    audits,
    async query(sql, args = []) {
      if (sql.includes("FROM organizations o") && sql.includes("FOR UPDATE")) {
        return { rows: state.org.id === args[0] ? [{ ...state.org }] : [] };
      }
      if (sql.includes("FROM module_progress WHERE org_id=$1")) {
        return {
          rows: Array.from({ length: state.approvedCourses }, (_, i) => ({
            id: `mod-${i}`,
          })),
        };
      }
      if (sql.includes("FROM stellar_intents") && sql.includes("status='prepared'")) {
        const match = [...intents.values()].find(
          (i) =>
            i.operation_type === args[0] &&
            i.entity_type === "credential" &&
            i.entity_id === args[1] &&
            i.signer_address === args[2] &&
            i.status === "prepared" &&
            new Date(i.expires_at).getTime() > Date.now(),
        );
        return { rows: match ? [{ ...match }] : [] };
      }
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
        return { rows: [{ ...record }] };
      }
      if (sql.includes("SELECT * FROM stellar_intents WHERE id=$1")) {
        const found = intents.get(args[0]);
        return {
          rows: found && found.actor_id === args[1] ? [{ ...found }] : [],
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
      if (sql.includes("UPDATE stellar_intents SET status='submitted'")) {
        const target = intents.get(args[0]);
        target.status = "submitted";
        target.tx_hash = args[1];
        return { rows: [] };
      }
      if (sql.includes("UPDATE stellar_intents SET status='confirmed'")) {
        const target = intents.get(args[0]);
        target.status = "confirmed";
        target.tx_hash = args[1];
        target.ledger = args[2];
        return { rows: [] };
      }
      if (sql.includes("UPDATE organizations") && sql.includes("credential_tx_hash")) {
        state.org.credential_status = args[0];
        state.org.credential_tx_hash = args[1];
        state.org.credential_contract_id = args[2];
        state.org.credential_updated_at = new Date();
        return { rows: [] };
      }
      if (sql.includes("INSERT INTO audit_log")) {
        audits.push({
          actor_id: args[0],
          entity_type: args[2],
          entity_id: args[3],
          action: args[4],
          metadata: args[5],
        });
        return { rows: [] };
      }
      return { rows: [] };
    },
  };

  return db;
}

test("prepareBadgeTransactionXdr supports init, grant_badge, and revoke_badge with linked wallets", async () => {
  const admin = Keypair.random();
  const org = Keypair.random();
  const contractId = randomContractId();
  const config = getStellarConfig({
    RENOVA_BADGE_CONTRACT_ID: contractId,
    APPROVER_ADDRESS: admin.publicKey(),
  });

  const mockFetch = async (url, opts) => {
    if (url.startsWith(`${config.horizonUrl}/accounts/`)) {
      return new Response(JSON.stringify({ sequence: "1001" }), { status: 200 });
    }
    if (url === config.rpcUrl) {
      const body = JSON.parse(opts.body);
      assert.equal(body.method, "simulateTransaction");
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: makeSorobanSimResult(xdr.ScVal.scvVoid()),
        }),
        { status: 200 },
      );
    }
    return new Response("Not found", { status: 404 });
  };

  const initTx = await prepareBadgeTransactionXdr({
    action: BADGE_ACTIONS.INIT,
    adminAddress: admin.publicKey(),
    config,
    fetchImpl: mockFetch,
  });
  assert.equal(initTx.method, "init");
  assert.equal(initTx.contract_id, contractId);
  assert.equal(initTx.signer_address, admin.publicKey());
  assert.ok(initTx.unsigned_xdr.length > 40);

  const grantTx = await prepareBadgeTransactionXdr({
    action: BADGE_ACTIONS.GRANT,
    adminAddress: admin.publicKey(),
    orgAddress: org.publicKey(),
    config,
    fetchImpl: mockFetch,
  });
  assert.equal(grantTx.method, "grant_badge");
  assert.equal(grantTx.org_address, org.publicKey());

  const revokeTx = await prepareBadgeTransactionXdr({
    action: BADGE_ACTIONS.REVOKE,
    adminAddress: admin.publicKey(),
    orgAddress: org.publicKey(),
    config,
    fetchImpl: mockFetch,
  });
  assert.equal(revokeTx.method, "revoke_badge");

  // Reject secret seed non-custodially
  await assert.rejects(
    () =>
      prepareBadgeTransactionXdr({
        action: BADGE_ACTIONS.GRANT,
        adminAddress: admin.secret(),
        orgAddress: org.publicKey(),
        config,
        fetchImpl: mockFetch,
      }),
    { status: 400 },
  );
});

test("queryBadgeOnTestnet decodes has_active_badge and fails closed when Soroban RPC is down", async () => {
  const org = Keypair.random();
  const contractId = randomContractId();
  const config = getStellarConfig({ RENOVA_BADGE_CONTRACT_ID: contractId });

  const activeRes = await queryBadgeOnTestnet(org.publicKey(), config, {
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: makeSorobanSimResult(xdr.ScVal.scvBool(true), 555001),
        }),
        { status: 200 },
      ),
  });
  assert.equal(activeRes.has_active_badge, true);
  assert.equal(activeRes.status_on_chain, "Active");
  assert.equal(activeRes.latest_ledger, 555001);

  const inactiveRes = await queryBadgeOnTestnet(org.publicKey(), config, {
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: makeSorobanSimResult(xdr.ScVal.scvBool(false), 555002),
        }),
        { status: 200 },
      ),
  });
  assert.equal(inactiveRes.has_active_badge, false);
  assert.equal(inactiveRes.status_on_chain, "Inactive");

  // RPC down (network error) -> 503 fail-closed
  await assert.rejects(
    () =>
      queryBadgeOnTestnet(org.publicKey(), config, {
        fetchImpl: async () => {
          throw new Error("ECONNREFUSED");
        },
      }),
    { status: 503 },
  );

  // RPC HTTP 500 -> 503 fail-closed
  await assert.rejects(
    () =>
      queryBadgeOnTestnet(org.publicKey(), config, {
        fetchImpl: async () => new Response("Internal error", { status: 500 }),
      }),
    { status: 503 },
  );
});

test("Issue #6 credential lifecycle: 3 courses validation, prepare, cancel, reconcile, idempotent retry, RPC outage, and revocation", async () => {
  const adminKey = Keypair.random();
  const orgKey = Keypair.random();
  const contractId = randomContractId();
  const adminUser = {
    id: randomUUID(),
    role: "admin",
    stellar_address: adminKey.publicKey(),
  };
  const orgId = randomUUID();
  const config = getStellarConfig({
    RENOVA_BADGE_CONTRACT_ID: contractId,
    APPROVER_ADDRESS: adminKey.publicKey(),
  });

  // 1. Reject grant when fewer than 3 courses are approved
  const incompleteDb = createBadgeMockDb({
    org: {
      id: orgId,
      credential_status: "None",
      org_stellar_address: orgKey.publicKey(),
    },
    approvedCourses: 2,
  });
  await assert.rejects(
    () =>
      executeCredentialTransition(incompleteDb, {
        user: adminUser,
        orgId,
        targetStatus: "Active",
        body: { action: "prepare" },
        config,
        env: { RENOVA_DEMO: "false" },
      }),
    { status: 409 },
  );

  // 2. Reject grant when admin wallet is not linked
  const fullDb = createBadgeMockDb({
    org: {
      id: orgId,
      credential_status: "None",
      org_stellar_address: orgKey.publicKey(),
    },
    approvedCourses: 3,
  });
  await assert.rejects(
    () =>
      executeCredentialTransition(fullDb, {
        user: { id: adminUser.id, role: "admin", stellar_address: null },
        orgId,
        targetStatus: "Active",
        body: { action: "prepare" },
        config,
        env: { RENOVA_DEMO: "false" },
      }),
    { status: 409 },
  );

  // Stateful mock RPC representing on-chain badge state
  let onChainBadgeActive = false;
  let rpcDown = false;
  const mockFetch = async (url, opts) => {
    if (rpcDown) throw new Error("RPC_UNAVAILABLE");
    if (url.startsWith(`${config.horizonUrl}/accounts/`)) {
      return new Response(JSON.stringify({ sequence: "2000" }), { status: 200 });
    }
    if (url === config.rpcUrl) {
      const payload = JSON.parse(opts.body);
      if (payload.method === "simulateTransaction") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: makeSorobanSimResult(
              xdr.ScVal.scvBool(onChainBadgeActive),
              700100,
            ),
          }),
          { status: 200 },
        );
      }
      if (payload.method === "getTransaction") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: { status: "SUCCESS", ledger: 700105 },
          }),
          { status: 200 },
        );
      }
    }
    return new Response("Not found", { status: 404 });
  };

  // 3. Prepare grant XDR -> local projection MUST remain 'None'
  const preparedGrant = await executeCredentialTransition(fullDb, {
    user: adminUser,
    orgId,
    targetStatus: "Active",
    body: { action: "prepare" },
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(preparedGrant.status, "prepared");
  assert.equal(preparedGrant.method, "grant_badge");
  assert.equal(preparedGrant.idempotent, false);
  assert.equal(fullDb.state.org.credential_status, "None");

  // 4. Retrying prepare returns same intent without duplicating
  const preparedGrantRetry = await executeCredentialTransition(fullDb, {
    user: adminUser,
    orgId,
    targetStatus: "Active",
    body: { action: "prepare" },
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(preparedGrantRetry.intent_id, preparedGrant.intent_id);
  assert.equal(preparedGrantRetry.idempotent, true);
  assert.equal(fullDb.intents.size, 1);

  // 5. Cancel signature -> status remains 'None'
  const cancelledGrant = await executeCredentialTransition(fullDb, {
    user: adminUser,
    orgId,
    targetStatus: "Active",
    body: {
      intent_id: preparedGrant.intent_id,
      status: "cancelled",
      reason: "admin_rejected_in_varial",
    },
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(cancelledGrant.status, "cancelled");
  assert.equal(fullDb.state.org.credential_status, "None");

  // 6. Prepare new grant, simulate RPC outage on confirm -> 503 and NO local mutation
  const grantIntent2 = await executeCredentialTransition(fullDb, {
    user: adminUser,
    orgId,
    targetStatus: "Active",
    body: { action: "prepare" },
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  const grantTxHash = "1".repeat(64);
  onChainBadgeActive = true;
  rpcDown = true;
  await assert.rejects(
    () =>
      executeCredentialTransition(fullDb, {
        user: adminUser,
        orgId,
        targetStatus: "Active",
        body: {
          intent_id: grantIntent2.intent_id,
          status: "confirmed",
          tx_hash: grantTxHash,
        },
        config,
        fetchImpl: mockFetch,
        env: { RENOVA_DEMO: "false" },
      }),
    { status: 503 },
  );
  assert.equal(fullDb.state.org.credential_status, "None");

  // 7. RPC recovers -> reconcile succeeds and updates local projection + audit
  rpcDown = false;
  const confirmedGrant = await executeCredentialTransition(fullDb, {
    user: adminUser,
    orgId,
    targetStatus: "Active",
    body: {
      intent_id: grantIntent2.intent_id,
      status: "confirmed",
      tx_hash: grantTxHash,
    },
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(confirmedGrant.status, "confirmed");
  assert.equal(confirmedGrant.credential_status, "Active");
  assert.equal(confirmedGrant.tx_hash, grantTxHash);
  assert.equal(confirmedGrant.idempotent, false);
  assert.equal(fullDb.state.org.credential_status, "Active");
  assert.equal(fullDb.state.org.credential_tx_hash, grantTxHash);

  const auditCountAfterGrant = fullDb.audits.length;

  // 8. Retry confirm with same (intent_id, tx_hash) -> idempotent without duplicating audit
  const retryGrantConfirm = await executeCredentialTransition(fullDb, {
    user: adminUser,
    orgId,
    targetStatus: "Active",
    body: {
      intent_id: grantIntent2.intent_id,
      status: "confirmed",
      tx_hash: grantTxHash,
    },
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(retryGrantConfirm.idempotent, true);
  assert.equal(fullDb.audits.length, auditCountAfterGrant);

  // 9. GET /orgs/:orgId/credential verifies on-chain Active status
  const credView = await readOrganizationCredential(fullDb.state.org, {
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(credView.has_active_badge, true);
  assert.equal(credView.on_chain_verified, true);
  assert.equal(credView.in_sync, true);

  // 10. Revocation flow: prepare -> confirm -> local projection becomes Revoked
  const revokePrepared = await executeCredentialTransition(fullDb, {
    user: adminUser,
    orgId,
    targetStatus: "Revoked",
    body: { action: "prepare" },
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(revokePrepared.method, "revoke_badge");
  assert.equal(fullDb.state.org.credential_status, "Active");

  onChainBadgeActive = false;
  const revokeTxHash = "2".repeat(64);
  const confirmedRevoke = await executeCredentialTransition(fullDb, {
    user: adminUser,
    orgId,
    targetStatus: "Revoked",
    body: {
      intent_id: revokePrepared.intent_id,
      status: "confirmed",
      tx_hash: revokeTxHash,
    },
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(confirmedRevoke.credential_status, "Revoked");
  assert.equal(confirmedRevoke.tx_hash, revokeTxHash);
  assert.equal(fullDb.state.org.credential_status, "Revoked");
  assert.equal(fullDb.state.org.credential_tx_hash, revokeTxHash);
});
