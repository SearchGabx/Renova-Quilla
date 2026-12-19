import { endpoint } from "@/lib/server/api";
import { downloadEvidence } from "@/lib/server/milestones";
export const GET = endpoint([], downloadEvidence);
