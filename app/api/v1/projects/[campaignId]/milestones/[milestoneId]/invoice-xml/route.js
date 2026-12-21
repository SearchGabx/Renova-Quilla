import { endpoint } from "@/lib/server/api";
import { invoice, getInvoice } from "@/lib/server/milestones";
export const POST = endpoint(["org"], invoice);
export const GET = endpoint(["org", "admin"], getInvoice);
