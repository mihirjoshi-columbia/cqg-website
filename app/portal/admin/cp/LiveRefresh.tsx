"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

/**
 * Re-runs the server component every few seconds so the board stays live
 * without a socket. Pauses while the tab is hidden, and skips a tick while the previous refresh is
 * still rendering, so a slow server or connection doesn't pile refreshes up.
 */
export default function LiveRefresh({ seconds }: { seconds: number }) {
    const router = useRouter();
    const [updatedAt, setUpdatedAt] = useState<string | null>(null);
    const [pending, startTransition] = useTransition();
    const pendingRef = useRef(false);
    useEffect(() => {
        pendingRef.current = pending;
    }, [pending]);

    useEffect(() => {
        const tick = () => {
            if (document.visibilityState !== "visible" || pendingRef.current) return;
            startTransition(() => router.refresh());
            setUpdatedAt(new Date().toLocaleTimeString());
        };
        const id = setInterval(tick, seconds * 1000);
        return () => clearInterval(id);
    }, [router, seconds]);

    return (
        <span className="text-ink-faint text-xs font-mono">
            <span className="text-lime-deep">●</span> Live, every {seconds}s
            {updatedAt && <> · updated {updatedAt}</>}
        </span>
    );
}
