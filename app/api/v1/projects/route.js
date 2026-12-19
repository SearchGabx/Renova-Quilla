import { endpoint } from "@/lib/server/api";
import { createProject } from "@/lib/server/projects";
export const POST = endpoint(["org"], createProject, true);
