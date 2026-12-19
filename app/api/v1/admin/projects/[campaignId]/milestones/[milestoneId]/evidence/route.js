import { endpoint } from "@/lib/server/api";
import { evidence } from "@/lib/server/milestones";
export const GET = endpoint(["admin"], evidence);
