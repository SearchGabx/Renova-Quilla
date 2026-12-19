import { endpoint } from "@/lib/server/api";
import { receipt } from "@/lib/server/donations";
export const GET = endpoint(["donor", "admin"], receipt);
