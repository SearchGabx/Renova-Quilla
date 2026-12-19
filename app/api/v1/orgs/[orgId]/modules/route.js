import { endpoint } from "@/lib/server/api";
import { modules } from "@/lib/server/projects";
export const GET = endpoint(["org", "admin"], modules);
