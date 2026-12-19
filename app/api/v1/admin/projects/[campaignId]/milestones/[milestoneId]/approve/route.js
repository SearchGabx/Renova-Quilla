import { endpoint } from "@/lib/server/api";
import { approve } from "@/lib/server/milestones";
export const POST = endpoint(["admin"], approve, true);
