import { endpoint } from "@/lib/server/api";
import { completeModule } from "@/lib/server/projects";
export const POST = endpoint(["org"], completeModule);
