import { careerOf, type Career } from "@/lib/data/careers";
import { currentMembers, exec2025, newUnderclassmen2627, seniorAdvisors, seniorMembers2627 } from "@/lib/data/members";

// One row per little. `bigs[0]` is the big they are drawn under; any others are co-bigs.
// A co-big who heads their own family is merged in: both heads sit side by side and
// connect down to the shared little. Anyone who is never a little heads a family.
// Names should match the rosters in lib/data/members.ts so LinkedIn links resolve.
export const bigLittlePairs: { little: string; bigs: string[] }[] = [
    // Nikhil Mudumbi
    { little: "Frank Liang", bigs: ["Nikhil Mudumbi"] },
    { little: "Kevin Lu", bigs: ["Nikhil Mudumbi"] },
    { little: "Raymond Zhao", bigs: ["Nikhil Mudumbi"] },
    { little: "Derek Che", bigs: ["Nikhil Mudumbi"] },
    { little: "Dylan Sparrow", bigs: ["Derek Che"] },
    { little: "Michael Zhu", bigs: ["Dylan Sparrow"] },
    { little: "Kevin Dong", bigs: ["Raymond Zhao"] },
    { little: "Nathan Zhang", bigs: ["Kevin Lu"] },
    // Aurora Wang
    { little: "Cathy Deng", bigs: ["Aurora Wang"] },
    { little: "Solon Sun", bigs: ["Aurora Wang"] },
    { little: "Ashley Seo", bigs: ["Aurora Wang"] },
    { little: "Ivy Hu", bigs: ["Ashley Seo"] },
    { little: "Emily Jo", bigs: ["Ashley Seo"] },
    { little: "Ethan Lu", bigs: ["Ivy Hu"] },
    { little: "Leandro Zhang", bigs: ["Solon Sun"] },
    // Srirag Tatavarti
    { little: "Mihir Joshi", bigs: ["Srirag Tatavarti"] },
    { little: "Zachary Jeon", bigs: ["Mihir Joshi"] },
    { little: "Rohan Timmaraju", bigs: ["Mihir Joshi"] },
    { little: "Ana-Maria Petcu", bigs: ["Rohan Timmaraju"] },
    { little: "Petewat Chaoha", bigs: ["Rohan Timmaraju"] },
    // Steven Spasov
    { little: "Nikas Lukyanov", bigs: ["Steven Spasov"] },
    { little: "Victor Robila", bigs: ["Steven Spasov"] },
    { little: "Ethan Schales", bigs: ["Victor Robila"] },
    { little: "Sasha Martynov", bigs: ["Nikas Lukyanov"] },
    { little: "Carlos Sarkis", bigs: ["Ethan Schales"] },
    // Ben Proothi
    { little: "Ethan Badner", bigs: ["Ben Proothi"] },
    { little: "Harry Zhang", bigs: ["Ben Proothi"] },
    { little: "Ryan Shanbhag", bigs: ["Harry Zhang"] },
    // Harris Chen
    { little: "Alexandra Duan", bigs: ["Harris Chen"] },
    { little: "Keona Tang", bigs: ["Harris Chen"] },
    // Julia Ding
    { little: "Michelle Zhou", bigs: ["Julia Ding"] },
    { little: "Olivia Huang", bigs: ["Julia Ding"] },
    // Luke Freed
    { little: "Dylan Fei", bigs: ["Luke Freed"] },
    { little: "Shreyas Singh", bigs: ["Luke Freed"] },
    { little: "Tanish Sonone", bigs: ["Dylan Fei"] },
    { little: "Warren Fu", bigs: ["Shreyas Singh"] },
    // Nicole Pi
    { little: "Evelyn Li", bigs: ["Nicole Pi"] },
    { little: "Siddharth Rout", bigs: ["Nicole Pi"] },
    { little: "Sidharth Sharma", bigs: ["Evelyn Li"] },
    { little: "Luke Meng", bigs: ["Siddharth Rout"] },
    // Johnathan Mo & Leo Sun
    { little: "Ryan Kim", bigs: ["Johnathan Mo", "Leo Sun"] },
    { little: "Jason Xiao", bigs: ["Ryan Kim"] },
    // Kshitig Seth
    { little: "Anay Garodia", bigs: ["Kshitig Seth"] },
    // Shobini Iyer & Case Schemmer
    { little: "Sindhu Chalasani", bigs: ["Shobini Iyer", "Case Schemmer"] },
    { little: "Sophia Tang", bigs: ["Sindhu Chalasani"] },
    // Shriya Mahakala
    { little: "Lisa Liu", bigs: ["Shriya Mahakala"] },
];

