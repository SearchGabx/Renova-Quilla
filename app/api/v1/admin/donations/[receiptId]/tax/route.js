import { endpoint } from "@/lib/server/api";
import { validateTax } from "@/lib/server/donations";
export const PATCH = endpoint(["admin"], validateTax);
