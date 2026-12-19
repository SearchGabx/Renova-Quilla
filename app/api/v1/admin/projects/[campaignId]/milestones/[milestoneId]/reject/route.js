import { endpoint } from "@/lib/server/api";
import { reject } from "@/lib/server/milestones";
export const POST = endpoint(["admin"], reject, true);
