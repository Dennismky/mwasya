import { useEffect, useRef, useState } from 'react';
import * as Blockly from 'blockly';
import { MENU, OpenDropdown, defineMwasyaBlocks } from './blocks';
import { marketOfSymbol } from './market';
import { defineDerivBlocks, pickJoinForms } from './derivBlocks';
import { fitScale } from '../lib/fit';

/**
 * Shows a Deriv Bot XML file as its real blocks, exactly as it was built, and lets the client edit it.
 * Standard blocks (numbers, variables, logic, maths, text) come from Blockly itself. Every Deriv-specific
 * block in the file gets a definition generated from the file's own structure, so any bot opens.
 */

/** Header blocks (dark navy, white text); every other block is drawn light (Deriv Bot look). */
export const SECTION_TYPES = new Set(['trade_definition', 'before_purchase', 'during_purchase', 'after_purchase', 'tick_analysis', 'block_holder', 'procedures_defnoreturn', 'procedures_defreturn']);
const colourOf = (type: string) => (SECTION_TYPES.has(type) || /^(before|after|during)_purchase$/.test(type) ? '#1B3A63' : '#E9ECF1');
const PILL_TYPES = new Set(['math_number', 'math_number_positive', 'text', 'logic_boolean', 'variables_get']);
/** Mark header blocks so their text is white (styles.css: .be .mw-head). */
function markHeads(ws: Blockly.WorkspaceSvg) {
  for (const b of ws.getAllBlocks(false)) {
    if (SECTION_TYPES.has(b.type)) b.addClass('mw-head');
    // Value-only blocks (a number, a word, true/false) are drawn as one dark pill.
    if (PILL_TYPES.has(b.type)) b.addClass('mw-pill');
  }
}
const pretty = (s: string) => s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

interface Shape { fields: Map<string, Set<string>>; values: Set<string>; statements: Set<string>; output: boolean; previous: boolean; next: boolean; order: string[] }

/** Shapes generated so far, merged across every file opened this session. */
const generated = new Map<string, Shape>();

/** Learn every block's shape (fields, inputs, connections) from how the file uses it. */
export function learnShapes(doc: Document): Map<string, Shape> {
  const shapes = new Map<string, Shape>();
  for (const b of Array.from(doc.getElementsByTagName('block')).concat(Array.from(doc.getElementsByTagName('shadow')))) {
    const type = b.getAttribute('type') ?? '';
    if (!type) continue;
    const s: Shape = shapes.get(type) ?? { fields: new Map<string, Set<string>>(), values: new Set<string>(), statements: new Set<string>(), output: false, previous: false, next: false, order: [] };
    const parent = b.parentElement?.tagName;
    if (parent === 'value') s.output = true;
    if (parent === 'statement' || parent === 'next') s.previous = true;
    for (const c of Array.from(b.children)) {
      const name = c.getAttribute('name') ?? '';
      if (c.tagName === 'field' && name) { if (!s.fields.has(name)) s.order.push(`f:${name}`); s.fields.set(name, (s.fields.get(name) ?? new Set()).add(c.textContent ?? '')); }
      if (c.tagName === 'value' && name) { if (!s.values.has(name)) s.order.push(`v:${name}`); s.values.add(name); }
      if (c.tagName === 'statement' && name) { if (!s.statements.has(name)) s.order.push(`s:${name}`); s.statements.add(name); }
      if (c.tagName === 'next') s.next = true;
    }
    shapes.set(type, s);
  }
  return shapes;
}

/**
 * Some bot files (exported by other tools) leave out the <mutation> that tells Blockly how many branches or slots a block has,
 * e.g. an if block using IF1 / DO1 / ELSE with no <mutation elseif="1" else="1">. Blockly would then build a plain one-branch
 * block and silently drop every block in the missing branches (and they would be lost on save). Rebuild the mutation from
 * the inputs the file actually uses, so every block appears. A mutation that already covers the inputs is left alone.
 */
