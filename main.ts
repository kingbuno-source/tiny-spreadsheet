// main.ts — a tiny spreadsheet evaluator for make.fun's tiny-spreadsheet-01-run-20261201.
//
// It implements the competition's formula subset: cell references and ranges
// (relative and absolute), arithmetic, percent, comparisons, IF, SUM, AVERAGE,
// MIN, MAX, COUNT, VLOOKUP, INDEX, MATCH, CONCAT, LEFT, RIGHT, LEN, DATE,
// YEAR, MONTH and DAY over Excel date serials, with the subset's own coercions
// (text to number, booleans, blanks, numbers as fifteen-digit text, case-folded
// comparison, the order number, text, boolean), its errors (#DIV/0!, #VALUE!,
// #REF!, #NAME?, #N/A, #NUM!, first one met spreading) and #CIRC! for every cell
// on a circular reference.
//
// Pure JavaScript in a .ts file: no TypeScript-only syntax anywhere, so plain
// node runs it. Reads every workbook in MAKEFUN_INPUT_DIR and writes one
// values.txt per instance under MAKEFUN_OUTPUT_DIR. Deterministic: no clock,
// no randomness, workbooks processed in file order, instances in sorted order.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---- values ---------------------------------------------------------------
// A value is a number, a string, a boolean, an error object { e: code } or
// null for blank. Error objects are shared and never mutated.
const ERROR_CODES = ['#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#N/A', '#NUM!', '#CIRC!'];
const ERR = {};
for (const code of ERROR_CODES) ERR[code] = { e: code };
const err = (code) => ERR[code];
const isErr = (v) => v !== null && typeof v === 'object' && typeof v.e === 'string';

// ---- dates: proleptic Gregorian day numbers, 1970-01-01 is day 0 ----------
const floor = Math.floor;
const SERIAL_MIN = 61; // Excel's serial for 1 March 1900
const SERIAL_MAX = 2958465; // Excel's serial for 31 December 9999

