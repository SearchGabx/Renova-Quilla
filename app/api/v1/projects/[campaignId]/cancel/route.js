import { endpoint } from "@/lib/server/api";
import { cancel } from "@/lib/server/extras";
export const POST = endpoint(["admin"], cancel, true);