export function repairMutations(doc: Document) {
  const used = (b: Element, re: RegExp) => {
    let max = -1;
    for (const c of Array.from(b.children)) { const m = (c.getAttribute('name') ?? '').match(re); if (m && (c.tagName === 'value' || c.tagName === 'statement')) max = Math.max(max, Number(m[1])); }
    return max;
  };
  const mutation = (b: Element) => {
    let m = Array.from(b.children).find((c) => c.tagName === 'mutation');
    if (!m) { m = doc.createElementNS(b.namespaceURI, 'mutation'); b.insertBefore(m, b.firstChild); }
    return m;
  };
  for (const b of Array.from(doc.getElementsByTagName('block')).concat(Array.from(doc.getElementsByTagName('shadow')))) {
    const type = b.getAttribute('type');
    if (type === 'controls_if') {
      const branches = Math.max(used(b, /^IF(\d+)$/), used(b, /^DO(\d+)$/));
      const hasElse = Array.from(b.children).some((c) => c.tagName === 'statement' && c.getAttribute('name') === 'ELSE');
      const m = mutation(b);
      if (branches > Number(m.getAttribute('elseif') ?? 0)) m.setAttribute('elseif', String(branches));
      if (hasElse) m.setAttribute('else', '1');
      if (!m.attributes.length) m.remove();
    } else if (type === 'text_join' || type === 'lists_create_with') {
      const items = used(b, /^ADD(\d+)$/) + 1;
      const m = Array.from(b.children).find((c) => c.tagName === 'mutation');
      if (!m) { if (items > 0) mutation(b).setAttribute('items', String(items)); }
      else if (items > Number(m.getAttribute('items') ?? 0)) m.setAttribute('items', String(items));
    }
  }
}

type BlockDef = { init: (this: Blockly.Block) => void; [k: string]: unknown };
/** Our own / Blockly's definition of a block before any file added pieces to it. */
const originals = new Map<string, BlockDef>();
/** Pieces bot files needed on top of those definitions, merged across every file opened this session. */
const additions = new Map<string, Shape>();

/** A field the file uses that the definition lacks: a dropdown if the file shows several words, else a text box. */
function fieldFor(seen: string[]): Blockly.Field {
  return seen.length > 1 && seen.every((v) => /^[A-Za-z_]+$/.test(v))
    ? new OpenDropdown(seen.map((v) => [pretty(v), v] as [string, string]))
    : new Blockly.FieldTextInput(seen[0] ?? '');
}

/** Add whatever the file uses but the block does not have yet (extra fields, inputs, connections). Nothing is removed. */
function fillMissing(b: Blockly.Block, s: Shape) {
  for (const key of s.order) {
    const name = key.slice(2);
    if (key.startsWith('f:')) { if (!b.getField(name)) b.appendDummyInput().appendField(pretty(name)).appendField(fieldFor([...(s.fields.get(name) ?? [])]), name); }
    else if (!b.getInput(name)) { if (key.startsWith('v:')) b.appendValueInput(name).appendField(pretty(name)); else b.appendStatementInput(name).appendField(pretty(name)); }
  }
  if (b.outputConnection) return;
  if (s.output && !b.previousConnection && !b.nextConnection) { b.setOutput(true); return; }
  if (s.previous && !b.previousConnection) b.setPreviousStatement(true);
  if (s.next && !b.nextConnection) b.setNextStatement(true);
}

function merge(a: Shape | undefined, b: Shape): Shape {
  if (!a) return b;
  const fields = new Map(a.fields);
  b.fields.forEach((v, k) => fields.set(k, new Set([...(fields.get(k) ?? []), ...v])));
  return {
    fields, values: new Set([...a.values, ...b.values]), statements: new Set([...a.statements, ...b.statements]),
    output: a.output || b.output, previous: a.previous || b.previous, next: a.next || b.next,
    order: [...a.order, ...b.order.filter((k) => !a.order.includes(k))],
  };
}

