import { type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function middleware(request: NextRequest) {
    return await updateSession(request);
}

// /api/ctt-live is skipped: about 160 phones poll it every 2 seconds during the tournament, and its
// handlers verify (and refresh) the session themselves.
export const config = {
    matcher: [
        "/((?!_next/static|api/ctt-live|_next/image|favicon.ico|icon.svg|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
    ],
};
