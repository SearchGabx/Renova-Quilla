import { endpoint } from "@/lib/server/api";
import { reviewModule } from "@/lib/server/projects";
export const PATCH = endpoint(["admin"], reviewModule);
