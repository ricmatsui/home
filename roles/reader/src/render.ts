import { parseFrontmatter } from './frontmatter.js';
import { createMarkdown, type Heading, type MarkdownEnv } from './markdown.js';
import { BACKGROUND, STYLES } from './styles.js';

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function document(title: string, body: string, trailing: string, atHome: boolean): string {
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="${BACKGROUND}">
<title>${escapeHtml(title)}</title>
<link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials">
<link rel="icon" type="image/svg+xml" href="/icon.svg">
<!-- Safari ignores an svg here, so the raster icon earns its place. -->
<link rel="apple-touch-icon" href="/icon-192.png">
<meta name="apple-mobile-web-app-title" content="Reader">
<style>${STYLES}</style>
</head>
<body>
<main>
${body}
</main>
${trailing}${toolbar(atHome)}</body>
</html>
`;
}

function present(value: string | undefined): value is string {
    return value !== undefined && value !== '';
}

function line(className: string, parts: string[]): string {
    return parts.length > 0
        ? `<div class="${className}">${parts.join(' &middot; ')}</div>\n`
        : '';
}

// One section is the whole note, so there is nowhere to jump; the bar earns
// its place from two onwards. The author's own words are the labels, and the
// separator is the one the chain above already reads in.
function jumpBar(headings: Heading[]): string {
    if (headings.length < 2) {
        return '';
    }

    const links = headings
        .map(heading => `<a href="#${heading.id}">${escapeHtml(heading.text)}</a>`)
        .join(' &middot; ');

    return `<nav class="jump" aria-label="Sections"><div class="jump-list">${links}</div></nav>\n`;
}

// Drawn rather than taken from a font: a glyph like ⤒ is missing from some
// phone fonts, and a stroke matches the weight of the drawn checkboxes.
function icon(path: string): string {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
}

const HOME = icon('M4 11 12 4l8 7M6 9.5V20h12V9.5');
const TOP = icon('M5 4h14M12 20V9M6 14l6-6 6 6');
const REFRESH = icon('M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5');

// The installed app runs standalone, with no browser chrome to go home or
// reload from, so the page carries its own. Home stays in place on the index,
// disabled, so the bar is laid out the same on every page. Top is a bare
// fragment, like the jump links, so it needs no script. Refresh does, because
// location.reload() keeps the reader's place where re-navigating would not.
function toolbar(atHome: boolean): string {
    const home = atHome
        ? `<span class="tool" aria-disabled="true" aria-label="Home">${HOME}</span>`
        : `<a class="tool" href="/" aria-label="Home">${HOME}</a>`;

    return `<nav class="toolbar" aria-label="Page"><div class="toolbar-list">` +
        home +
        `<a class="tool" href="#" aria-label="Top">${TOP}</a>` +
        `<button class="tool" type="button" onclick="location.reload()" aria-label="Refresh">${REFRESH}</button>` +
        `</div></nav>\n`;
}

export function renderNote(source: string, id: string): string {
    const parsed = parseFrontmatter(source);
    const md = createMarkdown(parsed.bodyOffset);
    // The body is rendered before the document is assembled: the heading ids
    // the bar links to are a by-product of rendering it.
    const env: MarkdownEnv = {};
    const body = md.render(parsed.body, env);
    const { title, tags, date, parent, previous, next } = parsed.frontmatter;
    const heading = title ?? id;

    // The order a day is walked, matching the order the planner writes the
    // keys in: up to the list it belongs to, then back, then forward. Each
    // arrow leads the link it points at, except next, which follows it.
    const navParts: string[] = [];
    if (present(parent)) {
        navParts.push(`&uarr; ${md.renderInline(parent)}`);
    }
    if (present(previous)) {
        navParts.push(`&larr; ${md.renderInline(previous)}`);
    }
    if (present(next)) {
        navParts.push(`${md.renderInline(next)} &rarr;`);
    }

    const metaParts: string[] = [];
    if (present(date)) {
        metaParts.push(escapeHtml(date));
    }
    if (present(tags)) {
        metaParts.push(escapeHtml(tags));
    }

    return document(
        heading,
        `<h1>${escapeHtml(heading)}</h1>\n` +
            line('nav', navParts) +
            line('meta', metaParts) +
            body,
        jumpBar(env.headings ?? []),
        id === 'index',
    );
}

export function renderNotFound(id: string): string {
    return document(
        'Not found',
        `<h1>Not found</h1>\n<div class="meta"><a href="/">index</a></div>\n` +
            `<p>No note named <code>${escapeHtml(id)}</code>.</p>`,
        '',
        false,
    );
}
