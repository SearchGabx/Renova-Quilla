import { endpoint } from "@/lib/server/api";
import { projects } from "@/lib/server/projects";
export const GET = endpoint([], projects);
