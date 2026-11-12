import * as Blockly from 'blockly';
import { C, OpenDropdown } from './blocks';

/**
 * Deriv Bot's own blocks that Mwasya's block menu doesn't offer, defined so an imported bot reads the way it does in
 * Deriv Bot: real sentences ("Run after 2 second(s)", "In candles list read 1 from end Close with interval Default")
 * instead of generic boxes. Field and input names are the ones Deriv Bot writes in its XML, so every value loads.
 * Anything a file uses on top of these is still added on by BlockEditor (nothing is ever dropped).
 */

type Opt = [string, string];
/** A sentence: text, a field ({ f }), a value socket ({ v }) or a statement slot ({ s }). */
type Part = string | { f: string; opts?: Opt[]; text?: string } | { v: string; check?: string } | { s: string };
interface Spec { parts: Part[]; out?: string | true; stmt?: 'both' | 'prev' | 'top'; colour: string; inline?: boolean }

// EDIT HERE: dropdown choices shown on Deriv's candle / indicator blocks (a file's own value is always kept too).
const OHLC: Opt[] = [['Open', 'open'], ['High', 'high'], ['Low', 'low'], ['Close', 'close']];
const INTERVAL: Opt[] = [['Default', 'default'], ['1 minute', '60'], ['2 minutes', '120'], ['3 minutes', '180'], ['5 minutes', '300'], ['10 minutes', '600'],
  ['15 minutes', '900'], ['30 minutes', '1800'], ['1 hour', '3600'], ['2 hours', '7200'], ['4 hours', '14400'], ['8 hours', '28800'], ['1 day', '86400']];
const BB: Opt[] = [['middle', '0'], ['upper', '1'], ['lower', '2']];
const MACD: Opt[] = [['Histogram', '0'], ['MACD', '1'], ['Signal', '2']];

