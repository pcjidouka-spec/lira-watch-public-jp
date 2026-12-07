// 強弱グラフの線の絞り込み (2026-11-13 オーナー依頼「表示する通貨を選択して絞れるようにしたい」)。
// 要件の正本: tryrogger の docs/superpowers/specs/2026-11-12-usdchf-replaces-usdtry-design.md
// の改訂 2026-11-13 (REQ-USDCHF-070〜074)。
// 判断はここに置き、components/StrengthChart.tsx はこれを呼ぶだけにする (部品を描くテストの道具が無いため)。

/**
 * 非表示の系列のコードの一覧を JSON の配列で覚えるキー。
 * v2 (2026-12-08): 最初に表示する線を EUR・JPY・USD の 3 本にした (tryrogger の spec
 * 2026-11-28-strength-today-tab-design の REQ-TODAY-011・012)。v1 はページを開くたびに保存していたので
 * ほぼ全員が「全部表示」を覚えており、v1 を読むと 3 本の初期状態が誰にも届かない。v1 は読まない
 */
export const HIDDEN_STORAGE_KEY = 'lira-watch.strength.hidden.v2';

/** 覚えていない閲覧者に最初に表示する系列 (REQ-TODAY-011) */
export const DEFAULT_FOCUS: readonly string[] = ['EUR', 'JPY', 'USD'];

export type SelectionPreset = 'all' | 'currencies' | 'references';

type ReadStorage = { getItem(key: string): string | null };
type WriteStorage = { setItem(key: string, value: string): void };

/** 凡例を押したとき: 非表示なら表示に、表示なら非表示にする */
export function toggleHidden(hidden: readonly string[], code: string): string[] {
  return hidden.includes(code) ? hidden.filter((c) => c !== code) : [...hidden, code];
}

/**
 * 「すべて」は非表示の一覧を空にする (どの期間の系列も全部表示に戻る。REQ-USDCHF-071)。
 * 「通貨だけ」「参照だけ」は、いまの期間の系列 (codes) だけを決め直し、
 * いまの期間に無い系列の非表示 (別の期間で選んだもの) は保つ。
 */
export function presetHidden(
  preset: SelectionPreset,
  codes: readonly string[],
  references: readonly string[],
  prevHidden: readonly string[] = [],
): string[] {
  if (preset === 'all') return [];
  const kept = prevHidden.filter((c) => !codes.includes(c));
  const hideNow = codes.filter((c) => {
    const isRef = references.includes(c);
    if (preset === 'currencies') return isRef;
    return !isRef; // 'references'
  });
  return [...kept, ...hideNow];
}

/** 表示する系列。並びは codes のまま */
export function visibleCodes(codes: readonly string[], hidden: readonly string[]): string[] {
  return codes.filter((c) => !hidden.includes(c));
}

/**
 * Y 軸の範囲。表示中の系列 (と、その暫定の点) だけから決める。
 * 起点=1.0 からの乖離が小さいので、実データ幅に合わせて詰める。
 */
export function yDomain(
  series: Record<string, readonly (number | null)[]>,
  provisional: Record<string, number | null> | null,
  visible: readonly string[],
): [number, number] {
  const vals = visible.flatMap((c) =>
    [...(series[c] ?? []), provisional ? provisional[c] ?? null : null].filter(
      (v): v is number => v !== null && v !== undefined,
    ),
  );
  if (!vals.length) return [0.95, 1.05];
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const pad = Math.max((hi - lo) * 0.12, 0.002);
  return [lo - pad, hi + pad];
}

export type LegendEntry = { code: string; value: number | null; pressed: boolean };

/** 部品が描くものすべて (REQ-USDCHF-075)。部品はこれ以外から線・軸・凡例を選び直さない */
export type StrengthView = {
  /** 描く線。並びは codes のまま */
  lines: string[];
  /** Y 軸の範囲。表示中の線だけで決める */
  domain: [number, number];
  /** 凡例。現在値 (暫定の点があればそれ、無ければ最後の確定値) の高い順。非表示も残す */
  legend: LegendEntry[];
  /** 全部を非表示にしたときの文言を出すか */
  showNone: boolean;
};

