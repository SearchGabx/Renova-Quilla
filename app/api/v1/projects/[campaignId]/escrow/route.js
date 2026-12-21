import { endpoint } from "@/lib/server/api";
import { createProject, projectEscrow } from "@/lib/server/projects";
export const GET = endpoint([], projectEscrow);
export const POST = endpoint(["org"], createProject);