const SPECS: Record<string, Spec> = {
  // Utility
  timeout: { parts: [{ s: 'TIMEOUTSTACK' }, 'Run after', { v: 'SECONDS' }, 'second(s)'], stmt: 'both', colour: C.notify },
  tick_analysis: { parts: ['Function that runs on every tick', { s: 'TICKANALYSIS_STACK' }], stmt: 'top', colour: C.data },
  block_holder: { parts: ['Blocks that never run on their own', { s: 'USEFUL_BLOCKS' }], stmt: 'top', colour: '#6B7A99' },
  loader: { parts: ['Load block from', { f: 'URL', text: 'http://www.example.com/block.xml' }], stmt: 'both', colour: C.notify },
  console: { parts: ['Console', { f: 'CONSOLE_TYPE', opts: [['log', 'log'], ['warn', 'warn'], ['error', 'error'], ['info', 'info']] }, { v: 'MESSAGE' }], stmt: 'both', colour: C.notify },
  notify_telegram: { parts: ['Notify Telegram', 'access token', { v: 'TELEGRAM_ACCESS_TOKEN' }, 'chat ID', { v: 'TELEGRAM_CHAT_ID' }, 'message', { v: 'TELEGRAM_MESSAGE' }], stmt: 'both', colour: C.notify },
  text_statement: { parts: [{ v: 'TEXT' }], stmt: 'both', colour: C.notify, inline: true },
  lists_statement: { parts: [{ v: 'VALUE' }], stmt: 'both', colour: '#0284C7', inline: true },
  epoch: { parts: ['Seconds since epoch'], out: 'Number', colour: C.data },
  todatetime: { parts: ['To date/time', { v: 'TIMESTAMP' }], out: 'String', colour: C.data, inline: true },
  totimestamp: { parts: ['To timestamp', { v: 'DATETIME' }], out: 'Number', colour: C.data, inline: true },
  tick_string: { parts: ['Last tick (text)'], out: 'String', colour: C.data },
  ticks_string: { parts: ['Ticks list (text)'], out: 'Array', colour: C.data },

  // Candles
  ohlc: { parts: ['Candles list with interval', { f: 'CANDLEINTERVAL_LIST', opts: INTERVAL }], out: 'Array', colour: C.data },
  ohlc_values: { parts: ['Make a list of', { f: 'OHLCFIELD_LIST', opts: OHLC }, 'values in candles list with interval', { f: 'CANDLEINTERVAL_LIST', opts: INTERVAL }], out: 'Array', colour: C.data },
  read_ohlc: { parts: ['In candles list read', { v: 'CANDLEINDEX', check: 'Number' }, 'from end', { f: 'OHLCFIELD_LIST', opts: OHLC }, 'with interval', { f: 'CANDLEINTERVAL_LIST', opts: INTERVAL }], out: 'Number', colour: C.data, inline: true },
  ohlc_values_in_list: { parts: ['Make a list of', { f: 'OHLCFIELD_LIST', opts: OHLC }, 'values from candles list', { v: 'OHLCLIST' }], out: 'Array', colour: C.data, inline: true },
  read_ohlc_obj: { parts: ['Read', { f: 'OHLCFIELD_LIST', opts: OHLC }, 'value in candle', { v: 'OHLCOBJ' }], out: 'Number', colour: C.data, inline: true },
  is_candle_black: { parts: ['Is candle black?', { v: 'OHLCOBJ' }], out: 'Boolean', colour: C.data, inline: true },
  get_ohlc: { parts: ['In candles list get #', { v: 'CANDLEINDEX', check: 'Number' }, 'from end with interval', { f: 'CANDLEINTERVAL_LIST', opts: INTERVAL }], out: true, colour: C.data, inline: true },

  // Indicators: "set VARIABLE to <indicator>" statements, their array versions, and the parameter blocks inside them.
  sma_statement: { parts: ['set', { f: 'VARIABLE', text: 'sma' }, 'to Simple Moving Average', { s: 'STATEMENT' }], stmt: 'both', colour: '#0E7490' },
  sma_array: { parts: ['Simple Moving Average Array', { s: 'STATEMENT' }], out: 'Array', colour: '#0E7490' },
  ema_statement: { parts: ['set', { f: 'VARIABLE', text: 'ema' }, 'to Exponential Moving Average', { s: 'STATEMENT' }], stmt: 'both', colour: '#0E7490' },
  ema_array: { parts: ['Exponential Moving Average Array', { s: 'STATEMENT' }], out: 'Array', colour: '#0E7490' },
  rsi_statement: { parts: ['set', { f: 'VARIABLE', text: 'rsi' }, 'to Relative Strength Index', { s: 'STATEMENT' }], stmt: 'both', colour: '#0E7490' },
  rsi_array: { parts: ['Relative Strength Index Array', { s: 'STATEMENT' }], out: 'Array', colour: '#0E7490' },
  bb_statement: { parts: ['set', { f: 'VARIABLE', text: 'bb' }, 'to Bollinger Bands', { f: 'BBRESULT_LIST', opts: BB }, { s: 'STATEMENT' }], stmt: 'both', colour: '#0E7490' },
  bb_array: { parts: ['Bollinger Bands Array', { f: 'BBRESULT_LIST', opts: BB }, { s: 'STATEMENT' }], out: 'Array', colour: '#0E7490' },
  macd_statement: { parts: ['set', { f: 'VARIABLE', text: 'macd' }, 'to MACD', { f: 'MACDFIELDS_LIST', opts: MACD }, { s: 'STATEMENT' }], stmt: 'both', colour: '#0E7490' },
  macd_array: { parts: ['MACD Array', { f: 'MACDFIELDS_LIST', opts: MACD }, { s: 'STATEMENT' }], out: 'Array', colour: '#0E7490' },
  input_list: { parts: ['Input list', { v: 'INPUT_LIST', check: 'Array' }], stmt: 'both', colour: '#155E75', inline: true },
  period: { parts: ['Period', { v: 'PERIOD', check: 'Number' }], stmt: 'both', colour: '#155E75', inline: true },
  std_dev_multiplier_up: { parts: ['Standard deviation up multiplier', { v: 'UPMULTIPLIER', check: 'Number' }], stmt: 'both', colour: '#155E75', inline: true },
  std_dev_multiplier_down: { parts: ['Standard deviation down multiplier', { v: 'DOWNMULTIPLIER', check: 'Number' }], stmt: 'both', colour: '#155E75', inline: true },
  fast_ema_period: { parts: ['Fast EMA period', { v: 'FAST_EMA_PERIOD', check: 'Number' }], stmt: 'both', colour: '#155E75', inline: true },
  slow_ema_period: { parts: ['Slow EMA period', { v: 'SLOW_EMA_PERIOD', check: 'Number' }], stmt: 'both', colour: '#155E75', inline: true },
  signal_ema_period: { parts: ['Signal EMA period', { v: 'SIGNAL_EMA_PERIOD', check: 'Number' }], stmt: 'both', colour: '#155E75', inline: true },
};

