import CareerLines from "@/components/team/CareerLines";
import { careerLineCount } from "@/lib/data/careers";
import { descendants, lineageFamilies, type LineageFamily, type LineageNode, type LineagePerson } from "@/lib/data/lineage";

function Name({
    person,
    className,
    lines = 0,
    coBigs = [],
}: {
    person: LineagePerson;
    className: string;
    lines?: number;
    coBigs?: string[];
}) {
    const content = (
        <>
            <span>
                {person.name}
                {coBigs.length > 0 && <span className="lineage-cobig"> + {coBigs.join(", ")}</span>}
            </span>
            <CareerLines career={person} />
        </>
    );
    // Pills in a family with career lines are all the same height, with their contents centered.
    const stacked = lines > 0 ? `${className} lineage-little-stacked` : className;
    const style = lines > 0 ? ({ "--lines": lines } as React.CSSProperties) : undefined;
    return person.linkedin ? (
        <a href={person.linkedin} target="_blank" rel="noopener noreferrer" className={stacked} style={style}>
            {content}
        </a>
    ) : (
        <span className={stacked} style={style}>
            {content}
        </span>
    );
}

function Littles({ nodes, lines }: { nodes: LineageNode[]; lines: number }) {
    if (nodes.length === 0) return null;
    return (
        <ul className="lineage-littles">
            {nodes.map((node) => (
                <li key={node.person.name}>
                    <div className="lineage-node">
                        {node.littles.length > 0 ? (
                            <Name person={node.person} className="lineage-big" coBigs={node.coBigs} />
                        ) : (
                            <Name person={node.person} className="lineage-little" lines={lines} coBigs={node.coBigs} />
                        )}
                    </div>
                    <Littles nodes={node.littles} lines={lines} />
                </li>
            ))}
        </ul>
    );
}

function Family({ family }: { family: LineageFamily }) {
    // Pills (people with no littles) in a family are all the same height.
    const pills = descendants(family.littles).filter((n) => n.littles.length === 0);
    const lines = Math.max(0, ...pills.map((n) => careerLineCount(n.person)));
    return (
        <div className="lineage-family">
            <div className={family.heads.length > 1 ? "lineage-heads lineage-heads-joint" : "lineage-heads"}>
                {family.heads.map((head) => (
                    <Name key={head.name} person={head} className="lineage-big" />
                ))}
            </div>
            <Littles nodes={family.littles} lines={lines} />
        </div>
    );
}

export default function LineageGraph() {
    return (
        <div className="lineage-graph">
            {lineageFamilies.map((family) => (
                <Family key={family.heads[0].name} family={family} />
            ))}
        </div>
    );
}
