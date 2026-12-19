import { endpoint } from "@/lib/server/api";
import { organization } from "@/lib/server/projects";
export const GET = endpoint([], organization);