export function defineShapes(found: Map<string, Shape>) {
  for (const [type, shape] of found) {
    const known = originals.get(type) ?? (Blockly.Blocks[type] as BlockDef | undefined);
    if (known && !generated.has(type)) {
      // Blocks that reshape themselves from the file (if/else-if/else, join, lists, functions) are already exact: keep them.
      if (known.domToMutation || known.loadExtraState || known.mutationToDom || known.saveExtraState) continue;
      // Our blocks and Blockly's keep their look; anything extra the file uses is added on, so nothing is lost.
      originals.set(type, known);
      const s = merge(additions.get(type), shape);
      additions.set(type, s);
      Blockly.Blocks[type] = { ...known, init(this: Blockly.Block) { known.init.call(this); fillMissing(this, s); } };
      continue;
    }
    // Blocks we have never seen are drawn from the file's own structure.
    const s = merge(generated.get(type), shape);
    generated.set(type, s);
    Blockly.Blocks[type] = {
      init(this: Blockly.Block) {
        this.appendDummyInput().appendField(pretty(type));
        for (const key of s.order) {
          const name = key.slice(2);
          if (key.startsWith('f:')) {
            const seen = [...(s.fields.get(name) ?? [])];
            const field = seen.length > 1 && seen.every((v) => /^[A-Za-z_]+$/.test(v))
              ? new OpenDropdown(seen.map((v) => [pretty(v), v] as [string, string]))
              : new Blockly.FieldTextInput(seen[0] ?? '');
            this.appendDummyInput().appendField(pretty(name)).appendField(field, name);
          } else if (key.startsWith('v:')) this.appendValueInput(name).appendField(pretty(name));
          else this.appendStatementInput(name).appendField(pretty(name));
        }
        if (s.output) this.setOutput(true);
        else { if (s.previous) this.setPreviousStatement(true); if (s.next || s.previous) this.setNextStatement(true); }
        this.setColour(colourOf(type));
        this.setInputsInline(s.values.size <= 2 && s.statements.size === 0 && s.fields.size <= 2);
      },
    };
  }
}

// A step that holds a value block a file placed in a chain of steps (some bot makers do that). Only used when a file
// would otherwise fail to draw; the runner evaluates what is inside it.
const HOLDER = 'mw_value_holder';
function defineHolder() {
  if (Blockly.Blocks[HOLDER]) return;
  Blockly.Blocks[HOLDER] = {
    init(this: Blockly.Block) {
      this.appendValueInput('VALUE').appendField('Value');
      this.setPreviousStatement(true); this.setNextStatement(true); this.setColour('#E9ECF1');
      this.setTooltip('This value block was placed between steps in the original file.');
    },
  };
}

/** Wrap every value-shaped block that sits in a chain of steps in a holder step, so Blockly can draw it. */
function holdMisplaced(root: Element): number {
  const doc = root.ownerDocument;
  const probe = new Blockly.Workspace();
  const hasOutput = new Map<string, boolean>();
  const outputOf = (type: string) => {
    if (!hasOutput.has(type)) {
      let out = false;
      try { if (Blockly.Blocks[type]) out = !!probe.newBlock(type).outputConnection; } catch { /* unknown or broken definition */ }
      hasOutput.set(type, out);
    }
    return hasOutput.get(type)!;
  };
  let n = 0;
  for (const b of Array.from(root.getElementsByTagName('block'))) {
    const parent = b.parentElement?.tagName;
    const inChain = parent === 'statement' || parent === 'next' || Array.from(b.children).some((c) => c.tagName === 'next');
    if (!inChain || !outputOf(b.getAttribute('type') ?? '')) continue;
    const holder = doc.createElementNS(b.namespaceURI, 'block');
    holder.setAttribute('type', HOLDER);
    for (const a of ['x', 'y', 'disabled']) { const v = b.getAttribute(a); if (v !== null) { holder.setAttribute(a, v); b.removeAttribute(a); } }
    const next = Array.from(b.children).find((c) => c.tagName === 'next');
    b.parentNode!.replaceChild(holder, b);
    const value = doc.createElementNS(b.namespaceURI, 'value');
    value.setAttribute('name', 'VALUE');
    value.appendChild(b);
    holder.appendChild(value);
    if (next) holder.appendChild(next); // the steps after it stay after it
    n++;
  }
  probe.dispose();
  return n;
}

/**
 * Put a bot file on the workspace. Files that load normally load exactly as before. Only if Blockly refuses the file:
 * 1. value blocks placed between steps are wrapped in a "Value" step and the file is tried again;
 * 2. still refused: each top stack is loaded on its own, so one broken stack never hides the whole bot.
 * Returns how many top stacks could not be drawn (0 almost always).
 */
export function loadBotDom(dom: Element, ws: Blockly.Workspace): number {
  try { Blockly.Xml.domToWorkspace(dom, ws); return 0; } catch (first) { ws.clear(); console.warn('Bot file: retrying', (first as Error).message); }
  defineHolder();
  const fixed = dom.cloneNode(true) as Element; // the original file stays untouched
  holdMisplaced(fixed);
  try { Blockly.Xml.domToWorkspace(fixed, ws); return 0; } catch { ws.clear(); }
  let skipped = 0;
  const vars = Array.from(fixed.children).find((c) => c.tagName === 'variables');
  if (vars) { try { Blockly.Xml.domToVariables(vars, ws); } catch { /* variables are created on use anyway */ } }
  for (const top of Array.from(fixed.children)) {
    if (top.tagName !== 'block') continue;
    try { Blockly.Xml.domToBlock(top, ws); } catch { skipped++; }
  }
  return skipped;
}

