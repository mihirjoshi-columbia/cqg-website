"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Polls a JSON endpoint every `ms` (default 2s) and at once when the tab becomes visible again.
// Pauses while the tab is hidden, so phones in pockets don't keep polling. A poll never starts while
// the previous one is still waiting, so a slow connection doesn't pile requests up.
export function usePoll<T>(url: string, initial: T, ms = 2000) {
    const [data, setData] = useState<T>(initial);
    const [error, setError] = useState(false);
    const [receivedAt, setReceivedAt] = useState(() => Date.now());
    const inFlight = useRef(false);

    const refresh = useCallback(async () => {
        if (inFlight.current) return;
        inFlight.current = true;
        try {
            const res = await fetch(url, { cache: "no-store" });
            if (!res.ok && res.status >= 500) throw new Error(String(res.status));
            setData(await res.json());
            setError(false);
            setReceivedAt(Date.now());
        } catch {
            setError(true);
        } finally {
            inFlight.current = false;
        }
    }, [url]);

    useEffect(() => {
        let id: ReturnType<typeof setTimeout>;
        let stopped = false;
        const tick = async () => {
            if (document.visibilityState === "visible") await refresh();
            if (!stopped) id = setTimeout(tick, ms);
        };
        id = setTimeout(tick, ms);
        const onVisible = () => {
            if (document.visibilityState === "visible") refresh();
        };
        document.addEventListener("visibilitychange", onVisible);
        return () => {
            stopped = true;
            clearTimeout(id);
            document.removeEventListener("visibilitychange", onVisible);
        };
    }, [ms, refresh]);

    return { data, error, receivedAt, refresh };
}

// Re-renders every `ms` so elapsed timers tick between polls.
export function useNow(ms = 1000) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const id = setInterval(() => setNow(Date.now()), ms);
        return () => clearInterval(id);
    }, [ms]);
    return now;
}
