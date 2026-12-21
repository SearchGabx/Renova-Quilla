import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  Account,
  Keypair,
  Operation,
  StrKey,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import {
  TESTNET_PASSPHRASE,
  executeDonationWorkflow,
  executeForwardDonationWorkflow,
  executeMilestoneApproveReleaseWorkflow,
  executeMilestoneDisputeWorkflow,
  executeMilestoneEvidenceOnChain,
  getStellarConfig,
  prepareMilestoneEvidenceOnTrustlessWork,
  validateUnsignedXdr,
} from "../lib/server/stellar/index.js";

function randomContractId() {
  return StrKey.encodeContract(randomBytes(32));
}

function makeDummyUnsignedXdr(signerPublicKey, label = "issue12") {
  return new TransactionBuilder(new Account(signerPublicKey, "20"), {
    fee: "100",
    networkPassphrase: TESTNET_PASSPHRASE,
  })
    .addOperation(Operation.manageData({ name: label, value: "testnet" }))
    .setTimeout(300)
    .build()
    .toXDR();
}

function makeTestConfig() {
  const foundation = Keypair.random().publicKey();
  const approver = Keypair.random().publicKey();
  const releaseSigner = Keypair.random().publicKey();
  const disputeResolver = Keypair.random().publicKey();
  const platform = Keypair.random().publicKey();
  return getStellarConfig({
    STELLAR_NETWORK: "TESTNET",
    STELLAR_NETWORK_PASSPHRASE: TESTNET_PASSPHRASE,
    TRUSTLESS_WORK_API_KEY: "tw-issue-12-key",
    FOUNDATION_ADDRESS: foundation,
    APPROVER_ADDRESS: approver,
    RELEASE_SIGNER_ADDRESS: releaseSigner,
    DISPUTE_RESOLVER_ADDRESS: disputeResolver,
    PLATFORM_ADDRESS: platform,
    COP_PER_TEST_TOKEN: "4000",
  });
}

