import * as Blockly from 'blockly';
import type { BotConfig } from './botEngine';
import { SYMBOLS, symbolName } from './ticks';

/**
 * Mwasya's trading blocks. Block and field names match the Deriv Bot XML format so files open in both,
 * but the definitions, wording, colours and layout here are our own.
 */

// EDIT HERE: Bot Builder block colours (one per block family) — blue and white only, distinct shades so each family stays readable.
// Deriv Bot look: the numbered section blocks are dark navy; every block inside them has a light body with dark text
// (its dropdowns and numbers are dark pills, styled in styles.css under .be).
export const LIGHT = '#E9ECF1';
export const C = { section: '#1B3A63', trade: LIGHT, purchase: LIGHT, sell: LIGHT, restart: LIGHT, data: LIGHT, notify: LIGHT };

const contractOptions: [string, string][] = [
  ['Over', 'DIGITOVER'], ['Under', 'DIGITUNDER'], ['Matches', 'DIGITMATCH'], ['Differs', 'DIGITDIFF'],
  ['Even', 'DIGITEVEN'], ['Odd', 'DIGITODD'], ['Rise', 'CALL'], ['Fall', 'PUT'],
];
const symbolOptions = (): [string, string][] => SYMBOLS.filter((s) => /^(1HZ|R_)/.test(s.id)).map((s) => [s.name, s.id]);

const prettyValue = (v: string) => (SYMBOLS.some((s) => s.id === v) ? symbolName(v) : v.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()));

/**
 * A dropdown that keeps whatever value a bot file gives it. Deriv Bot has more options than ours (other markets, trade
 * types, intervals); a plain dropdown silently drops those and the bot changes. This one adds them to its list instead.
 */
export class OpenDropdown extends Blockly.FieldDropdown {
  private extra?: [string, string][];
  override getOptions(useCache?: boolean): Blockly.MenuOption[] {
    const base = super.getOptions(useCache);
    const more = (this.extra ?? []).filter(([, v]) => !base.some((o) => o !== 'separator' && o[1] === v));
    return more.length ? [...base, ...more] : base;
  }
  protected override doClassValidation_(v: string): string | null | undefined;
  protected override doClassValidation_(v?: string): string | null;
  protected override doClassValidation_(v?: string): string | null | undefined {
    if (typeof v === 'string' && v !== '' && !this.getOptions(false).some((o) => o !== 'separator' && o[1] === v)) (this.extra ??= []).push([prettyValue(v), v]);
    return super.doClassValidation_(v);
  }
}