/** Each trade type and its two contracts (Deriv Bot's pairs). */
const PAIRS: Record<string, [string, string]> = {
  overunder: ['DIGITOVER', 'DIGITUNDER'], matchesdiffers: ['DIGITMATCH', 'DIGITDIFF'], evenodd: ['DIGITEVEN', 'DIGITODD'], risefall: ['CALL', 'PUT'],
};
const pairOf = (contract: string) => Object.keys(PAIRS).find((k) => PAIRS[k].includes(contract));

/**
 * Keep Trade type, Contract type and every Purchase block in step, like Deriv Bot: pick Matches anywhere and the bot
 * buys Matches (it used to be possible to set Contract type to Matches while the Purchase block still said Differs).
 */
export function keepContractsInStep(ws: Blockly.Workspace) {
  let busy = false;
  const set = (b: Blockly.Block, field: string, v: string) => { const f = b.getField(field); if (f && f.getValue() !== v) f.setValue(v); };
  ws.addChangeListener((e) => {
    if (busy || e.type !== Blockly.Events.BLOCK_CHANGE) return;
    const ev = e as Blockly.Events.BlockChange;
    if (ev.element !== 'field' || !ev.blockId) return;
    const b = ws.getBlockById(ev.blockId);
    if (!b) return;
    const v = String(ev.newValue ?? '');
    const all = (type: string) => ws.getAllBlocks(false).filter((x) => x.type === type);
    const types = all('trade_definition_tradetype'), contracts = all('trade_definition_contracttype'), buys = all('purchase');
    const choose = (contract: string, setTypeList: boolean) => {
      const pair = pairOf(contract);
      if (pair) for (const t of types) { set(t, 'TRADETYPECAT_LIST', pair === 'risefall' ? 'callput' : 'digits'); set(t, 'TRADETYPE_LIST', pair); }
      if (setTypeList) for (const c of contracts) set(c, 'TYPE_LIST', contract);
      else for (const c of contracts) { const cur = String(c.getFieldValue('TYPE_LIST') ?? ''); if (cur !== 'both' && cur !== contract) set(c, 'TYPE_LIST', contract); }
      for (const p of buys) set(p, 'PURCHASE_LIST', contract);
    };
    busy = true;
    Blockly.Events.setGroup(ev.group || true);
    try {
      if (b.type === 'trade_definition_contracttype' && ev.name === 'TYPE_LIST' && v !== 'both') choose(v, true);
      else if (b.type === 'purchase' && ev.name === 'PURCHASE_LIST') {
        // Contract type "Both" keeps Both: the bot may still buy either; only a single contract type follows the Purchase block.
        const pair = pairOf(v);
        if (pair) for (const t of types) { set(t, 'TRADETYPECAT_LIST', pair === 'risefall' ? 'callput' : 'digits'); set(t, 'TRADETYPE_LIST', pair); }
        for (const c of contracts) { const cur = String(c.getFieldValue('TYPE_LIST') ?? ''); if (cur !== 'both' && cur !== v) set(c, 'TYPE_LIST', v); }
        // Other Purchase blocks keep their own choice when Contract type is Both (a bot may buy Over in one place, Under in another).
        if (contracts.every((c) => c.getFieldValue('TYPE_LIST') !== 'both')) for (const p of buys) set(p, 'PURCHASE_LIST', v);
      } else if (b.type === 'trade_definition_tradetype' && ev.name === 'TRADETYPE_LIST' && PAIRS[v]) {
        const cur = String(buys[0]?.getFieldValue('PURCHASE_LIST') ?? contracts[0]?.getFieldValue('TYPE_LIST') ?? '');
        if (!PAIRS[v].includes(cur)) choose(PAIRS[v][0], false);
      }
    } finally { Blockly.Events.setGroup(false); busy = false; }
  });
}

