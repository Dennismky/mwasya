import { DEFAULT_CONFIG, type BotConfig } from './botEngine';

/** One number the bot file sets at start-up (Stake, Martingale, Target Profit…). */
export interface XmlParam { name: string; value: number; role?: 'stake' | 'multiplier' | 'takeProfit' | 'stopLoss' | 'prediction' }
export interface LoadedBot { name: string; config: BotConfig; params: XmlParam[]; notes: string[]; xml: string }

const SUPPORTED = ['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF', 'DIGITEVEN', 'DIGITODD', 'CALL', 'PUT'];

const roleOf = (name: string): XmlParam['role'] => {
  const n = name.toLowerCase();
  if (/martin|multipl|factor/.test(n)) return 'multiplier';
  if (/target|take ?profit|expected ?profit|^tp$|profit ?target/.test(n)) return 'takeProfit';
  if (/stop ?loss|max ?loss|^sl$|^loss$|loss ?limit/.test(n)) return 'stopLoss';
  if (/prediction|barrier|digit/.test(n)) return 'prediction';
  if (/^(initial |init |first |base )?stake|amount/.test(n)) return 'stake';
  return undefined;
};

/** Name of the setting that edits the digit the bot really trades (the Prediction box of Trade options). */
export const TRADE_PREDICTION = 'Prediction (trade)';
const PREDICTION_TYPES = ['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF'];

/** The Prediction box of the (first enabled) Trade options block, and what it holds. */
function predictionBox(doc: Document) {
  const o = Array.from(doc.getElementsByTagName('block')).find((b) => b.getAttribute('type') === 'trade_definition_tradeoptions' && b.getAttribute('disabled') !== 'true');
  const box = o && Array.from(o.children).find((c) => c.tagName === 'value' && c.getAttribute('name') === 'PREDICTION');
  const kids = box ? Array.from(box.children) : [];
  const real = kids.find((c) => c.tagName === 'block') ?? kids.find((c) => c.tagName === 'shadow');
  return { o, box, kids, real };
}

/**
 * The digit a digit bot really trades: a number in the Prediction box, or the variable that box reads.
 * (Bots often also have a variable called "Prediction" that the trade never uses; editing that changed nothing.)
 */
export function tradePrediction(xml: string): { kind: 'box'; value: number } | { kind: 'var'; name: string } | null {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const { real } = predictionBox(doc);
  if (!real) return null;
  const t = real.getAttribute('type');
  const f = (n: string) => Array.from(real.children).find((c) => c.tagName === 'field' && c.getAttribute('name') === n)?.textContent?.trim() ?? '';
  if (t === 'math_number' || t === 'math_number_positive' || t === 'text') { const v = Number(f(t === 'text' ? 'TEXT' : 'NUM')); return Number.isFinite(v) ? { kind: 'box', value: v } : null; }
  if (t === 'variables_get') return f('VAR') ? { kind: 'var', name: f('VAR') } : null;
  return null;
}

/** Put this digit in the Prediction box (the number the trade uses; a variable the box reads is changed instead). */
export function setXmlPrediction(xml: string, value: number): string {
  const p = tradePrediction(xml);
  if (p?.kind === 'var') return setXmlVariable(xml, p.name, value);
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const { o, box, kids } = predictionBox(doc);
  if (!o) return xml;
  const nums = kids.filter((c) => ['math_number', 'math_number_positive', 'text'].includes(c.getAttribute('type') ?? ''));
  if (nums.length) {
    for (const el of nums) {
      const f = Array.from(el.children).find((c) => c.tagName === 'field' && (c.getAttribute('name') === 'NUM' || c.getAttribute('name') === 'TEXT'));
      if (f) f.textContent = String(value);
    }
  } else {
    const v = box ?? o.appendChild(doc.createElementNS(o.namespaceURI, 'value'));
    v.setAttribute('name', 'PREDICTION');
    const sh = doc.createElementNS(o.namespaceURI, 'shadow'); sh.setAttribute('type', 'math_number_positive');
    const f = doc.createElementNS(o.namespaceURI, 'field'); f.setAttribute('name', 'NUM'); f.textContent = String(value);
    sh.appendChild(f); v.insertBefore(sh, v.firstChild);
  }
  return new XMLSerializer().serializeToString(doc);
}

