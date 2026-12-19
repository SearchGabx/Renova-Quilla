import { endpoint } from "@/lib/server/api";
import { donate } from "@/lib/server/donations";
export const POST = endpoint(["donor"], donate, true);
