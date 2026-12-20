import { endpoint } from "@/lib/server/api";
import {
  certificateForDisplay,
  receipt,
  receiptForDisplay,
} from "@/lib/server/donations";

const views = {
  comprobante: receiptForDisplay,
  certificado: certificateForDisplay,
};

export const GET = endpoint(["donor", "admin"], (context) =>
  (views[context.query.get("view")] ?? receipt)(context),
);