let done = false;
export function defineMwasyaBlocks() {
  if (done) return;
  done = true;
  const defs: Record<string, (this: Blockly.Block) => void> = {
    trade_definition(this: Blockly.Block) {
      this.appendDummyInput().appendField('1. Trade parameters');
      this.appendStatementInput('TRADE_OPTIONS').appendField('Market & type');
      this.appendStatementInput('INITIALIZATION').appendField('Run once at start');
      this.appendStatementInput('SUBMARKET').appendField('Trade options');
      this.setColour(C.section); this.setDeletable(false);
    },
    trade_definition_market(this: Blockly.Block) {
      this.appendDummyInput().appendField('Market')
        .appendField(new OpenDropdown([['Derived', 'synthetic_index']]), 'MARKET_LIST')
        .appendField(new OpenDropdown([['Continuous indices', 'random_index']]), 'SUBMARKET_LIST')
        .appendField(new OpenDropdown(symbolOptions), 'SYMBOL_LIST');
      this.setPreviousStatement(true); this.setNextStatement(true); this.setColour(C.trade);
    },
    trade_definition_tradetype(this: Blockly.Block) {
      this.appendDummyInput().appendField('Trade type')
        .appendField(new OpenDropdown([['Digits', 'digits'], ['Up/Down', 'callput']]), 'TRADETYPECAT_LIST')
        .appendField(new OpenDropdown([['Over/Under', 'overunder'], ['Matches/Differs', 'matchesdiffers'], ['Even/Odd', 'evenodd'], ['Rise/Fall', 'risefall']]), 'TRADETYPE_LIST');
      this.setPreviousStatement(true); this.setNextStatement(true); this.setColour(C.trade);
    },
    trade_definition_contracttype(this: Blockly.Block) {
      this.appendDummyInput().appendField('Contract type').appendField(new OpenDropdown([['Both', 'both'], ...contractOptions]), 'TYPE_LIST');
      this.setPreviousStatement(true); this.setNextStatement(true); this.setColour(C.trade);
    },
    trade_definition_candleinterval(this: Blockly.Block) {
      this.appendDummyInput().appendField('Candle interval').appendField(new OpenDropdown([['1 minute', '60'], ['2 minutes', '120'], ['5 minutes', '300'], ['1 hour', '3600']]), 'CANDLEINTERVAL_LIST');
      this.setPreviousStatement(true); this.setNextStatement(true); this.setColour(C.trade);
    },
    trade_definition_restartbuysell(this: Blockly.Block) {
      this.appendDummyInput().appendField('Restart buy/sell on error').appendField(new Blockly.FieldCheckbox('FALSE'), 'TIME_MACHINE_ENABLED');
      this.setPreviousStatement(true); this.setNextStatement(true); this.setColour(C.trade);
    },
    trade_definition_restartonerror(this: Blockly.Block) {
      this.appendDummyInput().appendField('Restart last trade on error').appendField(new Blockly.FieldCheckbox('TRUE'), 'RESTARTONERROR');
      this.setPreviousStatement(true); this.setNextStatement(true); this.setColour(C.trade);
    },
    trade_definition_tradeoptions(this: Blockly.Block) {
      this.appendDummyInput().appendField('Duration').appendField(new OpenDropdown([['Ticks', 't'], ['Seconds', 's'], ['Minutes', 'm']]), 'DURATIONTYPE_LIST');
      // No type check on these boxes: bot files from other makers put text blocks, variables or maths here, and Blockly
      // silently drops a block that fails the check (a prediction "6" in a text block became the default 1).
      this.appendValueInput('DURATION');
      this.appendValueInput('AMOUNT').appendField('Stake');
      this.appendDummyInput().appendField(new OpenDropdown([['USD', 'USD']]), 'CURRENCY_LIST');
      this.appendValueInput('PREDICTION').appendField('Prediction');
      this.setInputsInline(true); this.setPreviousStatement(true); this.setNextStatement(true); this.setColour(C.trade);
    },
    before_purchase(this: Blockly.Block) {
      this.appendDummyInput().appendField('2. Purchase conditions');
      this.appendStatementInput('BEFOREPURCHASE_STACK');
      this.setColour(C.section); this.setDeletable(false);
    },
    during_purchase(this: Blockly.Block) {
      this.appendDummyInput().appendField('3. Sell conditions');
      this.appendStatementInput('DURING_PURCHASE_STACK');
      this.setColour(C.section);
    },
    after_purchase(this: Blockly.Block) {
      this.appendDummyInput().appendField('4. Restart trading conditions');
      this.appendStatementInput('AFTERPURCHASE_STACK');
      this.setColour(C.section); this.setDeletable(false);
    },
    purchase(this: Blockly.Block) {
      this.appendDummyInput().appendField('Purchase').appendField(new OpenDropdown(contractOptions), 'PURCHASE_LIST');
      this.setPreviousStatement(true); this.setColour(C.purchase);
    },
    sell_at_market(this: Blockly.Block) {
      this.appendDummyInput().appendField('Sell at market price');
      this.setPreviousStatement(true); this.setNextStatement(true); this.setColour(C.sell);
    },
    check_sell(this: Blockly.Block) {
      this.appendDummyInput().appendField('Sell is available'); this.setOutput(true, 'Boolean'); this.setColour(C.sell);
    },
    sell_price(this: Blockly.Block) {
      this.appendDummyInput().appendField('Sell profit/loss'); this.setOutput(true, 'Number'); this.setColour(C.sell);
    },
    trade_again(this: Blockly.Block) {
      this.appendDummyInput().appendField('Trade again');
      this.setPreviousStatement(true); this.setColour(C.restart);
    },
    contract_check_result(this: Blockly.Block) {
      this.appendDummyInput().appendField('Result is').appendField(new OpenDropdown([['Win', 'win'], ['Loss', 'loss']]), 'CHECK_RESULT');
      this.setOutput(true, 'Boolean'); this.setColour(C.restart);
    },
    read_details(this: Blockly.Block) {
      this.appendDummyInput().appendField('Contract detail').appendField(new OpenDropdown([
        ['profit', '4'], ['buy price', '2'], ['payout', '3'], ['contract type', '5'], ['entry spot', '7'], ['exit spot', '9'], ['barrier', '10'], ['result', '11'], ['reference id', '1'],
      ]), 'DETAIL_INDEX');
      this.setOutput(true); this.setColour(C.restart);
    },
    total_profit(this: Blockly.Block) { this.appendDummyInput().appendField('Total profit'); this.setOutput(true, 'Number'); this.setColour(C.data); },
    total_runs(this: Blockly.Block) { this.appendDummyInput().appendField('Number of runs'); this.setOutput(true, 'Number'); this.setColour(C.data); },
    balance(this: Blockly.Block) {
      this.appendDummyInput().appendField('Balance').appendField(new OpenDropdown([['number', 'NUM'], ['text', 'STR']]), 'BALANCE_TYPE');
      this.setOutput(true); this.setColour(C.data);
    },
    tick(this: Blockly.Block) { this.appendDummyInput().appendField('Last tick'); this.setOutput(true, 'Number'); this.setColour(C.data); },
    last_digit(this: Blockly.Block) { this.appendDummyInput().appendField('Last digit'); this.setOutput(true, 'Number'); this.setColour(C.data); },
    ticks(this: Blockly.Block) { this.appendDummyInput().appendField('Ticks list'); this.setOutput(true, 'Array'); this.setColour(C.data); },
    lastDigitList(this: Blockly.Block) { this.appendDummyInput().appendField('Last digits list'); this.setOutput(true, 'Array'); this.setColour(C.data); },
    check_direction(this: Blockly.Block) {
      this.appendDummyInput().appendField('Direction is').appendField(new OpenDropdown([['Rise', 'rise'], ['Fall', 'fall'], ['No change', 'still']]), 'CHECK_DIRECTION');
      this.setOutput(true, 'Boolean'); this.setColour(C.data);
    },
    notify(this: Blockly.Block) {
      this.appendValueInput('MESSAGE').appendField('Notify')
        .appendField(new OpenDropdown([['green', 'success'], ['blue', 'info'], ['yellow', 'warn'], ['red', 'error']]), 'NOTIFICATION_TYPE')
        .appendField(new OpenDropdown([['silent', 'silent'], ['beep', 'beep']]), 'NOTIFICATION_SOUND');
      this.setPreviousStatement(true); this.setNextStatement(true); this.setColour(C.notify);
    },
    // Deriv Bot's number box for durations, stakes and predictions (positive numbers only).
    math_number_positive(this: Blockly.Block) {
      this.appendDummyInput().appendField(new Blockly.FieldNumber(0, 0), 'NUM');
      this.setOutput(true, 'Number'); this.setStyle('math_blocks');
    },
    text_print(this: Blockly.Block) {
      this.appendValueInput('TEXT').appendField('Print');
      this.setPreviousStatement(true); this.setNextStatement(true); this.setColour(C.notify);
    },
  };
  for (const [type, init] of Object.entries(defs)) Blockly.Blocks[type] = { init };
}

