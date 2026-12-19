import { endpoint } from "@/lib/server/api";
import { wallet } from "@/lib/server/extras";
export const PATCH = endpoint(["admin", "org", "donor"], wallet, true);