export interface EditorApi {
  ws: Blockly.WorkspaceSvg; xml: () => string; showBlocks: (types: string[]) => void; tidy: () => void;
  /** Trade this contract everywhere: Trade type, Contract type and every Purchase block. */
  setContract: (contract: string) => void;
  /** Put the bot on this market (every Market block). */
  setMarket: (symbol: string) => void;
  /** Readable size, scrolled to the top-left. */
  home: () => void;
  /** Open one block menu category (index in MENU) as the slide-out list, or close it with -1. */
  openMenu: (index: number) => void;
}

/**
 * Bots drawn elsewhere (Deriv Bot's bigger blocks) can land on top of each other here. When any top-level groups overlap,
 * lay them out again in tidy columns, keeping their original left-to-right / top-to-bottom order. Bots that already fit stay as they are.
 */
// EDIT HERE: spacing between block groups after an automatic re-layout (workspace units).
const GAP_Y = 36, GAP_X = 56, SAME_COLUMN = 160;
export function untangle(ws: Blockly.WorkspaceSvg): boolean {
  const tops = ws.getTopBlocks(false).filter((b) => !b.isInsertionMarker());
  const rects = tops.map((b) => ({ b, r: b.getBoundingRectangle(), xy: b.getRelativeToSurfaceXY() }));
  const hit = rects.some((a, i) => rects.some((c, j) => j > i && a.r.left < c.r.right && c.r.left < a.r.right && a.r.top < c.r.bottom && c.r.top < a.r.bottom));
  if (!hit) return false;
  rects.sort((a, c) => a.xy.x - c.xy.x || a.xy.y - c.xy.y);
  const cols: (typeof rects)[] = [];
  for (const it of rects) {
    const col = cols[cols.length - 1];
    if (col && it.xy.x - col[0].xy.x < SAME_COLUMN) col.push(it); else cols.push([it]);
  }
  let x = 0;
  for (const col of cols) {
    col.sort((a, c) => a.xy.y - c.xy.y);
    let y = 0, widest = 0;
    for (const { b, r, xy } of col) {
      const offX = xy.x - r.left, offY = xy.y - r.top; // block origin vs. its visible box (hats, outputs)
      b.moveBy(x + offX - xy.x, y + offY - xy.y);
      y += r.bottom - r.top + GAP_Y;
      widest = Math.max(widest, r.right - r.left);
    }
    x += widest + GAP_X;
  }
  return true;
}

/**
 * Phones: put every block group in one column (Trade parameters, Purchase, …, Restart), one under the other, so nothing
 * sits off to the side of a narrow screen. Groups keep their reading order: column by column, top to bottom.
 */
// EDIT HERE: below this screen width (px) a bot's groups are stacked in one column.
const ONE_COLUMN_BELOW = 700;
export function stackForPhone(ws: Blockly.WorkspaceSvg): boolean {
  if (window.innerWidth >= ONE_COLUMN_BELOW) return false;
  const tops = ws.getTopBlocks(false).filter((b) => !b.isInsertionMarker());
  if (tops.length < 2) return false;
  const rects = tops.map((b) => ({ b, r: b.getBoundingRectangle(), xy: b.getRelativeToSurfaceXY() }));
  rects.sort((a, c) => a.xy.x - c.xy.x || a.xy.y - c.xy.y);
  const cols: (typeof rects)[] = [];
  for (const it of rects) { const col = cols[cols.length - 1]; if (col && it.xy.x - col[0].xy.x < SAME_COLUMN) col.push(it); else cols.push([it]); }
  if (cols.length < 2) return false;
  let y = 0;
  for (const col of cols) {
    col.sort((a, c) => a.xy.y - c.xy.y);
    for (const { b, r } of col) {
      b.moveBy(-r.left, y - r.top); // its visible left edge to 0, its top to y
      y += r.bottom - r.top + GAP_Y;
    }
  }
  return true;
}

/**
 * Open a bot the way Deriv Bot does: readable block size, starting at the top-left (Trade parameters first).
 * Small bots that fit are shown whole; big bots are never shrunk until their text can't be read.
 */
