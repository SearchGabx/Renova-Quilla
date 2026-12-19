import { endpoint } from "@/lib/server/api";
import { reviewInvoice } from "@/lib/server/milestones";
export const PATCH = endpoint(["admin"], reviewInvoice, true);
