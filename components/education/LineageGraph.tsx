import SiblingBracket from "@/components/education/SiblingBracket";
import CareerLines from "@/components/team/CareerLines";
import { careerLineCount } from "@/lib/data/careers";
import { descendants, lineageGroups, type LineageFamily, type LineageNode, type LineagePerson } from "@/lib/data/lineage";

// Pill colors by generation (1 = head of a lineage), fading from CQG navy to white. Dark
// pills use white names and the light on-dark career colors; light pills switch to navy
// names and darker career colors. Every name and career label keeps at least 4.5:1
// contrast on its pill. Deeper generations keep the last style.
const onDark = { fg: "#FFFFFF", intern: "#6FCBFF", fullTime: "#6EE39A", muted: "#C3D2EA" };
const onLight = { fg: "#0B2F62", intern: "#0F639F", fullTime: "#186B3A", muted: "#4B5568" };
const generationStyles = [
    { bg: "#0B2F62", border: "#0B2F62", ...onDark },
    { bg: "#1E4A85", border: "#1E4A85", ...onDark },
    { bg: "#DCE6F4", border: "#DCE6F4", ...onLight },
    { bg: "#FFFFFF", border: "#C9D8EE", ...onLight },
];
const styleOf = (generation: number) => {
    const s = generationStyles[Math.min(generation, generationStyles.length) - 1];
    return {
        "--pill-bg": s.bg,
        "--pill-border": s.border,
        "--pill-fg": s.fg,
        "--pill-intern": s.intern,
        "--pill-fulltime": s.fullTime,
        "--pill-muted": s.muted,
    } as React.CSSProperties;
};

function Person({
    person,
    generation,
    coBigs = [],
    siblingLink = false,
}: {
    person: LineagePerson;
    generation: number;
    coBigs?: string[];
    /** Draws this head's dashed drop from the sibling bracket (desktop only). */
    siblingLink?: boolean;
}) {
    const content = (
        <>
            {siblingLink && <span className="lineage-sib-link" aria-hidden />}
            <span>
                {person.name}
                {coBigs.length > 0 && <span className="lineage-cobig"> + {coBigs.join(", ")}</span>}
            </span>
            <CareerLines career={person} />
        </>
    );
    const style = styleOf(generation);
    return person.linkedin ? (
        <a href={person.linkedin} target="_blank" rel="noopener noreferrer" className="lineage-person" style={style}>
            {content}
        </a>
    ) : (
        <span className="lineage-person" style={style}>
            {content}
        </span>
    );
}

function Littles({ nodes, generation }: { nodes: LineageNode[]; generation: number }) {
    if (nodes.length === 0) return null;
    return (
        <ul className="lineage-littles">
            {nodes.map((node) => (
                <li key={node.person.name}>
                    <div className="lineage-node">
                        <Person person={node.person} generation={generation} coBigs={node.coBigs} />
                    </div>
                    <Littles nodes={node.littles} generation={generation + 1} />
                </li>
            ))}
        </ul>
    );
}

function Family({ family, inSiblings = false }: { family: LineageFamily; inSiblings?: boolean }) {
    // Every pill in a family is sized for the most career lines anyone in it has.
    const people = [...family.heads, ...descendants(family.littles).map((n) => n.person)];
    const lines = Math.max(0, ...people.map(careerLineCount));
    return (
        <div
            className={inSiblings ? "lineage-family" : "lineage-family lineage-card"}
            style={{ "--lines": lines } as React.CSSProperties}
        >
            <div className={family.heads.length > 1 ? "lineage-heads lineage-heads-joint" : "lineage-heads"}>
                {family.heads.map((head) => (
                    <Person key={head.name} person={head} generation={1} siblingLink={inSiblings} />
                ))}
            </div>
            <Littles nodes={family.littles} generation={2} />
        </div>
    );
}

export default function LineageGraph() {
    return (
        <>
            <p className="lineage-legend">
                <span className="lineage-legend-solid" aria-hidden /> big &amp; little
                <span className="lineage-legend-dashed" aria-hidden /> siblings
            </p>
            <div className="lineage-graph">
                {lineageGroups.map((group) =>
                    group.length === 1 ? (
                        <Family key={group[0].heads[0].name} family={group[0]} />
                    ) : (
                        // One card per sibling group.
                        <div key={group[0].heads[0].name} className="lineage-siblings lineage-card">
                            <SiblingBracket />
                            {group.map((family) => (
                                <Family key={family.heads[0].name} family={family} inSiblings />
                            ))}
                        </div>
                    )
                )}
            </div>
        </>
    );
}
