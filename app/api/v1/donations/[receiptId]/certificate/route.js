import { endpoint } from "@/lib/server/api";
import { certificate } from "@/lib/server/extras";
export const GET = endpoint(["donor", "admin"], certificate);
