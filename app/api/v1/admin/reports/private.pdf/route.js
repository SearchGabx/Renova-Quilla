import { endpoint } from "@/lib/server/api";
import { privateReport } from "@/lib/server/extras";
export const GET = endpoint(["admin"], privateReport);
