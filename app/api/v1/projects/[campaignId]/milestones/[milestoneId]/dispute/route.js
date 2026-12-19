import { endpoint } from "@/lib/server/api";
import { dispute } from "@/lib/server/milestones";
export const POST = endpoint(["org", "admin"], dispute);
