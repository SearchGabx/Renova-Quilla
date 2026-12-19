import { endpoint } from "@/lib/server/api";
import { forward } from "@/lib/server/donations";
export const POST = endpoint(["admin"], forward, true);
