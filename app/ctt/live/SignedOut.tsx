import Link from "next/link";

// Signed out: the same generic prompt any members-only page would show. Names no game.
export default function SignedOut({ next }: { next: string }) {
    const q = `?next=${encodeURIComponent(next)}`;
    return (
        <div className="auth-shell">
            <div className="auth-card">
                <div className="auth-card-body">
                    <div>
                        <span className="eyebrow text-pink-deep mb-2 block">Columbia Quant Group</span>
                        <h1 className="font-display font-extrabold text-2xl text-navy">Log in to continue</h1>
                    </div>
                    <p className="text-ink-soft text-sm">This page is for signed-in members and competitors.</p>
                    <div className="flex gap-2 flex-wrap">
                        <Link href={`/ctt/apply/login${q}`} className="btn-cqg btn-pink btn-sm">CTT login</Link>
                        <Link href={`/portal/login${q}`} className="btn-cqg btn-outline-navy btn-sm">CQG Portal login</Link>
                    </div>
                </div>
            </div>
        </div>
    );
}
