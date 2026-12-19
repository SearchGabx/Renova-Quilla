import { endpoint } from "@/lib/server/api";
import { wallet, walletChallenge } from "@/lib/server/extras";

export const POST = endpoint(["admin", "org", "donor"], walletChallenge);
export const PATCH = endpoint(["admin", "org", "donor"], wallet);