/** Blocks menu: categories shown in the left sidebar. */
export const MENU: { id: string; name: string; colour: string; blocks: string[] }[] = [
  { id: 'trade', name: 'Trade parameters', colour: C.trade, blocks: ['trade_definition_market', 'trade_definition_tradetype', 'trade_definition_contracttype', 'trade_definition_tradeoptions'] },
  { id: 'purchase', name: 'Purchase conditions', colour: C.purchase, blocks: ['purchase'] },
  { id: 'sell', name: 'Sell conditions (optional)', colour: C.sell, blocks: ['during_purchase', 'sell_at_market', 'check_sell', 'sell_price'] },
  { id: 'restart', name: 'Restart trading conditions', colour: C.restart, blocks: ['trade_again', 'contract_check_result', 'read_details'] },
  { id: 'analysis', name: 'Analysis', colour: C.data, blocks: ['last_digit', 'tick', 'ticks', 'lastDigitList', 'check_direction', 'total_profit', 'total_runs', 'balance'] },
  { id: 'logic', name: 'Logic', colour: '#3B5BDB', blocks: ['controls_if', 'logic_compare', 'logic_operation', 'logic_negate', 'logic_boolean'] },
  { id: 'math', name: 'Maths', colour: '#2F6FD6', blocks: ['math_number', 'math_arithmetic', 'math_single', 'math_round', 'math_modulo', 'math_constrain', 'math_random_int'] },
  { id: 'loops', name: 'Loops', colour: '#1C7ED6', blocks: ['controls_repeat_ext', 'controls_whileUntil', 'controls_flow_statements'] },
  { id: 'text', name: 'Text & notify', colour: C.notify, blocks: ['notify', 'text_print', 'text', 'text_join', 'text_length', 'text_isEmpty'] },
  { id: 'lists', name: 'Lists', colour: '#0284C7', blocks: ['lists_create_with', 'lists_length', 'lists_getIndex', 'lists_getSublist', 'math_on_list'] },
  // Variables and Functions fill themselves: a "Create variable" / new-function button plus every one the bot already has.
  { id: 'vars', name: 'Variables', colour: '#4263EB', blocks: [] },
  { id: 'funcs', name: 'Functions', colour: '#364FC7', blocks: [] },
];

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const n = (v: number) => `<block type="math_number"><field name="NUM">${v}</field></block>`;
const v = (name: string) => `<block type="variables_get"><field name="VAR">${esc(name)}</field></block>`;
const setVar = (name: string, value: string, next = '') => `<block type="variables_set"><field name="VAR">${esc(name)}</field><value name="VALUE">${value}</value>${next ? `<next>${next}</next>` : ''}</block>`;