// Siblings: family heads who share a big that isn't on the chart. Each group's families are
// drawn side by side, joined by a dashed bracket. A family joins a group if any of its heads
// is listed (so co-big pairs stay together).
export const siblingGroups: string[][] = [
    ["Harris Chen", "Johnathan Mo", "Leo Sun"],
    ["Case Schemmer", "Julia Ding", "Shobini Iyer", "Shriya Mahakala"],
    ["Ben Proothi", "Kshitig Seth"],
];

const linkedinByName = new Map(
    [...currentMembers, ...seniorAdvisors, ...seniorMembers2627, ...exec2025, ...newUnderclassmen2627].map(
        (p) => [p.name, "linkedin" in p ? p.linkedin : undefined] as const
    )
);

export interface LineagePerson extends Career {
    name: string;
    linkedin?: string;
}

export interface LineageNode {
    person: LineagePerson;
    /** Co-bigs who aren't drawn as joint heads of this family; shown as "+ Name". */
    coBigs: string[];
    littles: LineageNode[];
}

export interface LineageFamily {
    /** One head, or several side by side when they share a little. */
    heads: LineagePerson[];
    littles: LineageNode[];
    people: number;
    generations: number;
}

const person = (name: string): LineagePerson => ({ name, linkedin: linkedinByName.get(name), ...careerOf(name) });

const bigsOf = new Map(bigLittlePairs.map((p) => [p.little, p.bigs] as const));
const isRoot = (name: string) => !bigsOf.has(name);
const rootOf = (name: string): string => {
    const bigs = bigsOf.get(name);
    return bigs ? rootOf(bigs[0]) : name;
};

// Co-bigs who head a family of their own become joint heads of the shared little's family.
const jointHeadOf = new Map<string, string>(); // co-big root -> root of the family they join
for (const { little, bigs } of bigLittlePairs) {
    for (const co of bigs.slice(1)) {
        if (isRoot(co) && co !== rootOf(little)) jointHeadOf.set(co, rootOf(little));
    }
}

function build(name: string, coBigs: string[] = []): LineageNode {
    const littles = bigLittlePairs
        .filter((p) => p.bigs[0] === name)
        .map((p) => build(p.little, p.bigs.slice(1).filter((co) => !jointHeadOf.has(co))))
        .sort((a, b) => a.person.name.localeCompare(b.person.name));
    return { person: person(name), coBigs, littles };
}

const count = (n: LineageNode): number => 1 + n.littles.reduce((s, l) => s + count(l), 0);
const depth = (n: LineageNode): number => 1 + Math.max(0, ...n.littles.map(depth));

const roots = [...new Set(bigLittlePairs.flatMap((p) => p.bigs))].filter((name) => isRoot(name) && !jointHeadOf.has(name));

export const lineageFamilies: LineageFamily[] = roots
    .map((name) => {
        // Joint heads, and each generation of littles, are shown alphabetically.
        const headNames = [name, ...[...jointHeadOf].filter(([, into]) => into === name).map(([co]) => co)].sort(
            (a, b) => a.localeCompare(b)
        );
        const littles = headNames
            .flatMap((h) => build(h).littles)
            .sort((a, b) => a.person.name.localeCompare(b.person.name));
        return {
            heads: headNames.map(person),
            littles,
            people: headNames.length + littles.reduce((s, l) => s + count(l), 0),
            generations: 1 + Math.max(0, ...littles.map(depth)),
        };
    })
    .sort((a, b) => a.heads[0].name.localeCompare(b.heads[0].name));

/** Every node below a family's heads. */
export const descendants = (nodes: LineageNode[]): LineageNode[] => nodes.flatMap((n) => [n, ...descendants(n.littles)]);

/**
 * What the graph draws, in A-Z order by first head: a lone family is a group of one;
 * sibling families share a group, also A-Z.
 */
export const lineageGroups: LineageFamily[][] = (() => {
    const groupOf = (f: LineageFamily) => siblingGroups.findIndex((g) => f.heads.some((h) => g.includes(h.name)));
    const groups = new Map<string, LineageFamily[]>();
    for (const family of lineageFamilies) {
        const i = groupOf(family);
        const key = i === -1 ? `family:${family.heads[0].name}` : `siblings:${i}`;
        groups.set(key, [...(groups.get(key) ?? []), family]);
    }
    return [...groups.values()];
})();
