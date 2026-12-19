import { endpoint } from "@/lib/server/api";
import { auditLog } from "@/lib/server/milestones";
export const GET = endpoint(["admin"], auditLog);
