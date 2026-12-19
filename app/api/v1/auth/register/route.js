import { endpoint } from "@/lib/server/api";
import { register } from "@/lib/server/session";
export const POST = endpoint([], register);
