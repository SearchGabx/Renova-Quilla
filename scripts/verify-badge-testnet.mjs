import { getStellarConfig, queryBadgeOnTestnet } from "../lib/server/stellar/index.js";

const orgAddress = process.argv[2] || process.env.TEST_ORG_ADDRESS;

if (!orgAddress) {
  console.error(
    "Uso: node --env-file-if-exists=.env.local scripts/verify-badge-testnet.mjs <ORG_STELLAR_ADDRESS_G...>",
  );
  process.exit(1);
}

try {
  const config = getStellarConfig();
  const result = await queryBadgeOnTestnet(orgAddress, config);
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error("Error consultando renova_badge en Testnet:", error.message);
  process.exit(1);
}
