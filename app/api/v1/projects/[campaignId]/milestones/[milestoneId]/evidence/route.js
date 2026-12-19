import { endpoint } from "@/lib/server/api";
import { submit } from "@/lib/server/milestones";
export const POST = endpoint(["org"], submit, true);