function createIssue12MockDb({ campaign, milestones = [], invoices = [] }) {
  const state = {
    campaign: { ...campaign },
    milestones: new Map(milestones.map((m) => [m.id, { ...m }])),
    invoices: [...invoices],
    receipts: new Map(),
    intents: new Map(),
    audits: [],
  };

  function getRaised() {
    return [...state.receipts.values()]
      .filter(
        (r) =>
          r.campaign_id === state.campaign.id &&
          r.receipt_status === "EscrowFunded",
      )
      .reduce((sum, r) => sum + r.amount_cop, 0);
  }

  function getReleased() {
    return [...state.milestones.values()]
      .filter(
        (m) => m.campaign_id === state.campaign.id && m.status === "Released",
      )
      .reduce((sum, m) => sum + m.amount_cop, 0);
  }

  const db = {
    state,
    getRaised,
    getReleased,
    async query(sql, args = []) {
      if (sql.includes("SELECT * FROM campaigns WHERE id=$1 FOR UPDATE")) {
        return {
          rows: state.campaign.id === args[0] ? [{ ...state.campaign }] : [],
        };
      }
      if (sql.includes("SELECT COALESCE(sum(amount_cop),0) AS total FROM donation_receipts")) {
        const total = [...state.receipts.values()]
          .filter((r) => r.campaign_id === args[0] && r.simulated === args[1])
          .reduce((s, r) => s + r.amount_cop, 0);
        return { rows: [{ total }] };
      }
      if (sql.includes("SELECT raised,released FROM project_balances WHERE id=$1")) {
        return { rows: [{ raised: getRaised(), released: getReleased() }] };
      }
      if (sql.includes("FROM donation_receipts WHERE stellar_tx_hash=$1")) {
        const found = [...state.receipts.values()].find(
          (r) => r.stellar_tx_hash === args[0],
        );
        return { rows: found ? [{ ...found }] : [] };
      }
      if (sql.includes("INSERT INTO donation_receipts")) {
        const id = randomUUID();
        const record = {
          id,
          campaign_id: args[0],
          donor_user_id: args[1],
          amount_cop: args[2],
          donation_channel: args[3],
          receipt_status: args[4],
          encrypted_identity: args[5],
          stellar_tx_hash: args[6] ?? null,
          funding_tx_hash: null,
          simulated: sql.includes(",true)"),
        };
        state.receipts.set(id, record);
        return { rows: [{ ...record }] };
      }
      if (sql.includes("FROM donation_receipts d") && sql.includes("FOR UPDATE OF d")) {
        const r = state.receipts.get(args[0]);
        if (!r) return { rows: [] };
        return {
          rows: [
            {
              ...r,
              campaign_status: state.campaign.status,
              trustless_contract_id: state.campaign.trustless_contract_id,
              escrow_status: state.campaign.escrow_status,
            },
          ],
        };
      }
      if (sql.includes("UPDATE donation_receipts") && sql.includes("funding_tx_hash=$2")) {
        const r = state.receipts.get(args[0]);
        if (
          !r ||
          r.receipt_status !== "ReceivedByFoundation" ||
          r.funding_tx_hash !== null
        ) {
          return { rows: [] };
        }
        r.receipt_status = "EscrowFunded";
        r.funding_tx_hash = args[1];
        return { rows: [{ ...r }] };
      }
      if (sql.includes("FROM invoice_xml WHERE milestone_id=$1")) {
        const docs = state.invoices.filter((d) => d.milestone_id === args[0]);
        return { rows: docs.length ? [docs[docs.length - 1]] : [] };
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
        return {
          rows: found && found.actor_id === args[1] ? [{ ...found }] : [],
        };
      }
      if (sql.includes("SELECT id FROM stellar_intents WHERE tx_hash=$1")) {
        return {
          rows: [...state.intents.values()].filter(
            (i) => i.tx_hash === args[0] && i.id !== args[1],
          ),
        };
      }
      if (sql.includes("FROM stellar_intents") && sql.includes("operation_type='donation_forward'")) {
        const found = [...state.intents.values()].find(
          (i) =>
            i.operation_type === "donation_forward" &&
            i.entity_id === args[0] &&
            i.status === "prepared" &&
            new Date(i.expires_at).getTime() > Date.now(),
        );
        return { rows: found ? [{ ...found }] : [] };
      }
      if (sql.includes("FROM stellar_intents") && sql.includes("entity_type='milestone'")) {
        const found = [...state.intents.values()].find(
          (i) =>
            i.operation_type === args[0] &&
            i.entity_id === args[1] &&
            i.signer_address === args[2] &&
            i.status === "prepared" &&
            new Date(i.expires_at).getTime() > Date.now(),
        );
        return { rows: found ? [{ ...found }] : [] };
      }
      if (sql.includes("FROM stellar_intents") && sql.includes("idempotency_key")) {
        const found = [...state.intents.values()].find(
          (i) =>
            i.operation_type === args[0] &&
            i.actor_id === args[1] &&
            i.entity_id === args[2] &&
            i.status === "prepared" &&
            i.metadata_json?.idempotency_key === args[3] &&
            new Date(i.expires_at).getTime() > Date.now(),
        );
        return { rows: found ? [{ ...found }] : [] };
      }
      if (sql.includes("UPDATE stellar_intents SET status='cancelled'")) {
        state.intents.get(args[0]).status = "cancelled";
        return { rows: [] };
      }
      if (sql.includes("UPDATE stellar_intents SET status='submitted'")) {
        Object.assign(state.intents.get(args[0]), { status: "submitted", tx_hash: args[1] });
        return { rows: [] };
      }
      if (sql.includes("UPDATE stellar_intents SET status='confirmed'")) {
        const target = state.intents.get(args[0]);
        target.status = "confirmed";
        target.tx_hash = args[1];
        target.ledger = args[2];
        return { rows: [] };
      }
      if (sql.includes("UPDATE milestones") && sql.includes("evidence_tx_hash=$2")) {
        const m = state.milestones.get(args[0]);
        m.status = "Submitted";
        m.reason_code = null;
        m.evidence_tx_hash = args[1];
        return { rows: [] };
      }
      if (sql.includes("UPDATE milestones") && sql.includes("approve_tx_hash=$2")) {
        const m = state.milestones.get(args[0]);
        m.status = "Approved";
        m.reason_code = null;
        m.approve_tx_hash = args[1];
        return { rows: [] };
      }
      if (sql.includes("UPDATE milestones") && sql.includes("release_tx_hash=$2")) {
        const m = state.milestones.get(args[0]);
        m.status = "Released";
        m.release_tx_hash = args[1];
        return { rows: [] };
      }
      if (sql.includes("UPDATE milestones") && sql.includes("dispute_tx_hash=$2")) {
        const m = state.milestones.get(args[0]);
        m.status = "Disputed";
        m.dispute_tx_hash = args[1];
        return { rows: [] };
      }
      if (sql.includes("UPDATE milestones") && sql.includes("dispute_resolve_tx_hash=$3")) {
        const m = state.milestones.get(args[3]);
        m.status = args[0];
        m.reason_code = args[1];
        m.dispute_resolution = args[0];
        m.dispute_resolve_tx_hash = args[2];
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

test("both Testnet donation channels require a confirmed campaign escrow", async () => {
  const config = makeTestConfig();
  const campaignId = randomUUID();
  const db = createIssue12MockDb({
    campaign: {
      id: campaignId,
      status: "Active",
      goal_cop: 100000,
      escrow_status: "deployed",
      trustless_contract_id: null,
    },
  });
  const user = { id: randomUUID(), stellar_address: Keypair.random().publicKey() };
  for (const donation_channel of ["DirectToOrg", "ViaFoundation"]) {
    await assert.rejects(
      () => executeDonationWorkflow(db, {
        campaignId,
        config,
        user,
        env: { RENOVA_DEMO: "true" },
        body: {
          action: "prepare",
          donation_channel,
          amount_cop: 2000,
          donor_legal_name: "Donante de prueba",
          donor_id_doc: "12345678",
        },
        encryptFn: () => assert.fail("No se debe cifrar ni preparar un aporte bloqueado"),
        fetchImpl: () => assert.fail("No se debe solicitar una transacción"),
      }),
      { status: 409, message: /escrow confirmado/ },
    );
  }
  assert.equal(db.state.receipts.size, 0);
  assert.equal(db.state.intents.size, 0);
});

test("Issue #12 donations (DirectToOrg & ViaFoundation), bridge exclusion from raised, and double-forward protection", async () => {
  const config = makeTestConfig();
  const donorKey = Keypair.random();
  const contractId = randomContractId();
  const campaignId = randomUUID();

  const donorUser = {
    id: randomUUID(),
    role: "donor",
    stellar_address: donorKey.publicKey(),
  };
  const foundationAdmin = {
    id: randomUUID(),
    role: "admin",
    stellar_address: config.accounts.foundation,
  };
  const wrongAdmin = {
    id: randomUUID(),
    role: "admin",
    stellar_address: config.accounts.approver,
  };

  const db = createIssue12MockDb({
    campaign: {
      id: campaignId,
      status: "Active",
      escrow_status: "deployed",
      goal_cop: 1_000_000,
      trustless_contract_id: contractId,
    },
  });

  const encryptMock = (plain) => Buffer.from(`ENC:${plain}`, "utf8");
  let bridgeTxHash;
  const foundationUrl = `${config.horizonUrl}/accounts/${config.accounts.foundation}`;

  const mockFetch = async (url, opts) => {
    if (url === `${config.trustlessWorkApiUrl}/escrow/multi-release/fund-escrow`) {
      const payload = JSON.parse(opts.body);
      return new Response(
        JSON.stringify({
          unsignedTransaction: makeDummyUnsignedXdr(payload.signer, "fund"),
        }),
        { status: 200 },
      );
    }
    if (url === foundationUrl) {
      return new Response(JSON.stringify({
        sequence: "800",
        balances: [{ asset_code: config.asset.code, asset_issuer: config.asset.issuer, is_authorized: true }],
      }), { status: 200 });
    }
    if (url.startsWith(`${config.horizonUrl}/accounts/`)) {
      return new Response(JSON.stringify({ sequence: "500" }), { status: 200 });
    }
    if (url === config.rpcUrl) {
      const body = JSON.parse(opts.body);
      // Force Horizon fallback for the bridge payment.
      if (body.params?.hash === bridgeTxHash) {
        return new Response(
          JSON.stringify({ result: { status: "NOT_FOUND" } }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: { status: "SUCCESS", ledger: 900100 },
        }),
        { status: 200 },
      );
    }
    if (url.startsWith(`${config.horizonUrl}/transactions/`)) {
      return new Response(
        JSON.stringify({ successful: true, ledger: 900101 }),
        { status: 200 },
      );
    }
    return new Response("Not found", { status: 404 });
  };

  // 1. DirectToOrg donation: prepare -> confirm -> counts immediately in raised
  const directPrep = await executeDonationWorkflow(db, {
    user: donorUser,
    campaignId,
    body: {
      donation_channel: "DirectToOrg",
      amount_cop: 300_000,
      idempotency_key: "direct-1",
    },
    encryptFn: encryptMock,
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(directPrep.status, "prepared");
  assert.equal(db.state.receipts.size, 0);
  assert.equal(db.getRaised(), 0);

  const directTxHash = Buffer.from(TransactionBuilder.fromXDR(directPrep.unsigned_xdr, TESTNET_PASSPHRASE).hash()).toString("hex");
  await assert.rejects(() => executeDonationWorkflow(db, {
    user: donorUser,
    campaignId,
    body: { intent_id: directPrep.intent_id, status: "confirmed", tx_hash: "f".repeat(64) },
    encryptFn: encryptMock,
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  }), /no coincide con el aporte/);
  assert.equal(db.state.receipts.size, 0);
  const directConf = await executeDonationWorkflow(db, {
    user: donorUser,
    campaignId,
    body: {
      intent_id: directPrep.intent_id,
      status: "confirmed",
      tx_hash: directTxHash,
    },
    encryptFn: encryptMock,
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(directConf.receipt_status, "EscrowFunded");
  assert.equal(directConf.counts_toward_raised, true);
  assert.equal(db.getRaised(), 300_000);

  // 2. ViaFoundation donation: prepare (no plaintext PII in intent metadata!) -> confirm -> stays OUT of raised!
  const bridgeDonation = {
    user: donorUser,
    campaignId,
    body: {
      action: "prepare",
      donation_channel: "ViaFoundation",
      amount_cop: 400_000,
      donor_legal_name: "Ana María López",
      donor_id_doc: "CC1045999888",
      idempotency_key: "via-1",
    },
    encryptFn: encryptMock,
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "true" },
  };
  await assert.rejects(() => executeDonationWorkflow(db, {
    ...bridgeDonation,
    fetchImpl: (url, options) => url === foundationUrl
      ? new Response(JSON.stringify({ sequence: "800", balances: [] }), { status: 200 })
      : mockFetch(url, options),
  }), /La cuenta de la fundación debe habilitar/);
  assert.equal(db.state.receipts.size, 1);
  const viaPrep = await executeDonationWorkflow(db, bridgeDonation);
  const storedViaIntent = db.state.intents.get(viaPrep.intent_id);
  const serializedMeta = JSON.stringify(storedViaIntent.metadata_json);
  assert.ok(!serializedMeta.includes("Ana María López"));
  assert.ok(!serializedMeta.includes("CC1045999888"));

  bridgeTxHash = Buffer.from(TransactionBuilder.fromXDR(viaPrep.unsigned_xdr, TESTNET_PASSPHRASE).hash()).toString("hex");
  const viaConf = await executeDonationWorkflow(db, {
    user: donorUser,
    campaignId,
    body: {
      intent_id: viaPrep.intent_id,
      status: "confirmed",
      tx_hash: bridgeTxHash,
    },
    encryptFn: encryptMock,
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(viaConf.receipt_status, "ReceivedByFoundation");
  assert.equal(viaConf.counts_toward_raised, false);
  assert.equal(db.getRaised(), 300_000); // Still excludes 400,000 COP in Foundation bridge!

  // 3. Forward rejects non-Foundation wallet (403)
  await assert.rejects(
    () =>
      executeForwardDonationWorkflow(db, {
        user: wrongAdmin,
        receiptId: viaConf.id,
        body: {},
        config,
        fetchImpl: mockFetch,
        env: { RENOVA_DEMO: "false" },
      }),
    { status: 403 },
  );

  // 4. Forward prepares XDR and deduplicates retry; rejects reusing bridgeTxHash as funding_tx_hash
  const fwdPrep = await executeForwardDonationWorkflow(db, {
    user: foundationAdmin,
    receiptId: viaConf.id,
    body: {},
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  const fwdPrepRetry = await executeForwardDonationWorkflow(db, {
    user: foundationAdmin,
    receiptId: viaConf.id,
    body: {},
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(fwdPrepRetry.intent_id, fwdPrep.intent_id);
  assert.equal(fwdPrepRetry.idempotent, true);

  await assert.rejects(
    () =>
      executeForwardDonationWorkflow(db, {
        user: foundationAdmin,
        receiptId: viaConf.id,
        body: {
          intent_id: fwdPrep.intent_id,
          status: "confirmed",
          tx_hash: bridgeTxHash,
        },
        config,
        fetchImpl: mockFetch,
        env: { RENOVA_DEMO: "false" },
      }),
    { status: 409 },
  );

  // 5. Confirm distinct funding_tx_hash -> EscrowFunded -> NOW sums into raised!
  const fundingTxHash = "3".repeat(64);
  const fwdConf = await executeForwardDonationWorkflow(db, {
    user: foundationAdmin,
    receiptId: viaConf.id,
    body: {
      intent_id: fwdPrep.intent_id,
      status: "confirmed",
      tx_hash: fundingTxHash,
    },
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(fwdConf.receipt_status, "EscrowFunded");
  assert.equal(fwdConf.funding_tx_hash, fundingTxHash);
  assert.equal(db.getRaised(), 700_000);

  // 6. Idempotent confirm retry succeeds without duplicating audit; SECOND forward is blocked (409)!
  const auditsBeforeRetry = db.state.audits.length;
  const fwdConfirmRetry = await executeForwardDonationWorkflow(db, {
    user: foundationAdmin,
    receiptId: viaConf.id,
    body: {
      intent_id: fwdPrep.intent_id,
      status: "confirmed",
      tx_hash: fundingTxHash,
    },
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(fwdConfirmRetry.idempotent, true);
  assert.equal(db.state.audits.length, auditsBeforeRetry);

  await assert.rejects(
    () =>
      executeForwardDonationWorkflow(db, {
        user: foundationAdmin,
        receiptId: viaConf.id,
        body: {},
        config,
        fetchImpl: mockFetch,
        env: { RENOVA_DEMO: "false" },
      }),
    { status: 409 },
  );
});

test("XML sin adjuntos: la organización firma la huella y solo se acepta la versión vigente", async () => {
  const config = makeTestConfig();
  const user = { id: randomUUID(), role: "org", stellar_address: Keypair.random().publicKey() };
  const campaign = { id: randomUUID(), trustless_contract_id: randomContractId() };
  const item = { id: randomUUID(), campaign_id: campaign.id, position: 1, status: "Pending" };
  const invoice = {
    id: randomUUID(),
    milestone_id: item.id,
    sha256_hash: createHash("sha256").update("soporte privado").digest("hex"),
    validation_status: "pending",
  };
  const db = createIssue12MockDb({ campaign, milestones: [item], invoices: [invoice] });
  const options = {
    user, campaign, config, milestoneItem: db.state.milestones.get(item.id),
    fetchImpl: async (url, options) => {
      if (url === config.rpcUrl) return Response.json({ result: { status: "SUCCESS", ledger: 123 } });
      assert.equal(JSON.parse(options.body).newEvidence, invoice.sha256_hash);
      return Response.json({ unsignedTransaction: makeDummyUnsignedXdr(user.stellar_address) });
    },
  };
  const prepared = await executeMilestoneEvidenceOnChain(db, { ...options, invoice });
  const body = { intent_id: prepared.intent_id, tx_hash: validateUnsignedXdr(prepared.unsigned_xdr).txHash };
  assert.equal(options.milestoneItem.status, "Pending");
  const replaced = createIssue12MockDb({
    campaign,
    milestones: [item],
    invoices: [{ ...invoice, id: randomUUID() }],
  });
  replaced.state.intents.set(prepared.intent_id, { ...db.state.intents.get(prepared.intent_id) });
  await assert.rejects(
    executeMilestoneEvidenceOnChain(replaced, {
      ...options, body, milestoneItem: replaced.state.milestones.get(item.id),
    }),
    { status: 409, message: /XML cambió/ },
  );
  const result = await executeMilestoneEvidenceOnChain(db, { ...options, body });
  assert.equal(result.status, "Submitted");
  assert.equal(db.state.intents.get(prepared.intent_id).metadata_json.invoice_id, invoice.id);
});

test("Issue #12 milestone evidence (hash-only), liquidity checks, signing authority, and release retry", async () => {
  const config = makeTestConfig();
  const orgKey = Keypair.random();
  const contractId = randomContractId();
  const campaignId = randomUUID();
  const milestoneId = randomUUID();

  const orgUser = {
    id: randomUUID(),
    role: "org",
    stellar_address: orgKey.publicKey(),
  };
  const approverAdmin = {
    id: randomUUID(),
    role: "admin",
    stellar_address: config.accounts.approver,
  };
  const releaseAdmin = {
    id: randomUUID(),
    role: "admin",
    stellar_address: config.accounts.releaseSigner,
  };

  // Reject non-hash raw content from ever being sent to Trustless Work
  await assert.rejects(
    () =>
      prepareMilestoneEvidenceOnTrustlessWork({
        contractId,
        serviceProviderAddress: orgKey.publicKey(),
        milestoneIndex: 0,
        evidenceHash: "foto-privada-con-nombre-y-cedula.png",
        config,
      }),
    { status: 400 },
  );

  const db = createIssue12MockDb({
    campaign: {
      id: campaignId,
      status: "Active",
      escrow_status: "deployed",
      goal_cop: 1_000_000,
      trustless_contract_id: contractId,
    },
    milestones: [
      {
        id: milestoneId,
        campaign_id: campaignId,
        position: 1,
        title: "Compra de tambores",
        amount_cop: 400_000,
        status: "Pending",
        reason_code: null,
        evidence_tx_hash: null,
        approve_tx_hash: null,
        release_tx_hash: null,
      },
    ],
    invoices: [{ milestone_id: milestoneId, validation_status: "valid" }],
  });

  // Start with only 200,000 COP funded (insufficient for 400,000 COP milestone!)
  db.state.receipts.set("r1", {
    id: "r1",
    campaign_id: campaignId,
    amount_cop: 200_000,
    donation_channel: "DirectToOrg",
    receipt_status: "EscrowFunded",
  });

  let onChainBalanceToken = "50.0000000";
  let capturedEvidencePayload = null;
  const mockFetch = async (url, opts) => {
    if (url === `${config.trustlessWorkApiUrl}/escrow/multi-release/change-milestone-status`) {
      capturedEvidencePayload = JSON.parse(opts.body);
      return new Response(
        JSON.stringify({
          unsignedTransaction: makeDummyUnsignedXdr(orgKey.publicKey(), "evid"),
        }),
        { status: 200 },
      );
    }
    if (url.startsWith(`${config.trustlessWorkApiUrl}/helper/get-escrow-by-contract-ids`)) {
      return new Response(
        JSON.stringify([
          {
            contractId,
            engagementId: campaignId,
            balance: onChainBalanceToken,
            flags: { disputed: false, released: false, resolved: false },
          },
        ]),
        { status: 200 },
      );
    }
    if (url === `${config.trustlessWorkApiUrl}/escrow/multi-release/approve-milestone`) {
      return new Response(
        JSON.stringify({
          unsignedTransaction: makeDummyUnsignedXdr(config.accounts.approver, "appr"),
        }),
        { status: 200 },
      );
    }
    if (url === `${config.trustlessWorkApiUrl}/escrow/multi-release/release-milestone-funds`) {
      return new Response(
        JSON.stringify({
          unsignedTransaction: makeDummyUnsignedXdr(config.accounts.releaseSigner, "rel"),
        }),
        { status: 200 },
      );
    }
    if (url === config.rpcUrl) {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: { status: "SUCCESS", ledger: 910200 },
        }),
        { status: 200 },
      );
    }
    return new Response("Not found", { status: 404 });
  };

  // 1. Submit evidence hash only -> reconcile -> Submitted
  const evidenceHash = createHash("sha256").update("private-bytes").digest("hex");
  const evPrep = await executeMilestoneEvidenceOnChain(db, {
    user: orgUser,
    campaign: db.state.campaign,
    milestoneItem: db.state.milestones.get(milestoneId),
    evidenceFile: { id: randomUUID(), sha256_hash: evidenceHash },
    config,
    fetchImpl: mockFetch,
  });
  assert.equal(capturedEvidencePayload.newEvidence, evidenceHash);
  assert.equal(db.state.milestones.get(milestoneId).status, "Pending");

  const evConf = await executeMilestoneEvidenceOnChain(db, {
    user: orgUser,
    campaign: db.state.campaign,
    milestoneItem: db.state.milestones.get(milestoneId),
    body: {
      intent_id: evPrep.intent_id,
      status: "confirmed",
      tx_hash: validateUnsignedXdr(evPrep.unsigned_xdr).txHash,
    },
    config,
    fetchImpl: mockFetch,
  });
  assert.equal(evConf.status, "Submitted");

  // 2. Insufficient local liquidity -> 409
  await assert.rejects(
    () =>
      executeMilestoneApproveReleaseWorkflow(db, {
        user: approverAdmin,
        campaign: db.state.campaign,
        milestoneItem: db.state.milestones.get(milestoneId),
        config,
        fetchImpl: mockFetch,
        env: { RENOVA_DEMO: "false" },
      }),
    { status: 409 },
  );

  // Add local funds (400,000 COP total), but keep on-chain balance at 50 USDC (< 100 USDC required) -> 409!
  db.state.receipts.set("r2", {
    id: "r2",
    campaign_id: campaignId,
    amount_cop: 200_000,
    donation_channel: "DirectToOrg",
    receipt_status: "EscrowFunded",
  });
  await assert.rejects(
    () =>
      executeMilestoneApproveReleaseWorkflow(db, {
        user: approverAdmin,
        campaign: db.state.campaign,
        milestoneItem: db.state.milestones.get(milestoneId),
        config,
        fetchImpl: mockFetch,
        env: { RENOVA_DEMO: "false" },
      }),
    { status: 409 },
  );

  // Sync on-chain liquidity to 100 USDC (400,000 COP)
  onChainBalanceToken = "100.0000000";

  // 3. Wrong signing authority: releaseSigner cannot approve Submitted milestone (403)
  await assert.rejects(
    () =>
      executeMilestoneApproveReleaseWorkflow(db, {
        user: releaseAdmin,
        campaign: db.state.campaign,
        milestoneItem: db.state.milestones.get(milestoneId),
        config,
        fetchImpl: mockFetch,
        env: { RENOVA_DEMO: "false" },
      }),
    { status: 403 },
  );

  // 4. Approver signs approve-milestone -> Submitted -> Approved
  const apprPrep = await executeMilestoneApproveReleaseWorkflow(db, {
    user: approverAdmin,
    campaign: db.state.campaign,
    milestoneItem: db.state.milestones.get(milestoneId),
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(apprPrep.phase, "approve");
  await assert.rejects(
    executeMilestoneApproveReleaseWorkflow(db, {
      user: approverAdmin,
      campaign: db.state.campaign,
      milestoneItem: db.state.milestones.get(milestoneId),
      body: { intent_id: apprPrep.intent_id, tx_hash: "5".repeat(64) },
      config,
      fetchImpl: mockFetch,
    }),
    { status: 409, message: /firma preparada/ },
  );
  assert.equal(db.state.milestones.get(milestoneId).status, "Submitted");
  const apprConf = await executeMilestoneApproveReleaseWorkflow(db, {
    user: approverAdmin,
    campaign: db.state.campaign,
    milestoneItem: db.state.milestones.get(milestoneId),
    body: {
      intent_id: apprPrep.intent_id,
      status: "confirmed",
      tx_hash: validateUnsignedXdr(apprPrep.unsigned_xdr).txHash,
    },
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(apprConf.status, "Approved");
  assert.equal(apprConf.next_phase, "release");

  // 5. Wrong signing authority: approver cannot release Approved milestone (403)
  await assert.rejects(
    () =>
      executeMilestoneApproveReleaseWorkflow(db, {
        user: approverAdmin,
        campaign: db.state.campaign,
        milestoneItem: db.state.milestones.get(milestoneId),
        config,
        fetchImpl: mockFetch,
        env: { RENOVA_DEMO: "false" },
      }),
    { status: 403 },
  );

  // 6. ReleaseSigner signs release-milestone-funds -> Approved -> Released + idempotent retry
  const relPrep = await executeMilestoneApproveReleaseWorkflow(db, {
    user: releaseAdmin,
    campaign: db.state.campaign,
    milestoneItem: db.state.milestones.get(milestoneId),
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(relPrep.phase, "release");

  const relTxHash = validateUnsignedXdr(relPrep.unsigned_xdr).txHash;
  const pendingRelease = await executeMilestoneApproveReleaseWorkflow(db, {
    user: releaseAdmin,
    campaign: db.state.campaign,
    milestoneItem: db.state.milestones.get(milestoneId),
    body: { intent_id: relPrep.intent_id, tx_hash: relTxHash },
    config,
    fetchImpl: async () => new Response(null, { status: 404 }),
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(pendingRelease.intent_status, "submitted");
  assert.equal(db.state.milestones.get(milestoneId).status, "Approved");
  db.state.intents.get(relPrep.intent_id).expires_at = new Date(0);
  const relConf = await executeMilestoneApproveReleaseWorkflow(db, {
    user: releaseAdmin,
    campaign: db.state.campaign,
    milestoneItem: db.state.milestones.get(milestoneId),
    body: {
      intent_id: relPrep.intent_id,
      status: "confirmed",
      tx_hash: relTxHash,
    },
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(relConf.status, "Released");
  assert.equal(relConf.release_tx_hash, relTxHash);

  const auditsBeforeRelRetry = db.state.audits.length;
  const relRetry = await executeMilestoneApproveReleaseWorkflow(db, {
    user: releaseAdmin,
    campaign: db.state.campaign,
    milestoneItem: db.state.milestones.get(milestoneId),
    body: {
      intent_id: relPrep.intent_id,
      status: "confirmed",
      tx_hash: relTxHash,
    },
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(relRetry.idempotent, true);
  assert.equal(db.state.audits.length, auditsBeforeRelRetry);

  // Attempting a brand new release on an already-Released milestone is blocked (409)
  await assert.rejects(
    () =>
      executeMilestoneApproveReleaseWorkflow(db, {
        user: releaseAdmin,
        campaign: db.state.campaign,
        milestoneItem: db.state.milestones.get(milestoneId),
        config,
        fetchImpl: mockFetch,
        env: { RENOVA_DEMO: "false" },
      }),
    { status: 409 },
  );
});

test("Issue #12 dispute escalation (org) and arbitrator-only resolution (Disputed -> Approved | Rejected)", async () => {
  const config = makeTestConfig();
  const orgKey = Keypair.random();
  const contractId = randomContractId();
  const campaignId = randomUUID();
  const mApproveId = randomUUID();
  const mRejectId = randomUUID();

  const orgUser = {
    id: randomUUID(),
    role: "org",
    stellar_address: orgKey.publicKey(),
  };
  const approverAdmin = {
    id: randomUUID(),
    role: "admin",
    stellar_address: config.accounts.approver,
  };
  const arbiterAdmin = {
    id: randomUUID(),
    role: "admin",
    stellar_address: config.accounts.disputeResolver,
  };

  const db = createIssue12MockDb({
    campaign: {
      id: campaignId,
      status: "Active",
      escrow_status: "deployed",
      goal_cop: 1_000_000,
      trustless_contract_id: contractId,
    },
    milestones: [
      {
        id: mApproveId,
        campaign_id: campaignId,
        position: 1,
        title: "Hito disputado A",
        amount_cop: 400_000,
        status: "Rejected",
        reason_code: "FALTA_SOPORTE",
        dispute_tx_hash: null,
        dispute_resolve_tx_hash: null,
        dispute_resolution: null,
      },
      {
        id: mRejectId,
        campaign_id: campaignId,
        position: 2,
        title: "Hito disputado B",
        amount_cop: 200_000,
        status: "Disputed",
        reason_code: "MONTO_INCONSISTENTE",
        dispute_tx_hash: "8".repeat(64),
        dispute_resolve_tx_hash: null,
        dispute_resolution: null,
      },
    ],
  });

  const mockFetch = async (url) => {
    if (url === `${config.trustlessWorkApiUrl}/escrow/multi-release/dispute-milestone`) {
      return new Response(
        JSON.stringify({
          unsignedTransaction: makeDummyUnsignedXdr(orgKey.publicKey(), "disp"),
        }),
        { status: 200 },
      );
    }
    if (url === `${config.trustlessWorkApiUrl}/escrow/multi-release/resolve-milestone-dispute`) {
      return new Response(
        JSON.stringify({
          unsignedTransaction: makeDummyUnsignedXdr(
            config.accounts.disputeResolver,
            "resdisp",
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
          result: { status: "SUCCESS", ledger: 920500 },
        }),
        { status: 200 },
      );
    }
    return new Response("Not found", { status: 404 });
  };

  // 1. Admin cannot escalate dispute (403)
  await assert.rejects(
    () =>
      executeMilestoneDisputeWorkflow(db, {
        user: approverAdmin,
        campaign: db.state.campaign,
        milestoneItem: db.state.milestones.get(mApproveId),
        orgStellarAddress: orgKey.publicKey(),
        body: {},
        config,
        fetchImpl: mockFetch,
        env: { RENOVA_DEMO: "false" },
      }),
    { status: 403 },
  );

  // 2. Org escalates Rejected -> Disputed
  const dispPrep = await executeMilestoneDisputeWorkflow(db, {
    user: orgUser,
    campaign: db.state.campaign,
    milestoneItem: db.state.milestones.get(mApproveId),
    orgStellarAddress: orgKey.publicKey(),
    body: {},
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  const dispConf = await executeMilestoneDisputeWorkflow(db, {
    user: orgUser,
    campaign: db.state.campaign,
    milestoneItem: db.state.milestones.get(mApproveId),
    orgStellarAddress: orgKey.publicKey(),
    body: {
      intent_id: dispPrep.intent_id,
      status: "confirmed",
      tx_hash: "7".repeat(64),
    },
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(dispConf.status, "Disputed");

  // 3. Approver (non-arbitrator) and Org CANNOT resolve dispute (403)
  await assert.rejects(
    () =>
      executeMilestoneDisputeWorkflow(db, {
        user: approverAdmin,
        campaign: db.state.campaign,
        milestoneItem: db.state.milestones.get(mApproveId),
        orgStellarAddress: orgKey.publicKey(),
        body: { action: "resolve", resolution: "Approved" },
        config,
        fetchImpl: mockFetch,
        env: { RENOVA_DEMO: "false" },
      }),
    { status: 403 },
  );
  await assert.rejects(
    () =>
      executeMilestoneDisputeWorkflow(db, {
        user: orgUser,
        campaign: db.state.campaign,
        milestoneItem: db.state.milestones.get(mApproveId),
        orgStellarAddress: orgKey.publicKey(),
        body: { action: "resolve", resolution: "Approved" },
        config,
        fetchImpl: mockFetch,
        env: { RENOVA_DEMO: "false" },
      }),
    { status: 403 },
  );

  // 4. Arbitrator (DISPUTE_RESOLVER_ADDRESS) resolves Disputed -> Approved
  const resApprPrep = await executeMilestoneDisputeWorkflow(db, {
    user: arbiterAdmin,
    campaign: db.state.campaign,
    milestoneItem: db.state.milestones.get(mApproveId),
    orgStellarAddress: orgKey.publicKey(),
    body: { action: "resolve", resolution: "Approved" },
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(resApprPrep.signer_address, config.accounts.disputeResolver);

  const resApprConf = await executeMilestoneDisputeWorkflow(db, {
    user: arbiterAdmin,
    campaign: db.state.campaign,
    milestoneItem: db.state.milestones.get(mApproveId),
    orgStellarAddress: orgKey.publicKey(),
    body: {
      intent_id: resApprPrep.intent_id,
      status: "confirmed",
      tx_hash: "9".repeat(64),
    },
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(resApprConf.status, "Approved");
  assert.equal(resApprConf.dispute_resolution, "Approved");

  // 5. Arbitrator resolves second disputed milestone -> Rejected with reason_code
  const resRejPrep = await executeMilestoneDisputeWorkflow(db, {
    user: arbiterAdmin,
    campaign: db.state.campaign,
    milestoneItem: db.state.milestones.get(mRejectId),
    orgStellarAddress: orgKey.publicKey(),
    body: {
      action: "resolve",
      resolution: "Rejected",
      reason_code: "SOPORTE_INVALIDO",
    },
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  const resRejConf = await executeMilestoneDisputeWorkflow(db, {
    user: arbiterAdmin,
    campaign: db.state.campaign,
    milestoneItem: db.state.milestones.get(mRejectId),
    orgStellarAddress: orgKey.publicKey(),
    body: {
      intent_id: resRejPrep.intent_id,
      status: "confirmed",
      tx_hash: "a".repeat(64),
    },
    config,
    fetchImpl: mockFetch,
    env: { RENOVA_DEMO: "false" },
  });
  assert.equal(resRejConf.status, "Rejected");
  assert.equal(resRejConf.reason_code, "SOPORTE_INVALIDO");
  assert.equal(resRejConf.dispute_resolution, "Rejected");
});
