import test from 'node:test';
import assert from 'node:assert/strict';
import { renderNote, renderNotFound } from './render.js';

const NOTE = [
    '---',
    'title: 2026-09-18',
    'tags: :zettel:',
    'date: 2026-07-26 00:00',
    'parent: [Parent note](220306-0621)',
    'previous: [2026-09-17](260917-0910a)',
    'next: [2026-09-19](260919-0910a)',
    '---',
    '',
    '# Section',
    '',
    '- [X] Follow https://example.com',
    '- [.] A parent item',
    '    - [ ] A nested item',
    '',
].join('\n');

test('produces a complete html document', () => {
    const html = renderNote(NOTE, '260726-0000a');

    assert.match(html, /^<!doctype html>/i);
    assert.match(html, /<html lang="en">/);
    assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
    assert.match(html, /<\/html>\s*$/);
});

test('uses the frontmatter title for the document title and heading', () => {
    const html = renderNote(NOTE, '260726-0000a');

    assert.match(html, /<title>2026-09-18<\/title>/);
    assert.match(html, /<h1>2026-09-18<\/h1>/);
});

test('falls back to the id when the note has no title', () => {
    const html = renderNote('just body text\n', '221126-1938');

    assert.match(html, /<title>221126-1938<\/title>/);
    assert.match(html, /<h1>221126-1938<\/h1>/);
});

test('renders the parent frontmatter as a working breadcrumb link', () => {
    const html = renderNote(NOTE, '260726-0000a');

    assert.match(html, /<a href="\/220306-0621">Parent note<\/a>/);
});

test('shows the tags', () => {
    const html = renderNote(NOTE, '260726-0000a');

    assert.match(html, /:zettel:/);
});

test('renders the chain links with the arrow each one is walked by', () => {
    const html = renderNote(NOTE, '260726-0000a');

    assert.match(html, /&uarr; <a href="\/220306-0621">Parent note<\/a>/);
    assert.match(html, /&larr; <a href="\/260917-0910a">2026-09-17<\/a>/);
    assert.match(html, /<a href="\/260919-0910a">2026-09-19<\/a> &rarr;/);
});

test('a note with no chain renders the parent alone', () => {
    const html = renderNote(
        '---\ntitle: T\nparent: [Up](220306-0621)\n---\nbody\n',
        'x',
    );

    assert.match(html, /<div class="nav">&uarr; <a href="\/220306-0621">Up<\/a><\/div>/);
    assert.equal(html.includes('&larr;'), false);
    assert.equal(html.includes('&rarr;'), false);
});

test('the date and tags sit in their own line below the nav', () => {
    const html = renderNote(NOTE, '260726-0000a');

    assert.match(
        html,
        /<div class="meta">2026-07-26 00:00 &middot; :zettel:<\/div>/,
    );
});

test('a note with nothing but a title renders neither line', () => {
    const html = renderNote('---\ntitle: T\n---\nbody\n', 'x');

    assert.equal(html.includes('class="nav"'), false);
    assert.equal(html.includes('class="meta"'), false);
});

test('the toolbar on a note links home, to the top, and reloads', () => {
    const html = renderNote(NOTE, '260726-0000a');

    const bar = /<nav class="toolbar"[^>]*>([\s\S]*?)<\/nav>/.exec(html);
    assert.notEqual(bar, null);
    assert.match(bar![1], /<a class="tool" href="\/" aria-label="Home">/);
    assert.match(bar![1], /<a class="tool" href="#" aria-label="Top">/);
    assert.match(bar![1], /<button class="tool" type="button" onclick="location\.reload\(\)" aria-label="Refresh">/);
});

test('the index keeps the home button in place but disabled', () => {
    const html = renderNote('# Index\n', 'index');

    assert.match(html, /<span class="tool" aria-disabled="true" aria-label="Home">/);
    assert.equal(html.includes('href="/"'), false);
});

test('a note without sections still gets the toolbar', () => {
    const html = renderNote('just body text\n', '221126-1938');

    assert.match(html, /<nav class="toolbar"/);
});

test('the not found page gets the toolbar with home enabled', () => {
    const html = renderNotFound('nope');

    assert.match(html, /<a class="tool" href="\/" aria-label="Home">/);
});

