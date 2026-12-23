"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

const NoticeContext = createContext<(message: string | null) => void>(() => {});

export function useReviewNotice() {
    return useContext(NoticeContext);
}

// Holds the result of the last status change for the whole page. A request leaves the list it was in
// when its status changes, so a message kept in its own form would vanish with it.
export default function ReviewNotice({ children }: { children: ReactNode }) {
    const [message, setMessage] = useState<string | null>(null);
    return (
        <NoticeContext.Provider value={setMessage}>
            {children}
            {message && (
                <div className="fixed bottom-4 right-4 left-4 sm:left-auto z-50 bg-white shadow-lg" role="status">
                    <div className="form-banner form-banner-success flex items-center gap-4">
                        <span>{message}</span>
                        <button type="button" onClick={() => setMessage(null)} className="font-semibold underline underline-offset-2">
                            Dismiss
                        </button>
                    </div>
                </div>
            )}
        </NoticeContext.Provider>
    );
}
