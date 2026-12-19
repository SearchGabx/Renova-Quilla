import { endpoint } from "@/lib/server/api";
import { projectEscrow } from "@/lib/server/projects";
export const GET = endpoint([], projectEscrow);
