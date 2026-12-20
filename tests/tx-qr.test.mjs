import assert from "node:assert/strict";
import test from "node:test";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { containsStellarKey, resolveSafeTxQr } from "../lib/tx-qr.js";
import { readOrganizationCredential } from "../lib/server/stellar/badge.js";
import { readProjectEscrowState } from "../lib/server/stellar/escrow.js";

const VALID_TX_HASH = "a".repeat(64);
const VALID_TX_URL = `https://stellar.expert/explorer/testnet/tx/${VALID_TX_HASH}`;

test("resolveSafeTxQr accepts valid tx URL and 64-hex hash without public keys", () => {
  const fromUrl = resolveSafeTxQr({ href: VALID_TX_URL });
  assert.deepEqual(fromUrl, { hash: VALID_TX_HASH, url: VALID_TX_URL });

  const fromHash = resolveSafeTxQr({ hash: VALID_TX_HASH.toUpperCase() });
  assert.deepEqual(fromHash, { hash: VALID_TX_HASH, url: VALID_TX_URL });
});

test("resolveSafeTxQr rejects public keys (G...), secret seeds (S...), and account URLs", () => {
  const kp = Keypair.random();
  const pub = kp.publicKey();
  const sec = kp.secret();

  assert.equal(containsStellarKey(pub), true);
  assert.equal(containsStellarKey(sec), true);
  assert.equal(containsStellarKey(VALID_TX_URL), false);

  // Account URL containing a public key must be rejected
  assert.equal(
    resolveSafeTxQr({
      href: `https://stellar.expert/explorer/testnet/account/${pub}`,
    }),
    null,
  );

  // Tx URL with a public key appended as query param must be rejected
  assert.equal(
    resolveSafeTxQr({ href: `${VALID_TX_URL}?account=${pub}` }),
    null,
  );

  // Passing a public key or secret seed as hash must be rejected
  assert.equal(resolveSafeTxQr({ hash: pub }), null);
  assert.equal(resolveSafeTxQr({ hash: sec }), null);
  assert.equal(resolveSafeTxQr({ href: VALID_TX_URL, hash: pub }), null);
});

test("readOrganizationCredential never exposes Stellar public key (G...)", async () => {
  const kp = Keypair.random();
  const pub = kp.publicKey();

  const view = await readOrganizationCredential(
    {
      id: "org-1",
      credential_status: "Active",
      org_stellar_address: pub,
      credential_tx_hash: VALID_TX_HASH,
      credential_contract_id: "C".padEnd(56, "A"),
    },
    {
      config: {
        badgeContractId: null,
        explorerBaseUrl: "https://stellar.expert/explorer/testnet",
      },
      env: { RENOVA_DEMO: "true" },
    },
  );

  assert.equal(view.wallet_linked, true);
  assert.equal("stellar_address" in view, false);
  assert.equal(containsStellarKey(JSON.stringify(view)), false);
});

test("readProjectEscrowState strips on_chain.roles (G... public keys) from public escrow response", async () => {
  const kp = Keypair.random();
  const pub = kp.publicKey();
  const contractId = StrKey.encodeContract(Buffer.alloc(32, 2));
  const fakeDb = {
    async query(sql) {
      if (sql.includes("FROM project_balances")) {
        return {
          rows: [
            {
              id: "camp-1",
              title: "Proyecto Test",
              goal_cop: 1000000,
              raised: 500000,
              released: 0,
              trustless_contract_id: contractId,
              engagement_id: "eng-1",
              escrow_status: "deployed",
              deploy_tx_hash: VALID_TX_HASH,
              cancel_tx_hash: null,
              refund_policy: null,
              cancelled_at: null,
            },
          ],
        };
      }
      if (sql.includes("FROM milestones")) {
        return { rows: [] };
      }
      if (sql.includes("FROM donation_receipts")) {
        return {
          rows: [{ pending_foundation_cop: 0, pending_foundation_count: 0 }],
        };
      }
      return { rows: [] };
    },
  };

  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    async text() {
      return JSON.stringify({
        contractId,
        engagementId: "eng-1",
        balance: 500,
        roles: {
          approver: pub,
          serviceProvider: pub,
          platformAddress: pub,
          releaseSigner: pub,
          disputeResolver: pub,
          receiver: pub,
        },
        milestones: [],
      });
    },
  });

  const state = await readProjectEscrowState(fakeDb, {
    campaignId: "camp-1",
    config: {
      trustlessWorkApiKeyConfigured: true,
      trustlessWorkApiUrl: "https://dev.api.trustlesswork.com",
      trustlessWorkApiKey: "test-key",
      explorerBaseUrl: "https://stellar.expert/explorer/testnet",
      asset: { copPerToken: 1000 },
    },
    fetchImpl,
    env: {},
  });

  assert.equal("roles" in state.escrow.on_chain, false);
  assert.equal(containsStellarKey(JSON.stringify(state)), false);
});
