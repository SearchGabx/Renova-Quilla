import { endpoint } from "@/lib/server/api";
import { project } from "@/lib/server/projects";
export const GET = endpoint([], project);