test('inlines the stylesheet rather than linking an asset', () => {
    const html = renderNote(NOTE, '260726-0000a');

    assert.match(html, /<style>/);
    assert.equal(html.includes('<link rel="stylesheet"'), false);
});

test('offsets checkbox line numbers past the frontmatter', () => {
    const html = renderNote(NOTE, '260726-0000a');

    // The '- [X] Follow ...' line is line 11 of the source file.
    assert.equal(NOTE.split('\n')[11].startsWith('- [X] Follow'), true);
    assert.match(html, /data-line="11"/);
});

test('escapes a title that contains html-significant characters', () => {
    const html = renderNote('---\ntitle: a < b & c\n---\nbody\n', 'x');

    assert.match(html, /<title>a &lt; b &amp; c<\/title>/);
    assert.equal(html.includes('<title>a < b'), false);
});

test('the not found page is a complete document naming the id', () => {
    const html = renderNotFound('nope');

    assert.match(html, /^<!doctype html>/i);
    assert.match(html, /nope/);
    assert.match(html, /<a href="\/">/);
});

test('escapes the id on the not found page', () => {
    const html = renderNotFound('<script>x</script>');

    assert.equal(html.includes('<script>x</script>'), false);
    assert.match(html, /&lt;script&gt;/);
});

test('links the web app manifest and the icons from the head', () => {
    const html = renderNote(NOTE, '260726-0000a');

    assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest" crossorigin="use-credentials">/);
    assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="\/icon\.svg">/);
    assert.match(html, /<link rel="apple-touch-icon" href="\/icon-192\.png">/);
});

test('names the app and its colour for an ios home screen', () => {
    const html = renderNote(NOTE, '260726-0000a');

    assert.match(html, /<meta name="apple-mobile-web-app-title" content="Reader">/);
    assert.match(html, /<meta name="theme-color" content="#151515">/);
});

test('the not found page is installable too, so a cold start still has the manifest', () => {
    const html = renderNotFound('nope');

    assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest" crossorigin="use-credentials">/);
});

const SECTIONED = [
    '---',
    'title: 2026-09-24',
    '---',
    '',
    '# Weather',
    '',
    '- Overcast',
    '',
    '# Personal',
    '',
    '- [X] House',
    '',
    '# Work',
    '',
    '- [ ] Code Review',
    '',
].join('\n');

test('a note with two or more sections gets a jump bar', () => {
    const html = renderNote(SECTIONED, '260924-0000');

    assert.match(html, /<nav class="jump"/);
});

test('the jump bar links to every section in document order', () => {
    const html = renderNote(SECTIONED, '260924-0000');

    const bar = /<nav class="jump"[^>]*>([\s\S]*?)<\/nav>/.exec(html);
    assert.notEqual(bar, null);
    assert.deepEqual(
        [...bar![1].matchAll(/<a href="(#[^"]+)">([^<]+)<\/a>/g)].map(m => [m[1], m[2]]),
        [
            ['#weather', 'Weather'],
            ['#personal', 'Personal'],
            ['#work', 'Work'],
        ],
    );
});

test('the sections the jump bar points at carry matching ids', () => {
    const html = renderNote(SECTIONED, '260924-0000');

    assert.match(html, /<h2 id="weather">Weather<\/h2>/);
    assert.match(html, /<h2 id="personal">Personal<\/h2>/);
    assert.match(html, /<h2 id="work">Work<\/h2>/);
});

test('a note with a single section gets no jump bar', () => {
    const html = renderNote(NOTE, '260726-0000a');

    assert.doesNotMatch(html, /<nav class="jump"/);
});

test('a note with no sections gets no jump bar', () => {
    const html = renderNote('just body text\n', '221126-1938');

    assert.doesNotMatch(html, /<nav class="jump"/);
});

test('heading text is escaped in the jump bar', () => {
    const html = renderNote('# Tom & Jerry\n\n# <script>\n', '221126-1938');

    assert.match(html, /<a href="#tom-jerry">Tom &amp; Jerry<\/a>/);
    assert.match(html, /<a href="#script">&lt;script&gt;<\/a>/);
    assert.doesNotMatch(html, /<script>/);
});
