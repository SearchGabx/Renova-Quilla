import { endpoint } from "@/lib/server/api";
import { rejectModule } from "@/lib/server/projects";
export const PATCH = endpoint(["admin"], rejectModule);
