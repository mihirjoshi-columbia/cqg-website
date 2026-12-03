"use client";

import { useLayoutEffect, useRef, useState } from "react";

// The dashed bar over a sibling group, from the center of its first head to the center of
// its last. Heads are centered over trees of different widths, so their positions are
// measured rather than worked out in CSS. Each head draws its own drop (.lineage-sib-link).
export default function SiblingBracket() {
    const ref = useRef<HTMLSpanElement>(null);
    const [span, setSpan] = useState<{ left: number; width: number } | null>(null);

    useLayoutEffect(() => {
        const group = ref.current?.parentElement;
        if (!group) return;
        const measure = () => {
            const heads = group.querySelectorAll(".lineage-heads > .lineage-person");
            if (heads.length < 2) return setSpan(null);
            const box = group.getBoundingClientRect();
            const center = (el: Element) => {
                const r = el.getBoundingClientRect();
                return r.left + r.width / 2 - box.left;
            };
            const left = center(heads[0]);
            setSpan({ left: Math.round(left) - 1, width: Math.round(center(heads[heads.length - 1]) - left) + 2 });
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(group);
        return () => observer.disconnect();
    }, []);

    return (
        <span
            ref={ref}
            className="lineage-sib-bar"
            aria-hidden
            style={span ? { left: span.left, width: span.width } : { display: "none" }}
        />
    );
}
