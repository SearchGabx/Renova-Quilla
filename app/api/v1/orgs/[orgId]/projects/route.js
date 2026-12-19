import { endpoint } from "@/lib/server/api";
import { ownProjects } from "@/lib/server/projects";
export const GET = endpoint(["org", "admin"], ownProjects);
