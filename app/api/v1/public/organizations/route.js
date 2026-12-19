import { endpoint } from "@/lib/server/api";
import { organizations } from "@/lib/server/projects";
export const GET = endpoint([], organizations);