/** Turn the Quick strategy settings into a full block bot (market, purchase, martingale or add-the-loss, limits). */
export function configToXml(c: BotConfig): string {
  const digitType = ['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF'].includes(c.contract);
  const cat = c.contract === 'CALL' || c.contract === 'PUT' ? ['callput', 'risefall'] : c.contract.startsWith('DIGITEVEN') || c.contract === 'DIGITODD' ? ['digits', 'evenodd'] : c.contract === 'DIGITMATCH' || c.contract === 'DIGITDIFF' ? ['digits', 'matchesdiffers'] : ['digits', 'overunder'];
  const init = setVar('Initial stake', n(c.stake), setVar('Stake', n(c.stake), setVar('Take profit', n(c.takeProfit), setVar('Stop loss', n(c.stopLoss), setVar('Martingale', n(c.recovery ? c.multiplier : 1), setVar('Max stake', n(c.maxStake || 1000)))))));
  const purchase = `<block type="purchase"><field name="PURCHASE_LIST">${c.contract}</field></block>`;
  const before = c.entryDigit === null ? purchase
    : `<block type="controls_if"><value name="IF0"><block type="logic_compare"><field name="OP">EQ</field><value name="A"><block type="last_digit"></block></value><value name="B">${n(c.entryDigit)}</value></block></value><statement name="DO0">${purchase}</statement></block>`;
  const raise = c.recoveryMode === 'add'
    ? `<block type="math_arithmetic"><field name="OP">ADD</field><value name="A">${v('Stake')}</value><value name="B"><block type="math_arithmetic"><field name="OP">MULTIPLY</field><value name="A"><block type="math_single"><field name="OP">ABS</field><value name="NUM"><block type="read_details"><field name="DETAIL_INDEX">4</field></block></value></block></value><value name="B">${v('Martingale')}</value></block></value></block>`
    : `<block type="math_arithmetic"><field name="OP">MULTIPLY</field><value name="A">${v('Stake')}</value><value name="B">${v('Martingale')}</value></block>`;
  // The raised stake never goes past Max stake, nor past what is left before the stop loss (Stop loss + total profit, at
  // least 0.35), so a martingale can't overshoot the stop loss (e.g. lose 1.05 with a stop loss of 1).
  const list2 = (a: string, b: string) => `<block type="lists_create_with"><mutation items="2"></mutation><value name="ADD0">${a}</value><value name="ADD1">${b}</value></block>`;
  const onList = (op: string, a: string, b: string) => `<block type="math_on_list"><mutation op="${op}"></mutation><field name="OP">${op}</field><value name="LIST">${list2(a, b)}</value></block>`;
  const left = `<block type="math_arithmetic"><field name="OP">ADD</field><value name="A">${v('Stop loss')}</value><value name="B"><block type="total_profit"></block></value></block>`;
  const high = onList('MIN', v('Max stake'), onList('MAX', n(0.35), left));
  const onLoss = c.recovery ? setVar('Stake', `<block type="math_constrain"><value name="VALUE">${raise}</value><value name="LOW">${n(0.35)}</value><value name="HIGH">${high}</value></block>`) : setVar('Stake', v('Initial stake'));
  const limits = `<block type="controls_if"><mutation elseif="1" else="1"></mutation>`
    + `<value name="IF0"><block type="logic_compare"><field name="OP">GTE</field><value name="A"><block type="total_profit"></block></value><value name="B">${v('Take profit')}</value></block></value>`
    + `<statement name="DO0"><block type="notify"><field name="NOTIFICATION_TYPE">success</field><field name="NOTIFICATION_SOUND">silent</field><value name="MESSAGE"><block type="text"><field name="TEXT">Take profit reached</field></block></value></block></statement>`
    + `<value name="IF1"><block type="logic_compare"><field name="OP">LTE</field><value name="A"><block type="total_profit"></block></value><value name="B"><block type="math_single"><field name="OP">NEG</field><value name="NUM">${v('Stop loss')}</value></block></value></block></value>`
    + `<statement name="DO1"><block type="notify"><field name="NOTIFICATION_TYPE">error</field><field name="NOTIFICATION_SOUND">silent</field><value name="MESSAGE"><block type="text"><field name="TEXT">Stop loss reached</field></block></value></block></statement>`
    + `<statement name="ELSE"><block type="trade_again"></block></statement></block>`;
  const after = `<block type="controls_if"><mutation else="1"></mutation><value name="IF0"><block type="contract_check_result"><field name="CHECK_RESULT">win</field></block></value>`
    + `<statement name="DO0">${setVar('Stake', v('Initial stake'))}</statement><statement name="ELSE">${onLoss}</statement><next>${limits}</next></block>`;
  return `<xml xmlns="https://developers.google.com/blockly/xml">`
    + `<variables>${['Initial stake', 'Stake', 'Take profit', 'Stop loss', 'Martingale', 'Max stake'].map((x) => `<variable>${x}</variable>`).join('')}</variables>`
    + `<block type="trade_definition" x="20" y="20">`
    + `<statement name="TRADE_OPTIONS"><block type="trade_definition_market"><field name="MARKET_LIST">synthetic_index</field><field name="SUBMARKET_LIST">random_index</field><field name="SYMBOL_LIST">${c.symbol}</field>`
    + `<next><block type="trade_definition_tradetype"><field name="TRADETYPECAT_LIST">${cat[0]}</field><field name="TRADETYPE_LIST">${cat[1]}</field>`
    + `<next><block type="trade_definition_contracttype"><field name="TYPE_LIST">${c.contract}</field></block></next></block></next></block></statement>`
    + `<statement name="INITIALIZATION">${init}</statement>`
    + `<statement name="SUBMARKET"><block type="trade_definition_tradeoptions"><field name="DURATIONTYPE_LIST">t</field><value name="DURATION">${n(c.ticks)}</value><value name="AMOUNT">${v('Stake')}</value>`
    + `<value name="PREDICTION">${n(digitType ? c.prediction : 0)}</value></block></statement></block>`
    + `<block type="before_purchase" x="20" y="520"><statement name="BEFOREPURCHASE_STACK">${before}</statement></block>`
    + `<block type="after_purchase" x="560" y="20"><statement name="AFTERPURCHASE_STACK">${after}</statement></block>`
    + `</xml>`;
}
