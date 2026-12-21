import { endpoint } from "@/lib/server/api";
import { approveModule } from "@/lib/server/projects";
export const PATCH = endpoint(["admin"], approveModule);
