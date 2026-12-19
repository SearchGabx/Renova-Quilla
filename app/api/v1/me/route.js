import { endpoint } from "@/lib/server/api";
export const GET = endpoint(["admin", "org", "donor"], ({ user }) => user);
