// The story in src/story/marcus.md has two sections: "Meet Marcus" (the white
// story card) and the thank-you (the navy banner). This splits it at its headings.
import { compiledContent, frontmatter, getHeadings } from '../story/marcus.md';

const parts = (await compiledContent()).split(/(?=<h2)/).filter((part) => part.startsWith('<h2'));
const headings = getHeadings().filter((h) => h.depth === 2);

export const story = frontmatter as { title: string; netPhoto?: string; goaliePhoto?: string; photoAlt?: string };

/** HTML of each section, heading included. From our own markdown, so safe for set:html. */
export const meet = { html: parts[0] ?? '', id: headings[0]?.slug };
export const thanks = { html: parts[1] ?? '', id: headings[1]?.slug };