// EDIT HERE: the smallest and largest zoom a bot opens at.
const MIN_OPEN_SCALE = 0.72, MAX_OPEN_SCALE = 0.95;
// EDIT HERE (phones): a bot opens scaled to the screen's width, never smaller / larger than this.
const PHONE_MIN_SCALE = 0.42, PHONE_MAX_SCALE = 0.62;
export function showStart(ws: Blockly.WorkspaceSvg) {
  if (window.innerWidth < 700) {
    // Phones: the widest block fits the screen's width (no sideways scrolling to read a line), starting at the top.
    const width = ws.getMetricsManager().getContentMetrics(true).width; // in block units, whatever the zoom
    const screen = ws.getMetricsManager().getSvgMetrics().width;
    if (width > 0 && screen > 0) {
      ws.setScale(Math.min(PHONE_MAX_SCALE, Math.max(PHONE_MIN_SCALE, (screen - 16) / width)));
      const c = ws.getMetricsManager().getContentMetrics();
      ws.scroll(8 - c.left, 8 - c.top);
      return;
    }
  }
  ws.zoomToFit();
  const fit = fitScale(); // blocks follow the site's scale, so they don't look oversized next to everything else
  ws.setScale(Math.min(MAX_OPEN_SCALE * fit, Math.max(ws.getScale(), (window.innerWidth < 700 ? 0.5 : MIN_OPEN_SCALE) * fit)));
  const c = ws.getMetricsManager().getContentMetrics();
  const v = ws.getMetricsManager().getViewMetrics();
  if (c.width <= v.width && c.height <= v.height) { ws.scrollCenter(); return; }
  ws.scroll(24 - c.left, 24 - c.top);
}

/**
 * `fixed`: a mentor's bot. The client may change the values inside the blocks (numbers, choices, text) but not the bot
 * itself: no block menu, and blocks cannot be moved, deleted, duplicated or added.
 */
