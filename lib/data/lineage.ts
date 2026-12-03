import { careerOf, type Career } from "@/lib/data/careers";
import { currentMembers, exec2025, newUnderclassmen2627, seniorAdvisors, seniorMembers2627 } from "@/lib/data/members";

// One row per little. `bigs[0]` is the big they are drawn under; any others are co-bigs,
// shown as "+ Name" beside them (and, if a co-big heads a different family, as a dashed
// "2nd big" pill in that family). Anyone who is never a little heads their own family.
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
    { little: "Carlos Sarkis", bigs: ["Ethan Schales", "Victor Robila"] },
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
    /** Co-bigs besides the big this node is drawn under. */
    coBigs: string[];
    /** True for a dashed placeholder in a co-big's family; the person is drawn in full elsewhere. */
    secondBig?: boolean;
    littles: LineageNode[];
}

export interface LineageFamily {
    root: LineageNode;
    people: number;
    generations: number;
}

const person = (name: string): LineagePerson => ({ name, linkedin: linkedinByName.get(name), ...careerOf(name) });

const bigsOf = new Map(bigLittlePairs.map((p) => [p.little, p.bigs] as const));
const byName = (a: { person: LineagePerson }, b: { person: LineagePerson }) => a.person.name.localeCompare(b.person.name);

const rootOf = (name: string): string => {
    const bigs = bigsOf.get(name);
    return bigs ? rootOf(bigs[0]) : name;
};

function build(name: string, coBigs: string[] = []): LineageNode {
    const littles: LineageNode[] = bigLittlePairs
        .filter((p) => p.bigs[0] === name)
        .map((p) => build(p.little, p.bigs.slice(1)));
    // Littles for whom this person is a co-big but who live in another family.
    for (const p of bigLittlePairs) {
        if (p.bigs.slice(1).includes(name) && rootOf(p.little) !== rootOf(name)) {
            littles.push({ person: person(p.little), coBigs: [], secondBig: true, littles: [] });
        }
    }
    return { person: person(name), coBigs, littles: littles.sort(byName) };
}

const count = (n: LineageNode): number => 1 + n.littles.reduce((s, l) => s + count(l), 0);
const depth = (n: LineageNode): number => 1 + Math.max(0, ...n.littles.map(depth));

const roots = [...new Set(bigLittlePairs.flatMap((p) => p.bigs))].filter((name) => !bigsOf.has(name));

export const lineageFamilies: LineageFamily[] = roots
    .map((name) => {
        const root = build(name);
        return { root, people: count(root), generations: depth(root) };
    })
    .sort((a, b) => b.people - a.people || b.generations - a.generations || byName(a.root, b.root));

/** Every node below the head of a family, for sizing pills consistently. */
export const descendants = (n: LineageNode): LineageNode[] => n.littles.flatMap((l) => [l, ...descendants(l)]);