/** Reads a Deriv Bot (Blockly) XML file: market, contract, duration, stake, martingale, take profit, stop loss. */
export function parseDerivXml(xml: string, fileName = 'Imported bot'): LoadedBot {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  if (doc.getElementsByTagName('parsererror').length || !doc.getElementsByTagName('block').length) throw new Error('This is not a Deriv Bot XML file.');

  const all = (tag: string) => Array.from(doc.getElementsByTagName(tag));
  const field = (name: string, root: Element | Document = doc) => Array.from(root.getElementsByTagName('field')).find((f) => f.getAttribute('name') === name)?.textContent?.trim() ?? '';
  const childBlock = (el: Element | undefined) => { if (!el) return undefined; const k = Array.from(el.children); return k.find((c) => c.tagName === 'block') ?? k.find((c) => c.tagName === 'shadow'); };
  const blocks = (type: string) => all('block').filter((b) => b.getAttribute('type') === type);

  // Start-up value of every variable: the first `set X to <number>` in the file.
  const initial = new Map<string, { name: string; value: number }>();
  for (const b of blocks('variables_set')) {
    const v = Array.from(b.children).find((c) => c.tagName === 'field' && c.getAttribute('name') === 'VAR');
    const id = v?.getAttribute('id') ?? v?.textContent ?? '';
    if (!id || initial.has(id)) continue;
    const val = childBlock(Array.from(b.children).find((c) => c.tagName === 'value' && c.getAttribute('name') === 'VALUE'));
    if (val?.getAttribute('type') === 'math_number') {
      const n = Number(field('NUM', val));
      if (Number.isFinite(n)) initial.set(id, { name: (v?.textContent ?? '').trim(), value: n });
    }
  }
  const num = (block: Element | undefined): number | null => {
    if (!block) return null;
    const t = block.getAttribute('type');
    if (t === 'math_number' || t === 'math_number_positive') { const n = Number(field('NUM', block)); return Number.isFinite(n) ? n : null; }
    if (t === 'variables_get') {
      const f = Array.from(block.getElementsByTagName('field')).find((x) => x.getAttribute('name') === 'VAR');
      return initial.get(f?.getAttribute('id') ?? f?.textContent ?? '')?.value ?? null;
    }
    return null;
  };
  const input = (name: string) => {
    const v = all('value').find((x) => x.getAttribute('name') === name);
    return num(childBlock(v));
  };

  const cfg: BotConfig = { ...DEFAULT_CONFIG, entryDigit: null, maxRuns: 0, recoveryMode: 'multiply' };
  const notes: string[] = [];

  const symbol = field('SYMBOL_LIST');
  if (symbol) cfg.symbol = symbol;
  const contract = field('PURCHASE_LIST') || field('TYPE_LIST').toUpperCase();
  if (SUPPORTED.includes(contract)) cfg.contract = contract as BotConfig['contract'];
  else if (contract) notes.push(`Contract ${contract} is not supported here. Using ${cfg.contract}.`);
  const unit = field('DURATIONTYPE_LIST');
  if (unit && unit !== 't') notes.push('This bot uses a time duration. It runs here in ticks.');
  const dur = input('DURATION');
  if (dur && dur >= 1) cfg.ticks = Math.min(10, Math.round(dur));
  const pred = input('PREDICTION');
  if (pred !== null) cfg.prediction = Math.max(0, Math.min(9, Math.round(pred)));
  const amount = input('AMOUNT');
  if (amount && amount > 0) cfg.stake = amount;

  const params: XmlParam[] = [];
  for (const { name, value } of initial.values()) {
    if (!name || /^text\d*$|^i$|^j$/i.test(name)) continue;
    const role = roleOf(name);
    params.push({ name, value, role });
    if (role === 'multiplier' && value > 1) { cfg.multiplier = value; cfg.recovery = true; }
    if (role === 'takeProfit' && value > 0) cfg.takeProfit = value;
    if (role === 'stopLoss' && value > 0) cfg.stopLoss = value;
    if (role === 'stake' && !(amount && amount > 0) && value > 0) cfg.stake = value;
  }

  // Recovery written as "change Stake by |last profit| × k": next stake adds the loss.
  for (const b of blocks('math_change')) {
    const delta = Array.from(b.children).find((c) => c.tagName === 'value' && c.getAttribute('name') === 'DELTA');
    if (!delta || !Array.from(delta.getElementsByTagName('block')).some((x) => x.getAttribute('type') === 'read_details')) continue;
    const k = Array.from(delta.getElementsByTagName('block')).filter((x) => x.getAttribute('type') === 'math_number').map((x) => Number(field('NUM', x))).find((n) => n > 0 && n <= 10) ?? 1;
    cfg.recovery = true; cfg.recoveryMode = 'add'; cfg.multiplier = k;
    params.push({ name: 'Loss recovery', value: k, role: 'multiplier' });
    break;
  }

  // Martingale written as "stake × 2" after a loss, without a named variable.
  if (!params.some((p) => p.role === 'multiplier')) {
    for (const b of blocks('math_arithmetic')) {
      if (field('OP', b) !== 'MULTIPLY') continue;
      const sides = Array.from(b.children).filter((c) => c.tagName === 'value').map((v) => num(childBlock(v)));
      const m = sides.find((x) => x !== null && x > 1 && x <= 10);
      if (m) { cfg.multiplier = m; cfg.recovery = true; params.push({ name: 'Martingale', value: m, role: 'multiplier' }); break; }
    }
  }
  if (!params.some((p) => p.role === 'multiplier')) cfg.recovery = false;

  cfg.stake = Math.max(0.35, Number(cfg.stake.toFixed(2)));
  if (cfg.recovery) cfg.maxStake = cfg.recoveryMode === 'add' ? Number((cfg.stopLoss > 0 ? cfg.stopLoss / 2 : cfg.stake * 20).toFixed(2)) : Number((cfg.stake * cfg.multiplier ** 5).toFixed(2));
  if (!(cfg.stopLoss > 0)) { cfg.stopLoss = Number((cfg.stake * 20).toFixed(2)); notes.push('No stop loss in the file. One was added.'); }
  if (cfg.recovery && cfg.recoveryMode !== 'add' && cfg.multiplier > 5) { notes.push(`Martingale ×${cfg.multiplier} lowered to ×5.`); cfg.multiplier = 5; }

  // A "prediction"-like variable the bot never reads is hidden: changing it would change nothing (it misled clients).
  const read = new Set(blocks('variables_get').map((b) => (Array.from(b.children).find((c) => c.tagName === 'field' && c.getAttribute('name') === 'VAR')?.textContent ?? '').trim()));
  for (let i = params.length - 1; i >= 0; i--) if (params[i].role === 'prediction' && !read.has(params[i].name)) params.splice(i, 1);

  // The digit a digit bot really trades comes first, so clients change THAT number (see tradePrediction).
  if (PREDICTION_TYPES.includes(cfg.contract)) {
    const tp = tradePrediction(xml);
    if (tp?.kind === 'box') params.unshift({ name: TRADE_PREDICTION, value: tp.value, role: 'prediction' });
    else if (tp?.kind === 'var') {
      const i = params.findIndex((x) => x.name === tp.name);
      if (i > 0) params.unshift(...params.splice(i, 1));
    }
  }

  return { name: fileName.replace(/\.xml$/i, '').replace(/[$_]+/g, ' ').trim() || 'Imported bot', config: cfg, params, notes, xml };
}