export default function BlockEditor({ xml, onChange, locked, fixed, onReady }: {
  xml: string; onChange: (xml: string) => void; locked?: boolean; fixed?: boolean; onReady?: (api: EditorApi | null) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const readyRef = useRef(onReady);
  readyRef.current = onReady;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    setError('');
    let workspace: Blockly.WorkspaceSvg | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const save = () => { timer = undefined; if (!workspace) return; try { changeRef.current(Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(workspace))); } catch { /* workspace already closed */ } };
    try {
      defineMwasyaBlocks();
      defineDerivBlocks(); // Deriv Bot's other blocks, worded as Deriv Bot shows them
      const dom = Blockly.utils.xml.textToDom(xml);
      repairMutations(dom.ownerDocument);
      // Deriv's "set text/list to create … with" or Blockly's join: draw the form this file uses.
      for (const type of pickJoinForms(dom.ownerDocument)) { originals.delete(type); additions.delete(type); }
      defineShapes(learnShapes(dom.ownerDocument));
      const dark = !!el.closest('.tp-dark');
      // The block menu itself is hidden (see .be .blocklyToolbox in styles.css): Bot Builder's "Blocks" dropdown opens
      // each category instead, so the bot gets the whole workspace.
      workspace = Blockly.inject(el, {
        // Blockly's own pictures (trash can, cursors) served from this site; its default host is blocked by our security policy.
        media: '/blockly-media/',
        trashcan: !fixed, sounds: false, renderer: 'zelos', move: { scrollbars: true, drag: true, wheel: true },
        zoom: { controls: false, wheel: true, startScale: 0.85 * fitScale(), maxScale: 2, minScale: 0.3 },
        grid: { spacing: 24, length: 2, colour: dark ? '#263041' : '#E3E7EE', snap: true },
        toolbox: fixed ? undefined : {
          kind: 'categoryToolbox',
          // EDIT HERE: block menu categories come from MENU in blocks.ts. Variables and Functions are Blockly's own (with Create buttons).
          contents: MENU.map((m) => (m.id === 'vars' || m.id === 'funcs'
            ? { kind: 'category', name: m.name, colour: m.colour, custom: m.id === 'vars' ? 'VARIABLE' : 'PROCEDURE' }
            : { kind: 'category', name: m.name, colour: m.colour, contents: m.blocks.map((type) => ({ kind: 'block', type })) })),
        },
        theme: Blockly.Theme.defineTheme(dark ? 'mw-dark' : 'mw-light', {
          name: dark ? 'mw-dark' : 'mw-light', base: Blockly.Themes.Classic,
          // EDIT HERE: blue and white — every core block family in its own shade of blue (no pink, green or brown).
          // EDIT HERE: Deriv Bot look: every core block family has a light body (dark text, dark pills: see .be in styles.css).
          blockStyles: Object.fromEntries(['logic_blocks', 'loop_blocks', 'math_blocks', 'text_blocks', 'list_blocks', 'variable_blocks', 'variable_dynamic_blocks', 'colour_blocks']
            .map((k) => [k, { colourPrimary: '#E9ECF1', colourSecondary: '#DDE2E9', colourTertiary: '#C3CAD5' }])
            .concat([['procedure_blocks', { colourPrimary: '#1B3A63', colourSecondary: '#2A4E7E', colourTertiary: '#102844' }]])),
          categoryStyles: {},
          componentStyles: {
            workspaceBackgroundColour: dark ? '#0B0D12' : '#FFFFFF', scrollbarColour: '#94A3B8',
            toolboxBackgroundColour: dark ? '#0E1C33' : '#FFFFFF', toolboxForegroundColour: dark ? '#E6ECF5' : '#0B1F3A',
            flyoutBackgroundColour: dark ? '#12223B' : '#F1F4F9', flyoutOpacity: 0.97,
          },
        }),
      });
      const skipped = loadBotDom(dom, workspace);
      if (skipped) setError(`${skipped} part${skipped > 1 ? 's' : ''} of this bot file could not be drawn and ${skipped > 1 ? 'were' : 'was'} left out.`);
      markHeads(workspace);
      if (!stackForPhone(workspace)) untangle(workspace);
      keepContractsInStep(workspace);
      Blockly.svgResize(workspace); // the menu column is hidden: give its width to the bot
      if (fixed) {
        for (const b of workspace.getAllBlocks(false)) { b.setMovable(false); b.setDeletable(false); b.contextMenu = false; }
        workspace.configureContextMenu = (items) => { items.length = 0; };
      }
      showStart(workspace);
      const w = workspace;
      readyRef.current?.({
        ws: w,
        tidy: () => { if (!untangle(w)) w.cleanUp(); },
        home: () => showStart(w),
        openMenu: (index) => {
          const tb = w.getToolbox();
          if (!tb) return;
          if (index < 0) { tb.clearSelection(); return; }
          tb.clearSelection();
          tb.selectItemByPosition(index);
        },
        xml: () => Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(w)),
        showBlocks: (types) => w.getToolbox()?.getFlyout()?.show({ kind: 'flyoutToolbox', contents: types.map((type) => ({ kind: 'block', type })) }),
        setContract: (contract) => {
          const pair = pairOf(contract);
          for (const b of w.getAllBlocks(false)) {
            if (b.type === 'trade_definition_tradetype' && pair) { b.getField('TRADETYPECAT_LIST')?.setValue(pair === 'risefall' ? 'callput' : 'digits'); b.getField('TRADETYPE_LIST')?.setValue(pair); }
            if (b.type === 'trade_definition_contracttype') b.getField('TYPE_LIST')?.setValue(contract);
            if (b.type === 'purchase') b.getField('PURCHASE_LIST')?.setValue(contract);
          }
        },
        setMarket: (symbol) => {
          const [market, sub] = marketOfSymbol(symbol);
          for (const b of w.getAllBlocks(false)) {
            if (b.type !== 'trade_definition_market' || b.getFieldValue('SYMBOL_LIST') === symbol) continue;
            b.getField('MARKET_LIST')?.setValue(market); b.getField('SUBMARKET_LIST')?.setValue(sub); b.getField('SYMBOL_LIST')?.setValue(symbol);
          }
        },
      });
      // Every change is saved (in this browser) shortly after the client stops editing, and at once when they leave.
      workspace.addChangeListener((e) => {
        if (e.type === Blockly.Events.BLOCK_CREATE && workspace) markHeads(workspace);
        if (e.isUiEvent) return;
        clearTimeout(timer);
        timer = setTimeout(save, 300);
      });
    } catch (e) {
      setError(`This bot file could not be drawn: ${(e as Error).message}`);
    }
    const ro = new ResizeObserver(() => { if (workspace) Blockly.svgResize(workspace); });
    ro.observe(el);
    return () => { ro.disconnect(); if (timer) { clearTimeout(timer); save(); } readyRef.current?.(null); workspace?.dispose(); };
  }, [xml, fixed]);

  return (
    <div className={`be ${fixed ? 'be-fixed' : ''}`}>
      <div className="be-ws" ref={box} />
      {locked
        ? <div className="be-lock" aria-live="polite">Bot running · blocks are locked</div>
        : fixed && <div className="be-lock be-lock-soft" aria-live="polite">🔒 Mentor bot · you can change the values, not the blocks</div>}
      {error && <p className="error be-err">{error}</p>}
    </div>
  );
}
