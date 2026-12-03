import { requireAdmin } from "@/lib/admin";
import type { CttLiveHostConsole } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";

const notFound = () => new Response("Not found.", { status: 404, headers: { "Cache-Control": "no-store" } });

// Serves a game's uploaded host console page (see 0027_ctt_live_host_console.sql), to admins only.
// It runs as a page of its own at /portal/admin/ctt-live/<game-slug>/console and in the Host console
// tab's frame; its "Open projector" button opens this same URL with #projector in a second window.
export async function GET(_request: Request, { params }: { params: Promise<{ game: string }> }) {
    const { admin } = await requireAdmin();
    const { game: slug } = await params;
    const { data: game } = await admin.from("ctt_live_games").select("id").eq("slug", slug).maybeSingle();
    if (!game) return notFound();
    const { data } = await admin
        .from("ctt_live_host_consoles")
        .select("html")
        .eq("game_id", (game as { id: string }).id)
        .maybeSingle()
        .overrideTypes<Pick<CttLiveHostConsole, "html">, { merge: false }>();
    if (!data) return notFound();
    return new Response(data.html, {
        headers: {
            "Content-Type": "text/html; charset=utf-8",
            // Private to the signed-in admin: never cached by a browser, proxy or CDN.
            "Cache-Control": "private, no-store",
            "X-Robots-Tag": "noindex, nofollow",
            "Referrer-Policy": "no-referrer",
            // Only this site's admin page may frame it.
            "Content-Security-Policy": "frame-ancestors 'self'",
            "X-Frame-Options": "SAMEORIGIN",
        },
    });
}
