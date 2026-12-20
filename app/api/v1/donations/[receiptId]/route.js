import { endpoint } from "@/lib/server/api";
import { receipt, receiptForDisplay } from "@/lib/server/donations";

export const GET = endpoint(["donor", "admin"], (context) =>
  context.query.get("view") === "comprobante" ? receiptForDisplay(context) : receipt(context),
);
