// Colours are taken from the jellybeans colourscheme plus the user's
// vimwiki override `hi! link VimwikiCheckBoxDone Title`, which deliberately
// makes done items prominent rather than grey. Nothing here is dimmed.
//
// Green means exactly one thing: resolved. Section headings are therefore
// plain with a hairline rule rather than Title-green as they are in vim.

// The tile and splash colour. An installed app paints this before the page
// loads, so the manifest and the theme-color meta have to agree with --bg or
// launching flashes one colour and settles on another.
export const BACKGROUND = '#151515';

export const STYLES = `
:root {
    --bg: ${BACKGROUND};
    --fg: #e8e8d3;
    --green: #70b950;
    --grey: #888888;
    --blue: #80a0ff;
    --code: #8fbfdc;
    --rule: #33383a;
    --fs: 18px;
    --gutter: 1.7rem;
    --rail: 0.7rem;
    --lh: 1.55em;
    --item-gap: 1.4rem;
    --measure: 46rem;
    --jump-font: 0.86rem;
    --jump-lh: 1.7;
    --jump-pad: 0.6rem;
    /* The bar's ceiling, quoted in both the max-height that enforces it and
       the page padding that has to clear it. */
    --jump-max: calc(3 * var(--jump-lh) * var(--jump-font));
    --tool-size: 2.6rem;
    --toolbar-pad: 0.2rem;
    /* Everything above the safe-area inset: the jump bar stacks on exactly
       this much, and the page padding clears it. The 1px is the top border. */
    --toolbar-height: calc(var(--tool-size) + 2 * var(--toolbar-pad) + 1px);
}

* { box-sizing: border-box; }

html { font-size: var(--fs); }

body {
    margin: 0;
    padding: 1.6rem 1.15rem calc(var(--toolbar-height) + 2rem + env(safe-area-inset-bottom));
    background: var(--bg);
    color: var(--fg);
    font: 1rem/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    -webkit-text-size-adjust: 100%;
    /* Notes contain long unbroken urls. Without this the page itself scrolls
       sideways on a phone instead of the url wrapping. */
    overflow-wrap: anywhere;
}

/* A code fence is the one place a long line should scroll rather than wrap,
   so it opts back out and scrolls inside its own box. */
pre { overflow-wrap: normal; }

main { max-width: var(--measure); margin: 0 auto; }

h1 {
    font-size: 1.4rem;
    font-weight: 650;
    letter-spacing: -0.01em;
    margin: 0 0 0.2rem;
}

/* The chain out of a note reads at body size: it is navigation, not a
   caption, and on a phone it has to be a tap target. Grey applies to the
   separators and arrows only -- the links themselves stay --blue. */
.nav {
    font-size: 1em;
    color: var(--grey);
    margin: 0.35rem 0 0.15rem;
}

.meta {
    font-size: 0.78rem;
    color: var(--grey);
    font-style: italic;
    margin-bottom: 1.4rem;
}

.meta a { font-style: normal; }

h2, h3, h4, h5, h6 {
    font-size: 1rem;
    font-weight: 700;
    color: var(--fg);
    border-bottom: 1px solid var(--rule);
    padding-bottom: 0.25rem;
    margin: 1.9rem 0 0.7rem;
}

h3 { font-size: 0.95rem; border-bottom: none; padding-bottom: 0; }
h4, h5, h6 { font-size: 0.9rem; border-bottom: none; padding-bottom: 0; }

a { color: var(--blue); text-decoration: none; border-bottom: 1px solid rgba(128, 160, 255, 0.35); }
a:hover { border-bottom-color: var(--blue); }

p { margin: 0.5rem 0; }

code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.88em;
    color: var(--code);
}

pre {
    background: #1b1b1b;
    border: 1px solid var(--rule);
    border-radius: 6px;
    padding: 0.7rem 0.85rem;
    overflow-x: auto;
}

pre code { color: var(--code); }

blockquote {
    margin: 0.6rem 0;
    padding-left: 0.9rem;
    border-left: 2px solid var(--rule);
    color: var(--grey);
}

hr { border: none; border-top: 1px solid var(--rule); margin: 1.6rem 0; }

/* ---- lists ---- */

/* Every bullet list works one way, whether or not it holds any checkboxes:
   the list contributes no indent of its own, and each item reserves a gutter
   and hangs its own marker -- a drawn box or a drawn dot -- on the rail
   inside it. Drawn, because a native list marker sits outside the content
   box and so cannot share a column with an absolutely positioned checkbox
   beside it. Once one item in a list needs drawing they all do, and one
   system throughout is easier to keep true than two meeting in the middle.

   Zero padding on a nested list, not one gutter: the parent item's gutter
   has already shifted it right by exactly that much, and adding another here
   would double the indent at every level. */
ul { margin: 0.25rem 0; padding-left: 0; list-style: none; }

ul > li {
    position: relative;
    padding-left: var(--gutter);
    padding-top: 2.5px;
    padding-bottom: 2.5px;
}

/* A numbered list keeps its numbers, and takes the gutter as padding so they
   land near the rail rather than hanging off the left of the item. */
ol { margin: 0.25rem 0; padding-left: var(--gutter); }

/* The bullet, sharing the checkbox's column and centred on the same rail.
   ::after, because ::before is the guide rail every item draws. */
ul > li:not(.cb-item)::after {
    content: "";
    position: absolute;
    left: calc(var(--rail) - 0.145em);
    top: calc(2.5px + (var(--lh) - 0.29em) / 2);
    width: 0.29em;
    height: 0.29em;
    border-radius: 50%;
    background: currentColor;
}

/* The guide rail hangs from the item, not from the list beneath it. A
   border-left on the child list could only start where that list starts,
   which for an item whose text wraps to three lines is three lines too low.
   Anchoring to the item drops the rail from directly beneath the item's own
   marker and runs it alongside the wrapped text as well as the children --
   so an item with no children still earns one the moment it wraps, and a
   single unwrapped line collapses it to nothing. */
ul > li::before {
    content: "";
    position: absolute;
    left: calc(var(--rail) - 0.5px);
    top: calc(var(--lh) + 5px);
    bottom: 0.5em;
    width: 1px;
    background: var(--rule);
}

/* markdown-it records the blank lines the wiki puts between items by making
   the list loose, which wraps every item in a <p>; a list written without
   them stays tight and has none. That <p> is the only surviving trace of the
   spacing the author typed, so read it back here.

   The gap lands on the following item rather than inside the paragraph: .cb
   is positioned against the item, so a margin above an item's first line
   would slide the text off its own checkbox. A second paragraph within one
   item keeps its margin -- there is no marker beside it to desync. */
li > p:first-of-type { margin-top: 0; }
li > p:last-of-type { margin-bottom: 0; }
li:has(> p) + li { margin-top: var(--item-gap); }

/* ---- jump bar ---- */

.jump {
    position: fixed;
    left: 0;
    right: 0;
    /* Stacked on the toolbar, which owns the bottom edge and the inset. */
    bottom: calc(var(--toolbar-height) + env(safe-area-inset-bottom));
    z-index: 10;
    /* Translucent over --bg, so text passing underneath reads as context
       rather than as something the bar has cut off. */
    background: rgba(21, 21, 21, 0.86);
    border-top: 1px solid var(--rule);
    padding: var(--jump-pad) 1.15rem;
}

/* Three lines is the ceiling; beyond it the list scrolls within itself, so
   the note with nineteen sections cannot take the screen. The padding lives
   on .jump and not here, so max-height measures lines of text and nothing
   else. Centred on the same measure as the body: a fixed element is laid out
   against the viewport, so it does not inherit main's column. */
.jump-list {
    max-width: var(--measure);
    margin: 0 auto;
    max-height: var(--jump-max);
    overflow-y: auto;
    /* Reaching the end of the list must not start scrolling the note behind
       it. */
    overscroll-behavior: contain;
    text-align: center;
    font-size: var(--jump-font);
    line-height: var(--jump-lh);
    color: var(--grey);
}

/* Underlines are dropped here alone: at this density they close up into a
   rule. The separators stay --grey and the links stay --blue, as in .nav. */
.jump a { border-bottom: none; }

/* Reserved only where the bar exists. Sized for the three-line ceiling rather than the bar's
   current height, so the last line of a note clears it at every height the
   bar can take. */
body:has(.jump) {
    padding-bottom: calc(
        var(--jump-max) + 2 * var(--jump-pad) + 1px + var(--toolbar-height) +
            2rem + env(safe-area-inset-bottom)
    );
}

/* ---- toolbar ---- */

/* On every page, so it owns the bottom edge; the jump bar sits on top of it
   when there is one. Same translucency and rule as the jump bar, so the two
   read as one stack. */
.toolbar {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 10;
    background: rgba(21, 21, 21, 0.86);
    border-top: 1px solid var(--rule);
    padding: var(--toolbar-pad) 1.15rem;
    /* The home indicator on an installed app sits below the bar's padding
       rather than eating into it. */
    padding-bottom: calc(var(--toolbar-pad) + env(safe-area-inset-bottom));
}

/* Home and refresh at either end of the body's column, under the thumbs;
   top between them. */
.toolbar-list {
    max-width: var(--measure);
    margin: 0 auto;
    display: flex;
    justify-content: space-between;
}

/* A link and a button made to look the same: everything tappable on the page
   is --blue, and the one that can't be tapped is drawn in the rule colour. */
.tool {
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--tool-size);
    height: var(--tool-size);
    padding: 0;
    border: none;
    background: none;
    color: var(--blue);
    cursor: pointer;
}

.tool[aria-disabled="true"] { color: var(--rule); cursor: default; }

.tool svg {
    width: 1.35rem;
    height: 1.35rem;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
}

/* A jumped-to section lands below the top edge rather than flush against
   it. Only headings the bar can reach need it. */
:is(h2, h3, h4, h5, h6)[id] { scroll-margin-top: 0.8rem; }

/* ---- checkbox lists ---- */

/* The colour and weight resets stop a resolved parent's styling leaking into
   plain children. */
ul > li:not(.cb-item) { color: var(--fg); font-weight: 400; }

/* Drawn in css, not as a unicode glyph: box characters render hairline-thin
   at any size. A 1.6px border reads at the same weight as the text and
   scales with it. */
.cb {
    position: absolute;
    left: calc(var(--rail) - 0.475em);
    top: calc(2.5px + (var(--lh) - 0.95em) / 2);
    width: 0.95em;
    height: 0.95em;
    border: 1.6px solid currentColor;
    border-radius: 3px;
}

.cb-mark-done::after {
    content: "";
    position: absolute;
    left: 0.26em;
    top: 0.03em;
    width: 0.18em;
    height: 0.42em;
    border-right: 1.9px solid currentColor;
    border-bottom: 1.9px solid currentColor;
    transform: rotate(45deg);
}

.cb-mark-dropped::after {
    content: "";
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    width: 0.52em;
    height: 1.9px;
    border-radius: 1px;
    background: currentColor;
}

/* In progress is the [.] it is written as: a dot in an otherwise open box,
   in the plain text colour. Painted as a gradient rather than a small
   rounded box, whose edge snaps to whole pixels and renders lumpy; the
   gradient's edge always anti-aliases. */
.cb-mark-progress::after {
    content: "";
    position: absolute;
    inset: 0;
    background: radial-gradient(circle, currentColor 0 0.14em, transparent 0.17em);
}

/* Colour and weight are set on the item itself, not on a child <p>: the
   wiki's lists are tight, so markdown-it emits no paragraph wrapper and the
   text is a direct child of the <li>. Both properties are stated on every
   state so a resolved parent cannot bleed into its open children. */

/* Open and in-progress share a treatment: in vim, [.] receives no special
   highlight either. */
li.cb-open, li.cb-progress { color: var(--fg); font-weight: 400; }

/* Done and dropped are both resolved, and differ only by the mark inside
   the box. Neither is dimmed and neither is struck through. */
li.cb-done, li.cb-dropped { color: var(--green); font-weight: 600; }

/* Only the page padding narrows here. The gutter and rail are rem, so they
   already follow whatever --fs is set to and need no step of their own. */
@media (max-width: 420px) {
    body { padding-top: 1.2rem; padding-inline: 0.85rem; }
}
`;
