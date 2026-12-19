import {
  copToTokenAmount,
  getStellarConfig,
  verifyStellarSetup,
} from "../lib/server/stellar/index.js";

const config = getStellarConfig();
const report = await verifyStellarSetup(config);
const sample = copToTokenAmount(1_000_000, config.asset, "HALF_UP");

console.log(
  JSON.stringify(
    {
      ...report,
      conversionSample: {
        example: "1,000,000 COP",
        ...sample,
      },
    },
    null,
    2,
  ),
);

if (!report.rpc.ok || !report.trustlessWork.reachable) {
  process.exitCode = 1;
}