/** Deriv's statement forms of two blocks Blockly also has (with different inputs). Which one a file uses decides which is drawn. */
const DERIV_FORMS: Record<string, Spec> = {
  text_join: { parts: ['set', { f: 'VARIABLE', text: 'text' }, 'to create text with', { s: 'STACK' }], stmt: 'both', colour: C.notify },
  lists_create_with: { parts: ['set', { f: 'VARIABLE', text: 'list' }, 'to create list with', { s: 'STACK' }], stmt: 'both', colour: '#0284C7' },
};

function initFrom(spec: Spec) {
  return function (this: Blockly.Block) {
    let pending: (string | Blockly.Field & { _n?: string })[] = [];
    const flush = (input: Blockly.Input) => { for (const p of pending) { if (typeof p === 'string') input.appendField(p); else input.appendField(p, p._n); } pending = []; };
    for (const part of spec.parts) {
      if (typeof part === 'string') pending.push(part);
      else if ('f' in part) {
        const field = (part.opts ? new OpenDropdown(part.opts) : new Blockly.FieldTextInput(part.text ?? '')) as Blockly.Field & { _n?: string };
        field._n = part.f; pending.push(field);
      } else if ('v' in part) flush(this.appendValueInput(part.v).setCheck(part.check ?? null));
      else { if (pending.length) flush(this.appendDummyInput()); this.appendStatementInput(part.s); }
    }
    if (pending.length) flush(this.appendDummyInput());
    if (spec.out) this.setOutput(true, spec.out === true ? null : spec.out);
    else if (spec.stmt === 'both') { this.setPreviousStatement(true); this.setNextStatement(true); }
    else if (spec.stmt === 'prev') this.setPreviousStatement(true);
    this.setColour(spec.colour);
    if (spec.inline) this.setInputsInline(true);
  };
}

let defined = false;
/** Define every Deriv block above that nothing else defined yet (ours and Blockly's own stay as they are). */
export function defineDerivBlocks() {
  if (defined) return;
  defined = true;
  for (const [type, spec] of Object.entries(SPECS)) if (!Blockly.Blocks[type]) Blockly.Blocks[type] = { init: initFrom(spec) };
}

const blocklyForms = new Map<string, unknown>();
/**
 * text_join and lists_create_with exist twice: Blockly's (a block with ADD0, ADD1… sockets) and Deriv Bot's
 * ("set VARIABLE to create text with" + a STACK of lines). Draw whichever this file uses. Returns the types swapped.
 */
export function pickJoinForms(doc: Document): string[] {
  const swapped: string[] = [];
  for (const type of Object.keys(DERIV_FORMS)) {
    if (!blocklyForms.has(type)) blocklyForms.set(type, Blockly.Blocks[type]);
    const blocks = Array.from(doc.getElementsByTagName('block')).filter((b) => b.getAttribute('type') === type);
    const deriv = blocks.some((b) => Array.from(b.children).some((c) => (c.tagName === 'statement' && c.getAttribute('name') === 'STACK') || (c.tagName === 'field' && c.getAttribute('name') === 'VARIABLE')));
    Blockly.Blocks[type] = deriv ? { init: initFrom(DERIV_FORMS[type]) } : blocklyForms.get(type);
    swapped.push(type);
  }
  return swapped;
}
