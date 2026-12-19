import { endpoint } from "@/lib/server/api";
import { donations } from "@/lib/server/donations";
export const GET = endpoint(["donor", "admin"], donations);
