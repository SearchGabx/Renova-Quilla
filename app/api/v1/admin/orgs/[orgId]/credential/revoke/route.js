import { endpoint } from "@/lib/server/api";
import { revoke } from "@/lib/server/projects";
export const POST = endpoint(["admin"], revoke, true);
