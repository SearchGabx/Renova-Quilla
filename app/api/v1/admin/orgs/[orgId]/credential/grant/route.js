import { endpoint } from "@/lib/server/api";
import { grant } from "@/lib/server/projects";
export const POST = endpoint(["admin"], grant, true);