/** Change a bot's start-up value (e.g. Stake = 2) inside the XML: the first "set <name> to <number>". */
export function setXmlVariable(xml: string, name: string, value: number): string {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  for (const b of Array.from(doc.getElementsByTagName('block'))) {
    if (b.getAttribute('type') !== 'variables_set') continue;
    const f = Array.from(b.children).find((c) => c.tagName === 'field' && c.getAttribute('name') === 'VAR');
    if ((f?.textContent ?? '').trim() !== name) continue;
    const v = Array.from(b.children).find((c) => c.tagName === 'value' && c.getAttribute('name') === 'VALUE');
    // The number the bot really uses is the <block>; a <shadow> beside it is only the default shown when the block is
    // removed. Bot files often list the shadow first, and changing only that left the bot on its old value (e.g. its
    // stop loss). Change the block, and the shadow too so both agree.
    const kids = v ? Array.from(v.children) : [];
    const isNum = (c: Element) => c.getAttribute('type') === 'math_number';
    const real = kids.find((c) => c.tagName === 'block' && isNum(c)) ?? (kids.some((c) => c.tagName === 'block') ? undefined : kids.find((c) => c.tagName === 'shadow' && isNum(c)));
    if (!real) continue;
    for (const el of [real, ...kids.filter((c) => c.tagName === 'shadow' && isNum(c) && c !== real)]) {
      const f = Array.from(el.children).find((c) => c.tagName === 'field' && c.getAttribute('name') === 'NUM');
      if (f) f.textContent = String(value);
    }
    return new XMLSerializer().serializeToString(doc);
  }
  return xml;
}

/** The market a bot file trades (its Market block), or '' if it has none. */
export function xmlSymbol(xml: string): string {
  return /<field name="SYMBOL_LIST"[^>]*>([^<]+)</.exec(xml)?.[1]?.trim() ?? '';
}

/** Put a bot file on another market: every Market block gets this symbol (and the matching market / submarket). */
export function setXmlSymbol(xml: string, symbol: string, market: [string, string]): string {
  if (!xml.includes('SYMBOL_LIST') || xmlSymbol(xml) === symbol) return xml;
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  if (doc.getElementsByTagName('parsererror').length) return xml;
  for (const b of Array.from(doc.getElementsByTagName('block'))) {
    if (b.getAttribute('type') !== 'trade_definition_market') continue;
    for (const f of Array.from(b.children)) {
      if (f.tagName !== 'field') continue;
      const n = f.getAttribute('name');
      if (n === 'SYMBOL_LIST') f.textContent = symbol;
      if (n === 'MARKET_LIST') f.textContent = market[0];
      if (n === 'SUBMARKET_LIST') f.textContent = market[1];
    }
  }
  return new XMLSerializer().serializeToString(doc);
}