function daysFromCivil(y, m, d) {
  if (m <= 2) y -= 1;
  const era = floor(y / 400);
  const yoe = y - era * 400;
  const mp = m + (m > 2 ? -3 : 9);
  const doy = floor((153 * mp + 2) / 5) + d - 1;
  const doe = yoe * 365 + floor(yoe / 4) - floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function civilFromDays(z) {
  z += 719468;
  const era = floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = floor((doe - floor(doe / 1460) + floor(doe / 36524) - floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + floor(yoe / 4) - floor(yoe / 100));
  const mp = floor((5 * doy + 2) / 153);
  const d = doy - floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  return [yoe + era * 400 + (m <= 2 ? 1 : 0), m, d];
}

// Serial 0 is 30 December 1899, so serial 61 is 1 March 1900, as in Excel.
const EPOCH = daysFromCivil(1899, 12, 30);

// ---- workbook parsing -----------------------------------------------------
// One cell a line: <ref> then a tab then what was typed into it.
function parseWorkbook(text) {
  const cells = [];
  for (const line of text.split('\n')) {
    if (line === '') continue;
    const tab = line.indexOf('\t');
    const head = tab < 0 ? '' : line.slice(0, tab);
    const m = /^([A-Z])([1-9]\d{0,2})$/.exec(head);
    if (tab < 0 || m === null) throw new Error('bad workbook line: ' + JSON.stringify(line.slice(0, 40)));
    cells.push({
      ref: m[0],
      col: m[1].charCodeAt(0) - 64,
      row: Number(m[2]),
      content: line.slice(tab + 1),
    });
  }
  return cells;
}

// What a non-formula cell holds: an apostrophe drops to text, TRUE/FALSE are
// booleans, a plain number is a number, anything else is text.
function constantOf(content) {
  if (content.startsWith("'")) return content.slice(1);
  if (content === 'TRUE') return true;
  if (content === 'FALSE') return false;
  if (/^-?\d+(\.\d+)?$/.test(content)) return Number(content);
  return content;
}

// ---- the formula grammar: lexer -------------------------------------------
// Tokens: a number, a string ("..." with "" for one "), a reference or range
// (each end optionally $ absolute), a word (upper-cased), or an operator.
// A reference is not taken when a letter, digit, underscore, dot or open
// paren follows it, so a name like A1( reads as a word, not a reference.
const TOKEN = /\s*(?:(\d+(?:\.\d+)?)|("(?:[^"]|"")*")|(\$?[A-Z]\$?[1-9]\d{0,2}(?::\$?[A-Z]\$?[1-9]\d{0,2})?)(?![A-Za-z0-9_.(])|([A-Za-z_][A-Za-z0-9_.]*)|(<>|<=|>=|[-+*/^&=<>%(),]))/y;

function lex(src) {
  const out = [];
  let at = 0;
  while (at < src.length) {
    if (/^\s*$/.test(src.slice(at))) break;
    TOKEN.lastIndex = at;
    const m = TOKEN.exec(src);
    if (m === null) throw new SyntaxError('cannot lex at ' + at + ' in ' + JSON.stringify(src));
    at = TOKEN.lastIndex;
    if (m[1] !== undefined) out.push({ k: 'num', v: Number(m[1]) });
    else if (m[2] !== undefined) out.push({ k: 'str', v: m[2].slice(1, -1).replaceAll('""', '"') });
    else if (m[3] !== undefined) out.push({ k: 'ref', v: m[3].replaceAll('$', '') });
    else if (m[4] !== undefined) out.push({ k: 'word', v: m[4].toUpperCase() });
    else out.push({ k: 'op', v: m[5] });
  }
  return out;
}

// ---- the formula grammar: parser ------------------------------------------
// Loosest to tightest: comparison, concatenation, additive, multiplicative,
// power (left to right), percent (postfix), sign (prefix), primary. A sign
// binds tighter than power because power's operands come from percent,
// which comes from the signed primary: -2^2 is (-2)^2, which is 4.
function cellOfRef(s) {
  return { col: s.charCodeAt(0) - 64, row: Number(s.slice(1)) };
}

function parseFormula(src) {
  const ts = lex(src);
  let i = 0;
  const isOp = (v) => ts[i] !== undefined && ts[i].k === 'op' && ts[i].v === v;
  const eat = (v) => {
    if (!isOp(v)) throw new SyntaxError('expected ' + v + ' in ' + JSON.stringify(src));
    i++;
  };
  // A left-associative chain of one level: a, then (op b) repeated.
  const chain = (next, ops) => () => {
    let a = next();
    while (ts[i] !== undefined && ts[i].k === 'op' && ops.includes(ts[i].v)) {
      const op = ts[i++].v;
      a = { k: 'bin', op, a, b: next() };
    }
    return a;
  };
  const primary = () => {
    const t = ts[i++];
    if (t === undefined) throw new SyntaxError('unexpected end of ' + JSON.stringify(src));
    if (t.k === 'num' || t.k === 'str') return { k: 'lit', v: t.v };
    if (t.k === 'ref') {
      const parts = t.v.split(':');
      if (parts.length === 1) return { k: 'ref', ...cellOfRef(parts[0]) };
      const a = cellOfRef(parts[0]);
      const b = cellOfRef(parts[1]);
      return {
        k: 'range',
        c1: Math.min(a.col, b.col),
        r1: Math.min(a.row, b.row),
        c2: Math.max(a.col, b.col),
        r2: Math.max(a.row, b.row),
      };
    }
    if (t.k === 'word') {
      if (isOp('(')) {
        i++;
        const args = [];
        if (!isOp(')')) {
          args.push(comparison());
          while (isOp(',')) {
            i++;
            args.push(comparison());
          }
        }
        eat(')');
        return { k: 'call', name: t.v, args };
      }
      if (t.v === 'TRUE' || t.v === 'FALSE') return { k: 'lit', v: t.v === 'TRUE' };
      return { k: 'bare', v: t.v };
    }
    if (t.k === 'op' && t.v === '(') {
      const e = comparison();
      eat(')');
      return e;
    }
    throw new SyntaxError('unexpected token ' + JSON.stringify(t.v) + ' in ' + JSON.stringify(src));
  };
  const unary = () => {
    if (isOp('-') || isOp('+')) {
      const op = ts[i++].v;
      return { k: 'neg', op, a: unary() };
    }
    return primary();
  };
  const percent = () => {
    let a = unary();
    while (isOp('%')) {
      i++;
      a = { k: 'pct', a };
    }
    return a;
  };
  const power = chain(percent, ['^']);
  const product = chain(power, ['*', '/']);
  const sum = chain(product, ['+', '-']);
  const concat = chain(sum, ['&']);
  const comparison = chain(concat, ['=', '<>', '<', '>', '<=', '>=']);
  const tree = comparison();
  if (ts[i] !== undefined) throw new SyntaxError('trailing ' + JSON.stringify(ts[i].v) + ' in ' + JSON.stringify(src));
  return tree;
}

// Every cell a tree names: single references in one list, ranges in another.
function collectNames(tree, singles, rects) {
  if (tree.k === 'ref') singles.push(tree);
  else if (tree.k === 'range') rects.push(tree);
  else if (tree.k === 'bin') {
    collectNames(tree.a, singles, rects);
    collectNames(tree.b, singles, rects);
  } else if (tree.k === 'neg' || tree.k === 'pct') collectNames(tree.a, singles, rects);
  else if (tree.k === 'call') for (const a of tree.args) collectNames(a, singles, rects);
}

// ---- the sheet ------------------------------------------------------------
// A sheet over one workbook's cells. readCell(c, r) is a cell's value: a
// number, a string, a boolean, an error or null (blank). Formula cells are
// evaluated lazily and memoised; a formula cell whose formula's value is
// blank settles to 0, so reading it later gives a number, never blank.
function makeSheet(cells) {
  const keyOf = (c, r) => r * 32 + c;
  const byKey = new Map();
  for (const cell of cells) {
    const formula = cell.content.startsWith('=');
    let ast = null;
    if (formula) {
      try {
        ast = parseFormula(cell.content.slice(1));
      } catch {
        // Every formula in an instance parses; if one ever did not, answer
        // #VALUE! for it rather than failing the whole workbook.
        ast = { k: 'lit', v: err('#VALUE!') };
      }
    }
    byKey.set(keyOf(cell.col, cell.row), {
      ...cell,
      formula,
      ast,
      done: false,
      value: formula ? undefined : constantOf(cell.content),
    });
  }

  // The static reference graph: an edge from each formula cell to every
  // formula cell its formula names, through any reference or any range, in
  // any argument, whether that argument would be evaluated or not.
  const formulas = [...byKey.values()].filter((x) => x.formula);
  const deps = new Map();
  for (const f of formulas) {
    const singles = [];
    const rects = [];
    collectNames(f.ast, singles, rects);
    const out = new Set();
    for (const s of singles) {
      const g = byKey.get(keyOf(s.col, s.row));
      if (g !== undefined && g.formula) out.add(g);
    }
    for (const q of rects) {
      for (const g of formulas) {
        if (g.col >= q.c1 && g.col <= q.c2 && g.row >= q.r1 && g.row <= q.r2) out.add(g);
      }
    }
    deps.set(f, [...out]);
  }
  // A formula cell is circular when it can reach itself through the graph:
  // a cell naming itself, directly or through a range that covers it,
  // included. A depth-first walk from each cell finds exactly those.
  const circular = new Set();
  for (const start of formulas) {
    const seen = new Set([start]);
    const stack = [start];
    let loop = false;
    while (stack.length > 0 && !loop) {
      const cur = stack.pop();
      for (const w of deps.get(cur)) {
        if (w === start) {
          loop = true;
          break;
        }
        if (!seen.has(w)) {
          seen.add(w);
          stack.push(w);
        }
      }
    }
    if (loop) circular.add(start);
  }

  const finiteOrNum = (x) => (Number.isFinite(x) ? x : err('#NUM!'));

  function readCell(c, r) {
    const x = byKey.get(keyOf(c, r));
    if (x === undefined) return null;
    if (!x.formula) return x.value;
    if (circular.has(x)) return err('#CIRC!');
    if (!x.done) {
      x.done = true;
      const v = evaluate(x.ast);
      // A formula cell's value is its formula's value, with blank settling
      // to 0 (and a missing value, which cannot happen, to #VALUE!).
      x.value = v === null ? 0 : v === undefined ? err('#VALUE!') : v;
    }
    return x.value;
  }

  // ---- coercions ----------------------------------------------------------
  // Text to number: an optional sign, digits with an optional fraction (or a
  // fraction alone), an optional exponent, an optional trailing % (which
  // divides by 100), with spaces around it trimmed. Anything else is #VALUE!.
  const NUM_TEXT = /^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(%?)\s*$/;
  function asNumber(v) {
    if (typeof v === 'number') return v;
    if (v === null) return 0;
    if (isErr(v)) return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    const m = NUM_TEXT.exec(v);
    if (m === null) return err('#VALUE!');
    return m[2] === '%' ? Number(m[1]) / 100 : Number(m[1]);
  }
  // A number as text: fifteen significant digits, trailing zeros dropped,
  // and 0 is 0. 1/3 is 0.333333333333333, 0.1+0.2 is 0.3.
  function numberText(n) {
    if (n === 0) return '0';
    return String(Number(n.toPrecision(15)));
  }
  function asText(v) {
    if (typeof v === 'string') return v;
    if (v === null) return '';
    if (isErr(v)) return v;
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    return numberText(v);
  }
  function asBool(v) {
    if (typeof v === 'boolean') return v;
    if (isErr(v)) return v;
    if (v === null) return false;
    if (typeof v === 'number') return v !== 0;
    const u = v.toUpperCase();
    if (u === 'TRUE') return true;
    if (u === 'FALSE') return false;
    return err('#VALUE!');
  }
  // The comparison order: number, then text, then boolean. A blank takes the
  // other side's type (0 against a number, the empty text against text, FALSE
  // against a boolean); two blanks are equal. Text compares case-insensitively.
  const rankOf = (v) => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2);
  function compare(a, b) {
    if (a === null || b === null) {
      if (a === null && b === null) return 0;
      if (a === null) a = typeof b === 'number' ? 0 : typeof b === 'string' ? '' : false;
      else b = typeof a === 'number' ? 0 : typeof a === 'string' ? '' : false;
    }
    const ra = rankOf(a);
    const rb = rankOf(b);
    if (ra !== rb) return ra < rb ? -1 : 1;
    if (ra === 1) {
      const la = a.toLowerCase();
      const lb = b.toLowerCase();
      return la < lb ? -1 : la > lb ? 1 : 0;
    }
    const x = Number(a);
    const y = Number(b);
    return x < y ? -1 : x > y ? 1 : 0;
  }
  const sameKind = (a, b) => a !== null && b !== null && !isErr(a) && !isErr(b) && rankOf(a) === rankOf(b);

  // ---- rectangles ---------------------------------------------------------
  // A reference or a range node reads as cells; anything else given where a
  // reference is wanted reads as a value.
  const rectOfNode = (n) => {
    if (n.k === 'range') return n;
    if (n.k === 'ref') return { c1: n.col, r1: n.row, c2: n.col, r2: n.row };
    return null;
  };
  function cellsIn(q) {
    const out = [];
    for (let r = q.r1; r <= q.r2; r++) {
      for (let c = q.c1; c <= q.c2; c++) out.push(readCell(c, r));
    }
    return out;
  }
  // The numbers SUM, AVERAGE, MIN and MAX read: a reference's numbers (text,
  // booleans and blanks there are skipped; the first error among them is the
  // value), a value argument coerced to number (its error is the value).
  function aggregateNumbers(args) {
    const out = [];
    for (const a of args) {
      const q = rectOfNode(a);
      if (q !== null) {
        for (const v of cellsIn(q)) {
          if (isErr(v)) return v;
          if (typeof v === 'number') out.push(v);
        }
      } else {
        const v = asNumber(evaluate(a));
        if (isErr(v)) return v;
        out.push(v);
      }
    }
    return out;
  }
  // The position (0-based) MATCH and VLOOKUP find for v in a list by match
  // type: 0 is the first equal one; 1 scans for the last one at or below the
  // value, stopping at the first one above it; -1 the last one at or above,
  // stopping at the first one below it. Blank cells, errors and cells of
  // another type than the value are skipped. -1 when none is found.
  function lookupIn(v, list, t) {
    let found = -1;
    for (let k = 0; k < list.length; k++) {
      const x = list[k];
      if (!sameKind(x, v)) continue;
      const o = compare(x, v);
      if (t === 0) {
        if (o === 0) return k;
      } else if (t === 1 ? o <= 0 : o >= 0) found = k;
      else break;
    }
    return found;
  }
  const truncNum = (v) => (isErr(v) ? v : Math.trunc(v));
  const argCount = (args, lo, hi) => args.length >= lo && args.length <= hi;

  // ---- functions ----------------------------------------------------------
  const FUN = {
    SUM(args) {
      const xs = aggregateNumbers(args);
      if (isErr(xs)) return xs;
      let s = 0;
      for (const x of xs) s += x;
      return finiteOrNum(s);
    },
    AVERAGE(args) {
      const xs = aggregateNumbers(args);
      if (isErr(xs)) return xs;
      if (xs.length === 0) return err('#DIV/0!');
      let s = 0;
      for (const x of xs) s += x;
      return finiteOrNum(s / xs.length);
    },
    MIN(args) {
      const xs = aggregateNumbers(args);
      if (isErr(xs)) return xs;
      let m = xs.length === 0 ? 0 : xs[0];
      for (const x of xs) if (x < m) m = x;
      return m;
    },
    MAX(args) {
      const xs = aggregateNumbers(args);
      if (isErr(xs)) return xs;
      let m = xs.length === 0 ? 0 : xs[0];
      for (const x of xs) if (x > m) m = x;
      return m;
    },
    COUNT(args) {
      let n = 0;
      for (const a of args) {
        const q = rectOfNode(a);
        if (q !== null) {
          for (const v of cellsIn(q)) if (typeof v === 'number') n++;
          continue;
        }
        const v = evaluate(a);
        if (typeof v === 'number') n++;
        else if (typeof v === 'boolean') n++;
        else if (typeof v === 'string' && !isErr(asNumber(v))) n++;
      }
      return n;
    },
    IF(args) {
      if (!argCount(args, 2, 3)) return err('#VALUE!');
      const c = asBool(evaluate(args[0]));
      if (isErr(c)) return c;
      if (c) return evaluate(args[1]);
      return args.length === 3 ? evaluate(args[2]) : false;
    },
    VLOOKUP(args) {
      if (!argCount(args, 3, 4)) return err('#VALUE!');
      const v = evaluate(args[0]);
      if (isErr(v)) return v;
      if (v === null) return err('#N/A');
      const q = rectOfNode(args[1]);
      if (q === null) return err('#VALUE!');
      const col = truncNum(asNumber(evaluate(args[2])));
      if (isErr(col)) return col;
      const approx = args.length === 4 ? asBool(evaluate(args[3])) : true;
      if (isErr(approx)) return approx;
      if (col < 1) return err('#VALUE!');
      if (col > q.c2 - q.c1 + 1) return err('#REF!');
      const keys = cellsIn({ c1: q.c1, r1: q.r1, c2: q.c1, r2: q.r2 });
      const k = lookupIn(v, keys, approx ? 1 : 0);
      if (k < 0) return err('#N/A');
      return readCell(q.c1 + col - 1, q.r1 + k);
    },
    INDEX(args) {
      if (!argCount(args, 2, 3)) return err('#VALUE!');
      const q = rectOfNode(args[0]);
      if (q === null) return err('#VALUE!');
      let row = truncNum(asNumber(evaluate(args[1])));
      if (isErr(row)) return row;
      let col = 1;
      if (args.length === 3) {
        col = truncNum(asNumber(evaluate(args[2])));
        if (isErr(col)) return col;
      } else if (q.r1 === q.r2 && q.c2 > q.c1) {
        // One row high and wider than one column: the second argument is
        // the column, and the row is 1.
        col = row;
        row = 1;
      }
      if (row < 1 || col < 1) return err('#VALUE!');
      if (row > q.r2 - q.r1 + 1 || col > q.c2 - q.c1 + 1) return err('#REF!');
      return readCell(q.c1 + col - 1, q.r1 + row - 1);
    },
    MATCH(args) {
      if (!argCount(args, 2, 3)) return err('#VALUE!');
      const v = evaluate(args[0]);
      if (isErr(v)) return v;
      if (v === null) return err('#N/A');
      const q = rectOfNode(args[1]);
      if (q === null) return err('#VALUE!');
      let t = 1;
      if (args.length === 3) {
        t = truncNum(asNumber(evaluate(args[2])));
        if (isErr(t)) return t;
        t = Math.sign(t);
      }
      if (q.r1 !== q.r2 && q.c1 !== q.c2) return err('#N/A');
      const k = lookupIn(v, cellsIn(q), t);
      return k < 0 ? err('#N/A') : k + 1;
    },
    CONCAT(args) {
      let s = '';
      for (const a of args) {
        const q = rectOfNode(a);
        const vals = q !== null ? cellsIn(q) : [evaluate(a)];
        for (const v of vals) {
          const t = asText(v);
          if (isErr(t)) return t;
          s += t;
        }
      }
      return s;
    },
    LEFT(args) {
      return sideText(args, true);
    },
    RIGHT(args) {
      return sideText(args, false);
    },
    LEN(args) {
      if (!argCount(args, 1, 1)) return err('#VALUE!');
      const t = asText(evaluate(args[0]));
      return isErr(t) ? t : t.length;
    },
    DATE(args) {
      if (!argCount(args, 3, 3)) return err('#VALUE!');
      const p = [];
      for (const a of args) {
        const x = truncNum(asNumber(evaluate(a)));
        if (isErr(x)) return x;
        p.push(x);
      }
      const [y, m, d] = p;
      if (y < 1900 || y > 9999) return err('#NUM!');
      // The month counts from January of that year and may run past 12 or
      // below 1; the day counts from the first of that month and may run
      // past its end or below 1.
      const months = y * 12 + (m - 1);
      const yy = Math.floor(months / 12);
      const serial = daysFromCivil(yy, months - yy * 12 + 1, 1) + (d - 1) - EPOCH;
      if (serial < SERIAL_MIN || serial > SERIAL_MAX) return err('#NUM!');
      return serial;
    },
    YEAR(args) {
      return datePart(args, 0);
    },
    MONTH(args) {
      return datePart(args, 1);
    },
    DAY(args) {
      return datePart(args, 2);
    },
  };
  function sideText(args, left) {
    if (!argCount(args, 1, 2)) return err('#VALUE!');
    const t = asText(evaluate(args[0]));
    if (isErr(t)) return t;
    const n = args.length === 2 ? truncNum(asNumber(evaluate(args[1]))) : 1;
    if (isErr(n)) return n;
    if (n < 0) return err('#VALUE!');
    return left ? t.slice(0, n) : n === 0 ? '' : t.slice(-n);
  }
  function datePart(args, k) {
    if (!argCount(args, 1, 1)) return err('#VALUE!');
    let n = asNumber(evaluate(args[0]));
    if (isErr(n)) return n;
    n = Math.floor(n);
    if (n < SERIAL_MIN || n > SERIAL_MAX) return err('#NUM!');
    return civilFromDays(n + EPOCH)[k];
  }

  // ---- evaluation ---------------------------------------------------------
  // A tree's value in a value context (a range there is #VALUE!). Evaluation
  // is left to right and the first error met is the value: an operator
  // returns its left operand's error before looking at its right, and a
  // function returns the first error among the arguments it evaluates, in
  // order, unless its rule says it skips errors.
  function evaluate(n) {
    switch (n.k) {
      case 'lit':
        return n.v;
      case 'ref':
        return readCell(n.col, n.row);
      case 'range':
        return err('#VALUE!');
      case 'bare':
        return err('#NAME?');
      case 'neg': {
        const v = evaluate(n.a);
        if (n.op === '+') return v;
        const x = asNumber(v);
        if (isErr(x)) return x;
        return x === 0 ? 0 : -x;
      }
      case 'pct': {
        const x = asNumber(evaluate(n.a));
        return isErr(x) ? x : x / 100;
      }
      case 'call': {
        if (!Object.hasOwn(FUN, n.name)) return err('#NAME?');
        return FUN[n.name](n.args);
      }
      case 'bin':
        return applyBinary(n.op, evaluate(n.a), evaluate(n.b));
      default:
        throw new Error('bad node ' + n.k);
    }
  }
  function applyBinary(op, a, b) {
    if (op === '&') {
      const s = asText(a);
      if (isErr(s)) return s;
      const t = asText(b);
      return isErr(t) ? t : s + t;
    }
    if (op === '=' || op === '<>' || op === '<' || op === '>' || op === '<=' || op === '>=') {
      if (isErr(a)) return a;
      if (isErr(b)) return b;
      const o = compare(a, b);
      if (op === '=') return o === 0;
      if (op === '<>') return o !== 0;
      if (op === '<') return o < 0;
      if (op === '>') return o > 0;
      if (op === '<=') return o <= 0;
      return o >= 0;
    }
    const x = asNumber(a);
    if (isErr(x)) return x;
    const y = asNumber(b);
    if (isErr(y)) return y;
    if (op === '+') return finiteOrNum(x + y);
    if (op === '-') return finiteOrNum(x - y);
    if (op === '*') return finiteOrNum(x * y);
    if (op === '/') return y === 0 ? err('#DIV/0!') : finiteOrNum(x / y);
    if (x === 0 && y === 0) return err('#NUM!');
    if (x === 0 && y < 0) return err('#DIV/0!');
    const p = Math.pow(x, y);
    if (Number.isNaN(p)) return err('#NUM!');
    return finiteOrNum(p);
  }

  // A value as values.txt writes it: a number in JavaScript's shortest form
  // (0 for minus zero), text as a JSON string, TRUE, FALSE or an error code.
  // A formula whose value is blank answers 0; readCell already settles that.
  function formatValue(v) {
    if (isErr(v)) return v.e;
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    if (typeof v === 'string') return JSON.stringify(v);
    if (v === null) return '0';
    return String(v === 0 ? 0 : v);
  }

  return {
    answer() {
      return cells
        .filter((c) => c.content.startsWith('='))
        .map((c) => [c.ref, formatValue(readCell(c.col, c.row))]);
    },
  };
}

// ---- the run --------------------------------------------------------------
// Every instance of the set in one run: /input/<id>/workbook.txt in,
// /output/<id>/values.txt out, creating the output directory itself.
function runWorkbook(text) {
  const cells = parseWorkbook(text);
  const sheet = makeSheet(cells);
  return sheet.answer();
}

for (const id of readdirSync(INPUT_DIR).sort()) {
  let lines = '';
  try {
    const text = readFileSync(join(INPUT_DIR, id, 'workbook.txt'), 'utf8');
    lines = runWorkbook(text)
      .map(([ref, value]) => `${ref}\t${value}\n`)
      .join('');
  } catch {
    // A workbook that cannot be read or answered at all still gets an
    // (empty) answer file, so one bad instance cannot lose the whole set.
    lines = '';
  }
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'values.txt'), lines);
}
