import { endpoint } from "@/lib/server/api";
import { logout } from "@/lib/server/session";
export const POST = endpoint([], logout);
