import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import {
  Account,
  Address,
  Keypair,
  Operation,
  StrKey,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import {
  TESTNET_PASSPHRASE,
  buildCampaignRefundPlan,
  buildMultiReleaseEscrowPayload,
  executeCancelCampaignEscrow,
  executeCreateProjectEscrow,
  getStellarConfig,
  readProjectEscrowState,
} from "../lib/server/stellar/index.js";

function randomContractId() {
  return StrKey.encodeContract(randomBytes(32));
}

function makeDummyUnsignedXdr(signerPublicKey, label = "escrow") {
  return new TransactionBuilder(new Account(signerPublicKey, "10"), {
    fee: "100",
    networkPassphrase: TESTNET_PASSPHRASE,
  })
    .addOperation(Operation.manageData({ name: label, value: "testnet" }))
    .setTimeout(300)
    .build()
    .toXDR();
}

function makeBadgeSimResponse(isActive, ledger = 800001) {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      result: {
        latestLedger: ledger,
        results: [{ xdr: xdr.ScVal.scvBool(isActive).toXDR("base64") }],
      },
    }),
    { status: 200 },
  );
}

function makeDeployResultMeta(contractId) {
  return xdr.TransactionMeta.v3(new xdr.TransactionMetaV3({
    ext: xdr.ExtensionPoint.v0(),
    txChangesBefore: [],
    operations: [],
    txChangesAfter: [],
    sorobanMeta: new xdr.SorobanTransactionMeta({
      ext: xdr.SorobanTransactionMetaExt.v0(),
      events: [],
      returnValue: Address.fromString(contractId).toScVal(),
      diagnosticEvents: [],
    }),
  })).toXDR("base64");
}

function makeTestConfig() {
  const foundation = Keypair.random().publicKey();
  const approver = Keypair.random().publicKey();
  const releaseSigner = Keypair.random().publicKey();
  const disputeResolver = Keypair.random().publicKey();
  const platform = Keypair.random().publicKey();
  const badgeContractId = randomContractId();

  return getStellarConfig({
    STELLAR_NETWORK: "TESTNET",
    STELLAR_NETWORK_PASSPHRASE: TESTNET_PASSPHRASE,
    RENOVA_BADGE_CONTRACT_ID: badgeContractId,
    TRUSTLESS_WORK_API_KEY: "tw-testnet-key",
    FOUNDATION_ADDRESS: foundation,
    APPROVER_ADDRESS: approver,
    RELEASE_SIGNER_ADDRESS: releaseSigner,
    DISPUTE_RESOLVER_ADDRESS: disputeResolver,
    PLATFORM_ADDRESS: platform,
    COP_PER_TEST_TOKEN: "4000",
  });
}