export function strengthView(
  codes: readonly string[],
  hidden: readonly string[],
  series: Record<string, readonly (number | null)[]>,
  provisional: Record<string, number | null> | null,
): StrengthView {
  const lines = visibleCodes(codes, hidden);
  const latest = (c: string): number | null => {
    const pv = provisional?.[c];
    if (pv !== undefined && pv !== null) return pv;
    const s = series[c] ?? [];
    for (let i = s.length - 1; i >= 0; i--) if (s[i] !== null) return s[i] as number;
    return null;
  };
  const legend = codes
    .map((c) => ({ code: c, value: latest(c), pressed: !hidden.includes(c) }))
    .sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity));
  return { lines, domain: yDomain(series, provisional, lines), legend, showNone: lines.length === 0 };
}

/**
 * 覚えた非表示の一覧を読む。覚えていなければ null (REQ-TODAY-012。空の一覧 = 全部表示を覚えているのと区別する)。
 * localStorage に触れると例外になる環境 (プライベートモード等)・壊れた値・配列でない値も null。
 * 配列なら文字列でない要素は捨てる (残りが空なら全部表示を覚えているものとする)。
 */
export function loadHidden(getStorage: () => ReadStorage | null | undefined): string[] | null {
  try {
    const raw = getStorage()?.getItem(HIDDEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((c): c is string => typeof c === 'string');
  } catch {
    return null;
  }
}

/** すべての期間の系列のコード (重複なし・出てきた順) */
export function allSeriesCodes(periods: Record<string, { series: Record<string, unknown> }>): string[] {
  const out: string[] = [];
  for (const p of Object.values(periods)) {
    for (const c of Object.keys(p.series)) if (!out.includes(c)) out.push(c);
  }
  return out;
}

/**
 * 覚えていない閲覧者の、ある期間の非表示の一覧 (REQ-TODAY-011。2026-12-08 改訂)。
 * その期間の系列 (codes) に DEFAULT_FOCUS がそろえば、すべての期間の系列 (allCodes) から DEFAULT_FOCUS を除いたもの。
 * そろわなければ空の一覧 (全部表示)。1年タブは JPY・TRY・USDCHF_B だけなので、3 本にすると JPY の 1 本しか出ないため
 */
export function periodDefaultHidden(
  codes: readonly string[], allCodes: readonly string[], focus: readonly string[] = DEFAULT_FOCUS,
): string[] {
  if (!focus.every((c) => codes.includes(c))) return [];
  return allCodes.filter((c) => !focus.includes(c));
}

/** いま使う非表示の一覧。覚えていればそれ (空の一覧 = 全部表示も含む)、覚えていなければ期間の既定 (REQ-TODAY-012) */
export function effectiveHidden(
  stored: readonly string[] | null, codes: readonly string[], allCodes: readonly string[],
): string[] {
  return [...(stored ?? periodDefaultHidden(codes, allCodes))];
}

/** 凡例・ボタンを押したときの、次に覚える一覧。覚えていなければ、いま見ている期間の既定を起点にする (REQ-TODAY-011) */
export function nextHidden(
  stored: readonly string[] | null, codes: readonly string[], allCodes: readonly string[],
  change: (h: string[]) => string[],
): string[] {
  return change(effectiveHidden(stored, codes, allCodes));
}

/** 非表示の一覧を覚える。書けなくても (容量・拒否) 表示は続ける */
export function saveHidden(getStorage: () => WriteStorage | null | undefined, hidden: readonly string[]): void {
  try {
    getStorage()?.setItem(HIDDEN_STORAGE_KEY, JSON.stringify(hidden));
  } catch {
    // 覚えられないだけで、いまの表示には効いている
  }
}
