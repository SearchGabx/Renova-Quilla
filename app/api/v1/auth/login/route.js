import { endpoint } from "@/lib/server/api";
import { login } from "@/lib/server/session";
export const POST = endpoint([], login);