function createEscrowMockDb({ org, campaigns = [], receipts = [], milestones = [] }) {
  const state = {
    org: { ...org },
    campaigns: new Map(campaigns.map((c) => [c.id, { ...c }])),
    milestones: [...milestones],
    receipts: [...receipts],
    intents: new Map(),
    audits: [],
  };

  const db = {
    state,
    async query(sql, args = []) {
      if (sql.includes("FROM organizations o") && sql.includes("FOR UPDATE")) {
        return { rows: state.org.id === args[0] ? [{ ...state.org }] : [] };
      }
      if (sql.includes("FROM stellar_intents si") && sql.includes("JOIN campaigns c")) {
        const found = [...state.intents.values()].find(
          (si) =>
            si.operation_type === "escrow_deploy" &&
            si.actor_id === args[0] &&
            ["prepared", "submitted", "confirmed"].includes(si.status) &&
            new Date(si.expires_at).getTime() > Date.now() &&
            (args[2] ? si.entity_id === args[2] : si.metadata_json?.idempotency_key === args[1]),
        );
        if (!found) return { rows: [] };
        const camp = state.campaigns.get(found.entity_id);
        return {
          rows: [
            {
              intent_id: found.id,
              campaign_id: found.entity_id,
              unsigned_xdr: found.unsigned_xdr,
              network: found.network,
              network_passphrase: found.network_passphrase,
              signer_address: found.signer_address,
              expires_at: found.expires_at,
              metadata_json: found.metadata_json,
              status: found.status,
              tx_hash: found.tx_hash,
              engagement_id: camp?.engagement_id ?? found.entity_id,
              escrow_status: camp?.escrow_status ?? "pending",
              trustless_contract_id: camp?.trustless_contract_id ?? null,
            },
          ],
        };
      }
      if (sql.includes("INSERT INTO campaigns")) {
        const id = randomUUID();
        const campaign = {
          id,
          org_id: args[0],
          organization: state.org.name ?? "Colectivo Caribe",
          title: args[1],
          category: args[2],
          public_summary: args[3],
          description: args[4],
          goal_cop: args[5],
          status: "Active",
          escrow_status: sql.includes("'pending'") ? "pending" : "deployed",
          engagement_id: null,
          trustless_contract_id: null,
          deploy_tx_hash: null,
          cancel_tx_hash: null,
          refund_policy: null,
          cancelled_at: null,
        };
        state.campaigns.set(id, campaign);
        return { rows: [{ id, escrow_status: campaign.escrow_status }] };
      }
      if (sql.includes("UPDATE campaigns SET engagement_id=$1")) {
        state.campaigns.get(args[0]).engagement_id = args[0];
        return { rows: [] };
      }
      if (sql.includes("INSERT INTO milestones")) {
        state.milestones.push({
          id: randomUUID(),
          campaign_id: args[0],
          position: args[1],
          title: args[2],
          amount_cop: args[3],
          status: "Pending",
          release_tx_hash: null,
          evidence_hash: null,
        });
        return { rows: [] };
      }
      if (sql.includes("SELECT * FROM campaigns WHERE id=$1 AND org_id=$2")) {
        const c = state.campaigns.get(args[0]);
        return { rows: c && c.org_id === args[1] ? [{ ...c }] : [] };
      }
      if (sql.includes("SELECT * FROM campaigns WHERE id=$1 FOR UPDATE")) {
        const c = state.campaigns.get(args[0]);
        return { rows: c ? [{ ...c }] : [] };
      }
      if (sql.includes("SELECT title,amount_cop,status FROM milestones")) {
        return { rows: state.milestones.filter((m) => m.campaign_id === args[0]) };
      }
      if (sql.includes("FROM project_balances pb") && sql.includes("JOIN campaigns c")) {
        const c = state.campaigns.get(args[0]);
        if (!c) return { rows: [] };
        const raised = state.receipts
          .filter((r) => r.campaign_id === c.id && r.receipt_status === "EscrowFunded")
          .reduce((s, r) => s + r.amount_cop, 0);
        const released = state.milestones
          .filter((m) => m.campaign_id === c.id && m.status === "Released")
          .reduce((s, m) => s + m.amount_cop, 0);
        return { rows: [{ ...c, raised, released }] };
      }
      if (sql.includes("SELECT raised, released FROM project_balances WHERE id=$1")) {
        const raised = state.receipts
          .filter((r) => r.campaign_id === args[0] && r.receipt_status === "EscrowFunded")
          .reduce((s, r) => s + r.amount_cop, 0);
        const released = state.milestones
          .filter((m) => m.campaign_id === args[0] && m.status === "Released")
          .reduce((s, m) => s + m.amount_cop, 0);
        return { rows: [{ raised, released }] };
      }
      if (sql.includes("FROM milestones m WHERE campaign_id=$1")) {
        return {
          rows: state.milestones
            .filter((m) => m.campaign_id === args[0])
            .sort((a, b) => a.position - b.position),
        };
      }
      if (sql.includes("pending_foundation_cop")) {
        const pending = state.receipts.filter(
          (r) => r.campaign_id === args[0] && r.receipt_status === "ReceivedByFoundation",
        );
        return {
          rows: [
            {
              pending_foundation_cop: pending.reduce((s, r) => s + r.amount_cop, 0),
              pending_foundation_count: pending.length,
            },
          ],
        };
      }
      if (sql.includes("WHERE d.campaign_id=$1 AND d.receipt_status='EscrowFunded'")) {
        return {
          rows: state.receipts.filter(
            (r) => r.campaign_id === args[0] && r.receipt_status === "EscrowFunded",
          ),
        };
      }
      if (sql.includes("WHERE campaign_id=$1 AND receipt_status='ReceivedByFoundation'")) {
        return {
          rows: state.receipts.filter(
            (r) => r.campaign_id === args[0] && r.receipt_status === "ReceivedByFoundation",
          ),
        };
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
        state.intents.set(record.id, record);
        return { rows: [{ ...record }] };
      }
      if (sql.includes("SELECT * FROM stellar_intents WHERE id=$1")) {
        const found = state.intents.get(args[0]);
        return { rows: found && found.actor_id === args[1] ? [{ ...found }] : [] };
      }
      if (sql.includes("SELECT id FROM stellar_intents WHERE tx_hash=$1")) {
        return {
          rows: [...state.intents.values()].filter(
            (i) => i.tx_hash === args[0] && i.id !== args[1],
          ),
        };
      }
      if (sql.includes("UPDATE stellar_intents SET status='cancelled'")) {
        state.intents.get(args[0]).status = "cancelled";
        return { rows: [] };
      }
      if (sql.includes("UPDATE stellar_intents SET status='confirmed'")) {
        const target = state.intents.get(args[0]);
        target.status = "confirmed";
        target.tx_hash = args[1];
        target.ledger = args[2];
        return { rows: [] };
      }
      if (sql.includes("SET trustless_contract_id=$1, escrow_status='deployed'")) {
        const c = state.campaigns.get(args[2]);
        c.trustless_contract_id = args[0];
        c.escrow_status = "deployed";
        c.deploy_tx_hash = args[1];
        return { rows: [] };
      }
      if (sql.includes("SET status='Cancelled', escrow_status='cancelled', cancel_tx_hash=$2")) {
        const c = state.campaigns.get(args[0]);
        c.status = "Cancelled";
        c.escrow_status = "cancelled";
        c.cancel_tx_hash = args[1];
        c.refund_policy = args[2];
        c.cancelled_at = new Date();
        return { rows: [] };
      }
      if (sql.includes("SET status='Cancelled', escrow_status='cancelled', refund_policy=$2")) {
        const c = state.campaigns.get(args[0]);
        c.status = "Cancelled";
        c.escrow_status = "cancelled";
        c.refund_policy = args[1];
        c.cancelled_at = new Date();
        return { rows: [] };
      }
      if (sql.includes("SET status='Cancelled', escrow_status='cancelled', refund_policy='deploy_cancelled'")) {
        const c = state.campaigns.get(args[0]);
        c.status = "Cancelled";
        c.escrow_status = "cancelled";
        c.refund_policy = "deploy_cancelled";
        c.cancelled_at = new Date();
        return { rows: [] };
      }
      if (sql.includes("INSERT INTO audit_log")) {
        state.audits.push({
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

test("buildMultiReleaseEscrowPayload enforces exact milestone sum, separated roles, and unique engagementId", () => {
  const config = {
    ...makeTestConfig(),
    asset: getStellarConfig({ TEST_ASSET_CODE: "XLM", COP_PER_TEST_TOKEN: "4000" }).asset,
  };
  const orgAddress = Keypair.random().publicKey();
  const campaignId = randomUUID();

  const built = buildMultiReleaseEscrowPayload({
    campaignId,
    title: "Huertas Urbanas",
    description: "Insumos y riego comunitario",
    orgAddress,
    goalCop: 1_000_000,
    milestones: [
      { title: "Semillas y sustrato", amount_cop: 600_000 },
      { title: "Sistema de riego", amount_cop: 400_000 },
    ],
    config,
  });

  assert.equal(built.payload.engagementId, campaignId);
  assert.equal(built.payload.roles.serviceProvider, orgAddress);
  assert.equal(built.payload.roles.approver, config.accounts.approver);
  assert.equal(built.payload.roles.releaseSigner, config.accounts.releaseSigner);
  assert.equal(StrKey.isValidContract(built.payload.trustline.address), true);
  assert.notEqual(
    built.payload.roles.disputeResolver,
    built.payload.roles.platformAddress,
  );
  assert.equal(built.summary.total_token_amount, "250.0000000");
  assert.equal(built.payload.milestones[0].amount, 150);
  assert.equal(built.payload.milestones[1].amount, 100);

  // Sum mismatch rejected with 400
  assert.throws(
    () =>
      buildMultiReleaseEscrowPayload({
        campaignId,
        title: "Huertas",
        description: "Desc",
        orgAddress,
        goalCop: 1_000_000,
        milestones: [{ title: "Único", amount_cop: 900_000 }],
        config,
      }),
    { status: 400 },
  );

  // Overlapping disputeResolver and platformAddress rejected with 503
  const badConfig = {
    ...config,
    accounts: {
      ...config.accounts,
      disputeResolver: config.accounts.platform,
    },
  };
  assert.throws(
    () =>
      buildMultiReleaseEscrowPayload({
        campaignId,
        title: "Huertas",
        description: "Desc",
        orgAddress,
        goalCop: 1_000_000,
        milestones: [{ title: "Único", amount_cop: 1_000_000 }],
        config: badConfig,
      }),
    { status: 503 },
  );
});

test("Issue #9 project deploy: revalidates badge via RPC, blocks on RPC error/revoked, deduplicates late retries, and reconciles escrow", async () => {
  const config = makeTestConfig();
  const orgKey = Keypair.random();
  const orgId = randomUUID();
  const orgUser = {
    id: randomUUID(),
    role: "org",
    org_id: orgId,
    stellar_address: orgKey.publicKey(),
  };

  const projectBody = {
    title: "Biblioteca Itinerante",
    category: "Educación",
    public_summary: "Libros y estanterías móviles para barrios de Barranquilla.",
    goal_cop: 1_000_000,
    milestones: [
      { title: "Compra de libros", amount_cop: 600_000 },
      { title: "Equipamiento móvil", amount_cop: 400_000 },
    ],
    idempotency_key: "biblioteca-v1",
  };

  let twDeployCalls = 0;
  let badgeActiveOnChain = true;
  let rpcDown = false;
  const predictedContractId = randomContractId();
  let lastDeployedEngagementId = null;

  const mockFetch = async (url, opts) => {
    if (url === config.rpcUrl) {
      if (rpcDown) throw new Error("RPC_TIMEOUT");
      const req = JSON.parse(opts.body);
      if (req.method === "simulateTransaction") {
        return makeBadgeSimResponse(badgeActiveOnChain, 810000);
      }
      if (req.method === "getTransaction") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: { status: "SUCCESS", ledger: 810050 },
          }),
          { status: 200 },
        );
      }
    }
    if (url === `${config.trustlessWorkApiUrl}/deployer/multi-release`) {
      twDeployCalls += 1;
      const body = JSON.parse(opts.body);
      lastDeployedEngagementId = body.engagementId;
      return new Response(
        JSON.stringify({
          unsignedTransaction: makeDummyUnsignedXdr(orgKey.publicKey(), "deploy"),
          contractId: predictedContractId,
        }),
        { status: 200 },
      );
    }
    if (url.startsWith(`${config.trustlessWorkApiUrl}/helper/get-escrow-by-contract-ids`)) {
      return new Response(
        JSON.stringify([
          {
            contractId: predictedContractId,
            engagementId: lastDeployedEngagementId,
            title: projectBody.title,
            balance: "0.0000000",
            flags: { disputed: false, released: false, resolved: false },
            milestones: [],
          },
        ]),
        { status: 200 },
      );
    }
    return new Response("Not found", { status: 404 });
  };

  const db = createEscrowMockDb({
    org: {
      id: orgId,
      name: "Colectivo Río",
      credential_status: "Active",
      org_stellar_address: orgKey.publicKey(),
    },
  });

  // 1. RPC down MUST block creation before touching Trustless Work
  rpcDown = true;
  await assert.rejects(
    () =>
      executeCreateProjectEscrow(db, {
        user: orgUser,
        body: projectBody,
        config,
        fetchImpl: mockFetch,
        env: { RENOVA_DEMO: "false" },
      }),
    { status: 503 },
  );
  assert.equal(twDeployCalls, 0);

  // 2. Revoked on-chain (even if local DB still says Active) MUST block creation
  rpcDown = false;
  badgeActiveOnChain = false;
  await assert.rejects(
    () =>
      executeCreateProjectEscrow(db, {
        user: orgUser,
        body: projectBody,
        config,
        fetchImpl: mockFetch,
        env: { RENOVA_DEMO: "false" },
      }),
    { status: 403 },
  );
  assert.equal(twDeployCalls, 0);

  // 3. Active badge on-chain -> deploys unsigned XDR and persists pending campaign
  badgeActiveOnChain = true;
  const firstPrepare = await executeCreateProjectEscrow(db, {
    user: orgUser,
    body: projectBody,
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(firstPrepare.escrow_status, "pending");
  assert.equal(firstPrepare.engagement_id, firstPrepare.campaign_id);
  assert.equal(firstPrepare.predicted_contract_id, predictedContractId);
  assert.equal(firstPrepare.idempotent, false);
  assert.equal(twDeployCalls, 1);

  // 4. Late response / retry with same idempotency_key returns existing intent without calling TW again
  const retryPrepare = await executeCreateProjectEscrow(db, {
    user: orgUser,
    body: projectBody,
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(retryPrepare.campaign_id, firstPrepare.campaign_id);
  assert.equal(retryPrepare.intent_id, firstPrepare.intent_id);
  assert.equal(retryPrepare.idempotent, true);
  assert.equal(twDeployCalls, 1);

  // 5. Reconcile confirmed deploy tx_hash -> marks deployed + contract_id + idempotent retry
  const deployTx = TransactionBuilder.fromXDR(
    firstPrepare.unsigned_xdr,
    config.networkPassphrase,
  );
  const deployTxHash = Buffer.from(deployTx.hash()).toString("hex");
  const confirmed = await executeCreateProjectEscrow(db, {
    user: orgUser,
    body: {
      intent_id: firstPrepare.intent_id,
      status: "confirmed",
      tx_hash: deployTxHash,
    },
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(confirmed.escrow_status, "deployed");
  assert.equal(confirmed.trustless_contract_id, predictedContractId);
  assert.equal(confirmed.deploy_tx_hash, deployTxHash);
  assert.equal(confirmed.idempotent, false);

  const confirmRetry = await executeCreateProjectEscrow(db, {
    user: orgUser,
    body: {
      intent_id: firstPrepare.intent_id,
      status: "confirmed",
      tx_hash: deployTxHash,
    },
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(confirmRetry.idempotent, true);
});

test("activates escrow for an existing campaign and preserves its pending donation", async () => {
  const config = makeTestConfig();
  const wallet = Keypair.random();
  const orgId = randomUUID();
  const campaignId = randomUUID();
  const contractId = randomContractId();
  const user = { id: randomUUID(), role: "org", org_id: orgId };
  const milestones = [{ campaign_id: campaignId, title: "Comprar instrumentos", amount_cop: 100000, status: "Pending" }];
  const receipts = [{
    id: randomUUID(),
    campaign_id: campaignId,
    amount_cop: 2000,
    donation_channel: "ViaFoundation",
    receipt_status: "ReceivedByFoundation",
    simulated: false,
  }];
  const db = createEscrowMockDb({
    org: { id: orgId, credential_status: "Active", org_stellar_address: wallet.publicKey() },
    campaigns: [{
      id: campaignId,
      org_id: orgId,
      title: "Tambores para el barrio",
      category: "Cultura",
      public_summary: "Instrumentos para la escuela comunitaria.",
      description: null,
      goal_cop: 100000,
      status: "Active",
      escrow_status: "deployed",
      trustless_contract_id: null,
      engagement_id: campaignId,
    }],
    milestones,
    receipts,
  });
  let deployCalls = 0;
  let submitCalls = 0;
  let indexed = false;
  const mockFetch = async (url, opts) => {
    if (url === config.rpcUrl) {
      const req = JSON.parse(opts.body);
      if (req.method === "simulateTransaction") return makeBadgeSimResponse(true);
      assert.equal(req.method, "getTransaction");
      return Response.json({
        result: { status: "SUCCESS", ledger: 810050, resultMetaXdr: makeDeployResultMeta(contractId) },
      });
    }
    if (url.endsWith("/deployer/multi-release")) {
      deployCalls += 1;
      const payload = JSON.parse(opts.body);
      assert.equal(payload.engagementId, campaignId);
      assert.equal(payload.signer, wallet.publicKey());
      return Response.json({ unsignedTransaction: makeDummyUnsignedXdr(wallet.publicKey()) });
    }
    if (url.endsWith("/helper/send-transaction")) {
      submitCalls += 1;
      assert.ok(JSON.parse(opts.body).signedXdr);
      return Response.json({ status: "SUCCESS" });
    }
    assert.ok(url.endsWith("contractIds[]=" + contractId));
    return Response.json(indexed ? [{ contractId, engagementId: campaignId, balance: "0" }] : []);
  };
  const args = { user, campaignId, config, fetchImpl: mockFetch, env: { RENOVA_DEMO: "true" } };

  await assert.rejects(
    () => executeCreateProjectEscrow(db, { ...args, campaignId: randomUUID() }),
    { status: 404 },
  );
  const prepared = await executeCreateProjectEscrow(db, args);
  assert.equal(prepared.campaign_id, campaignId);
  assert.equal(prepared.trustless_contract_id, undefined);
  assert.equal((await executeCreateProjectEscrow(db, args)).intent_id, prepared.intent_id);
  assert.equal(deployCalls, 1);

  const tx = TransactionBuilder.fromXDR(prepared.unsigned_xdr, config.networkPassphrase);
  tx.sign(wallet);
  const signedBody = { intent_id: prepared.intent_id, signed_xdr: tx.toXDR() };
  await assert.rejects(
    () => executeCreateProjectEscrow(db, {
      ...args,
      body: { ...signedBody, signed_xdr: makeDummyUnsignedXdr(wallet.publicKey(), "other") },
    }),
    { status: 409 },
  );
  const submitted = await executeCreateProjectEscrow(db, { ...args, body: signedBody });
  assert.equal(submitted.status, "submitted");
  assert.equal(db.state.campaigns.get(campaignId).trustless_contract_id, null);
  const resumed = await executeCreateProjectEscrow(db, args);
  assert.equal(resumed.status, "submitted");
  assert.equal(resumed.intent_id, prepared.intent_id);
  assert.equal(resumed.unsigned_xdr, undefined);

  indexed = true;
  const confirmed = await executeCreateProjectEscrow(db, {
    ...args,
    body: { intent_id: resumed.intent_id, tx_hash: resumed.tx_hash },
  });
  assert.equal(confirmed.trustless_contract_id, contractId);
  assert.equal(confirmed.id, campaignId);
  assert.equal((await executeCreateProjectEscrow(db, args)).trustless_contract_id, contractId);
  assert.equal(db.state.campaigns.size, 1);
  assert.deepEqual(db.state.milestones, milestones);
  assert.deepEqual(db.state.receipts, receipts);
  assert.equal(submitCalls, 1);
});

test("Issue #9 escrow liquidity query and campaign-level cancellation/refund with pending bridge funds", async () => {
  const config = makeTestConfig();
  const orgKey = Keypair.random();
  const donorDirectKey = Keypair.random();
  const adminUser = {
    id: randomUUID(),
    role: "admin",
    stellar_address: config.accounts.approver,
  };
  const campaignId = randomUUID();
  const contractId = randomContractId();

  // Campaign has:
  // - 400,000 COP EscrowFunded via DirectToOrg (100.0000000 USDC)
  // - 200,000 COP EscrowFunded via ViaFoundation (50.0000000 USDC)
  // - 100,000 COP ReceivedByFoundation (NOT in escrow / NOT in raised)
  const db = createEscrowMockDb({
    org: {
      id: randomUUID(),
      name: "Colectivo Caribe",
      credential_status: "Active",
      org_stellar_address: orgKey.publicKey(),
    },
    campaigns: [
      {
        id: campaignId,
        org_id: randomUUID(),
        organization: "Colectivo Caribe",
        title: "Tambores del Barrio",
        category: "Cultura",
        public_summary: "Instrumentos musicales para jóvenes.",
        goal_cop: 1_000_000,
        status: "Active",
        escrow_status: "deployed",
        engagement_id: campaignId,
        trustless_contract_id: contractId,
        deploy_tx_hash: "c".repeat(64),
        cancel_tx_hash: null,
        refund_policy: null,
        cancelled_at: null,
      },
    ],
    receipts: [
      {
        id: randomUUID(),
        campaign_id: campaignId,
        amount_cop: 400_000,
        donation_channel: "DirectToOrg",
        receipt_status: "EscrowFunded",
        donor_stellar_address: donorDirectKey.publicKey(),
      },
      {
        id: randomUUID(),
        campaign_id: campaignId,
        amount_cop: 200_000,
        donation_channel: "ViaFoundation",
        receipt_status: "EscrowFunded",
        donor_stellar_address: null,
      },
      {
        id: "rcpt-bridge-pending",
        campaign_id: campaignId,
        amount_cop: 100_000,
        donation_channel: "ViaFoundation",
        receipt_status: "ReceivedByFoundation",
        donor_stellar_address: null,
      },
    ],
  });

  let escrowDisputed = false;
  let capturedResolveBody = null;
  const mockFetch = async (url, opts) => {
    if (url.startsWith(`${config.trustlessWorkApiUrl}/helper/get-escrow-by-contract-ids`)) {
      return new Response(
        JSON.stringify([
          {
            contractId,
            engagementId: campaignId,
            title: "Tambores del Barrio",
            balance: "150.0000000",
            flags: { disputed: escrowDisputed, released: false, resolved: false },
            milestones: [],
          },
        ]),
        { status: 200 },
      );
    }
    if (url === `${config.trustlessWorkApiUrl}/escrow/multi-release/dispute-escrow`) {
      return new Response(
        JSON.stringify({
          unsignedTransaction: makeDummyUnsignedXdr(config.accounts.approver, "dispute"),
        }),
        { status: 200 },
      );
    }
    if (url === `${config.trustlessWorkApiUrl}/escrow/multi-release/resolve-dispute`) {
      capturedResolveBody = JSON.parse(opts.body);
      return new Response(
        JSON.stringify({
          unsignedTransaction: makeDummyUnsignedXdr(
            config.accounts.disputeResolver,
            "resolve",
          ),
        }),
        { status: 200 },
      );
    }
    if (url === config.rpcUrl) {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: { status: "SUCCESS", ledger: 820999 },
        }),
        { status: 200 },
      );
    }
    return new Response("Not found", { status: 404 });
  };

  // 1. GET /projects/:campaignId/escrow reconciles live balance & separates pending bridge funds
  const escrowView = await readProjectEscrowState(db, {
    campaignId,
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(escrowView.escrow.liquidity.raised_cop, 600_000);
  assert.equal(escrowView.escrow.liquidity.locked_cop, 600_000);
  assert.equal(escrowView.escrow.liquidity.pending_foundation_cop, 100_000);
  assert.equal(escrowView.escrow.on_chain.balance_token, "150.0000000");
  assert.equal(escrowView.escrow.reconciliation.in_sync, true);

  // 2. Step 1 of cancel: prepare campaign-level dispute XDR
  const disputePrep = await executeCancelCampaignEscrow(db, {
    user: adminUser,
    campaignId,
    body: {},
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(disputePrep.phase, "dispute");
  assert.equal(disputePrep.next_phase, "resolve_refund");
  assert.equal(disputePrep.refund_plan.locked_token, "150.0000000");
  assert.equal(disputePrep.refund_plan.pending_foundation_cop, 100_000);

  // Confirm dispute tx on Testnet
  const disputeTxHash = "d".repeat(64);
  const disputeConfirmed = await executeCancelCampaignEscrow(db, {
    user: adminUser,
    campaignId,
    body: {
      intent_id: disputePrep.intent_id,
      status: "confirmed",
      tx_hash: disputeTxHash,
    },
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(disputeConfirmed.status, "Disputed");
  assert.equal(db.state.campaigns.get(campaignId).status, "Active");

  // 3. Step 2 of cancel: prepare resolve_refund XDR signed by disputeResolver
  escrowDisputed = true;
  const resolvePrep = await executeCancelCampaignEscrow(db, {
    user: adminUser,
    campaignId,
    body: {},
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(resolvePrep.phase, "resolve_refund");
  assert.equal(resolvePrep.signer_address, config.accounts.disputeResolver);
  assert.deepEqual(capturedResolveBody.distributions, [
    { address: donorDirectKey.publicKey(), amount: "100.0000000" },
    { address: config.accounts.foundation, amount: "50.0000000" },
  ]);

  // Confirm resolve_refund tx on Testnet -> campaign Cancelled + audit trace
  const cancelTxHash = "e".repeat(64);
  const finalCancelled = await executeCancelCampaignEscrow(db, {
    user: adminUser,
    campaignId,
    body: {
      intent_id: resolvePrep.intent_id,
      status: "confirmed",
      tx_hash: cancelTxHash,
    },
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(finalCancelled.status, "Cancelled");
  assert.equal(finalCancelled.cancel_tx_hash, cancelTxHash);
  assert.equal(
    finalCancelled.refund_policy,
    "refund_executed_and_pending_foundation",
  );
  assert.equal(finalCancelled.pending_foundation_cop, 100_000);
  assert.equal(db.state.campaigns.get(campaignId).status, "Cancelled");

  // Idempotent retry of final confirm
  const cancelRetry = await executeCancelCampaignEscrow(db, {
    user: adminUser,
    campaignId,
    body: {
      intent_id: resolvePrep.intent_id,
      status: "confirmed",
      tx_hash: cancelTxHash,
    },
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(cancelRetry.idempotent, true);

  // 4. Verify refund plan rejects mismatched explicit distribution sum
  assert.throws(
    () =>
      buildCampaignRefundPlan({
        lockedStroops: 1_500_000_000n,
        explicitDistributions: [
          { address: donorDirectKey.publicKey(), amount: "100.0000000" },
        ],
        config,
      }),
    { status: 400 },
  );
});
