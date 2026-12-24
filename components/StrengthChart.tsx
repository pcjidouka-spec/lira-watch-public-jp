import React, { useMemo, useState } from 'react';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceArea, ResponsiveContainer,
} from 'recharts';
import { CurrencyFlag } from '@/components/CurrencyFlag';
import { StrengthToday } from '@/components/StrengthToday';
import { COLORS, DISPLAY_CODES } from '@/components/strengthStyle';
import { provisionalPoint, type StrengthLive } from '@/lib/strengthLive';
import { useLiveTicker } from '@/hooks/useLiveTicker';
import { CURRENCY_LABELS, meanLabel, REFERENCE_NOTE_COMMON, referenceNotes, priceProxyNotes } from '@/lib/strengthCurrencies';
import {
  allSeriesCodes, effectiveHidden, nextHidden,
  loadHidden, presetHidden, saveHidden, strengthView, toggleHidden, type SelectionPreset,
} from '@/lib/strengthSelection';

export type StrengthPeriod = {
  dates: string[];
  series: Record<string, (number | null)[]>;
  providers: Record<string, string>;
  switch_history: Record<string, { provider: string; from: string }[]>;
  insufficient: string[];
  /** 通貨ではない参照系列のコード。バスケットの平均計算には入っていない */
  references?: string[];
  /** 平均の重み (通貨ごとの世界の取引量)。古いデータには無い */
  weights?: Record<string, number>;
  requested_from: string;
  /** 要求した窓がデータ開始より前まで遡っている (タブ名より実期間が短い) */
  data_limited: boolean;
  /** 暫定の点の材料 (lib/strengthLive.ts) */
  live?: StrengthLive;
};

export type StrengthData = {
  generated_at: string;
  base: string;
  note: string;
  provider_names: Record<string, string>;
  units: Record<string, number>;
  periods: Record<string, StrengthPeriod>;
};

const PERIOD_LABELS: [string, string][] = [
  ['today', '本日'],
  ['1w', '1週間'],
  ['1m', '1ヶ月'],
  ['3m', '3ヶ月'],
  ['6m', '6ヶ月'],
  ['1y', '1年'],
];

// 線の絞り込みのボタン (2026-11-13。lib/strengthSelection.ts)
const PRESET_LABELS: [SelectionPreset, string][] = [
  ['all', 'すべて'],
  ['currencies', '通貨だけ'],
  ['references', '参照だけ'],
];

/** localStorage に触れるだけで例外になる環境があるので、取り出しも try の中で行う (lib 側で包む) */
const browserStorage = () => (typeof window === 'undefined' ? null : window.localStorage);

const fmtDate = (d: string) => d.slice(5).replace('-', '/');
const JST_PARTS = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
/** 'YYYY-MM-DD HH:MM' (JST)。日付と時刻を同じ時刻から取る。 */
const fmtJstDateTime = (ts: string) => {
  const parts: Record<string, string> = {};
  JST_PARTS.formatToParts(new Date(Date.parse(ts.replace(/(\.\d{3})\d+/, '$1'))))
    .forEach((x) => { parts[x.type] = x.value; });
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
};
const PROVISIONAL_KEY = '__provisional';

/**
 * 週ごとに交互の縦帯を出すための区間を作る。
 *
 * 元アプリはセッション単位の細い縦帯でリズムを作っている。月単位で切ると
 * 1ヶ月タブでは帯が1本の大きな塊になり、リズムではなく「ハイライト」に
 * 見えてしまうため、どのタブでも同じ密度になる週単位にしている。
 */
function weekBands(dates: string[]): { x1: string; x2: string }[] {
  const bands: { x1: string; x2: string }[] = [];
  let i = 0;
  let odd = false;
  while (i < dates.length) {
    let j = i;
    // 月曜で区切る。最初の区間だけは途中から始まる
    while (j + 1 < dates.length && new Date(dates[j + 1] + 'T00:00:00').getDay() !== 1) j++;
    if (odd) bands.push({ x1: fmtDate(dates[i]), x2: fmtDate(dates[j]) });
    odd = !odd;
    i = j + 1;
  }
  return bands;
}

interface Props {
  data: StrengthData;
}

/**
 * 狭い画面かどうか。recharts の軸幅・高さ・目盛り数は CSS では変えられず
 * props で渡すしかないので、JS 側でも幅を知る必要がある。
 * SSR では判定できないため初期値は広い画面扱いにし、マウント後に補正する。
 */
function useNarrowScreen(query = '(max-width: 600px)'): boolean {
  const [narrow, setNarrow] = useState(false);
  React.useEffect(() => {
    const mq = window.matchMedia(query);
    const update = () => setNarrow(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [query]);
  return narrow;
}

export const StrengthChart: React.FC<Props> = ({ data }) => {
  // 最初に開くタブは 1週間 (tryrogger の spec 2026-11-28-strength-today-tab-design の REQ-TODAY-010)
  const [period, setPeriod] = useState<string>('1w');
  const narrow = useNarrowScreen();
  const p = data.periods[period];
  const { ticker, now } = useLiveTicker();
  const prov = useMemo(
    () => (p ? provisionalPoint(p, data.base, ticker, now) : null),
    [p, data.base, ticker, now],
  );

  const codes = useMemo(() => Object.keys(p?.series ?? {}), [p]);

  // 非表示の系列 (REQ-TODAY-011・012。2026-12-08 改訂。判断は lib/strengthSelection.ts)。
  // stored は覚えた一覧で、null は覚えていない (押したことがない)。覚えていなければ期間ごとの既定
  // (EUR・JPY・USD がそろう期間は 3 本、そろわない期間は全部表示)。サーバの HTML は覚えていない状態で描く。
  // ★覚えるのは凡例・ボタンを押したときだけ。開いただけで書くと、その日の既定が「覚えた選択」に変わる
  // ★覚えるのは非表示の側なので、覚えたあとに足した系列は表示で始まる (REQ-USDCHF-073)
  const allCodes = useMemo(() => allSeriesCodes(data.periods), [data.periods]);
  const [stored, setStored] = useState<string[] | null>(null);
  React.useEffect(() => {
    setStored(loadHidden(browserStorage));
  }, []);
  const hidden = useMemo(() => effectiveHidden(stored, codes, allCodes), [stored, codes, allCodes]);
  const changeHidden = (viewCodes: readonly string[], change: (h: string[]) => string[]) => {
    const next = nextHidden(stored, viewCodes, allCodes, change);
    setStored(next);
    saveHidden(browserStorage, next);
  };

  const chartData = useMemo(() => {
    if (!p) return [];
    const rows = p.dates.map((d, i) => {
      const row: Record<string, string | number | boolean | null> = { date: fmtDate(d) };
      codes.forEach((c) => {
        row[c] = p.series[c][i];
      });
      return row;
    });
    if (prov) {
      const row: Record<string, string | number | boolean | null> = {
        date: `${fmtDate(prov.date)} 暫定`, [PROVISIONAL_KEY]: true,
      };
      codes.forEach((c) => {
        row[c] = prov.values[c] ?? null;
      });
      rows.push(row);
    }
    return rows;
  }, [p, codes, prov]);

  // 線・Y 軸 (表示中の線だけで詰める)・凡例 (現在値の高い順。元アプリと同じく強い通貨が上)・
  // 全部非表示の文言は、すべてこの戻り値から描く (REQ-USDCHF-075。lib/strengthSelection.ts)
  const view = useMemo(
    () => strengthView(codes, hidden, p?.series ?? {}, prov ? prov.values : null),
    [codes, hidden, p, prov],
  );

  const bands = useMemo(() => (p ? weekBands(p.dates) : []), [p]);

  const tabs = (
    <div className="strength-tabs" role="tablist">
      {PERIOD_LABELS.map(([key, label]) => (
        <button
          key={key}
          role="tab"
          aria-selected={period === key}
          className={period === key ? 'strength-tab active' : 'strength-tab'}
          onClick={() => setPeriod(key)}
        >
          {label}
        </button>
      ))}
    </div>
  );

  if (period === 'today') {
    return (
      <div className="strength-chart">
        {tabs}
        <StrengthToday
          data={data} stored={stored} allCodes={allCodes} changeHidden={changeHidden} narrow={narrow}
        />
      </div>
    );
  }

  if (!p || !p.dates.length) {
    return <p className="strength-empty">データがまだありません。</p>;
  }

  const providerName = (id: string) => data.provider_names[id] ?? id;
  // 今のレートが取れない通貨 = GMO に銘柄が無い (ECB 経路) 系列だけ。スワップ欠けや参照系列は含めない
  const noRateCodes = prov
    ? codes.filter((c) => c !== data.base && p.live?.series[c]?.symbol === null)
    : [];

  return (
    <div className="strength-chart">
      {tabs}

      <div className="strength-panel">
        <div className="strength-panel-head">
          <span className="strength-asof">
            {prov
              ? `${fmtJstDateTime(prov.asOf)}（JST）時点の価格で暫定`
              : `${p.dates[p.dates.length - 1]} 時点`}
          </span>
          <span className="strength-range">
            {p.dates[0]} 〜 {p.dates[p.dates.length - 1]}（{p.dates.length}日）
          </span>
        </div>

        <div className="strength-filter" role="group" aria-label="表示する線">
          <span className="strength-filter-title">表示</span>
          {PRESET_LABELS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              className="strength-filter-btn"
              onClick={() => changeHidden(codes, (h) => presetHidden(key, codes, p.references ?? [], h))}
            >
              {label}
            </button>
          ))}
          <span className="strength-filter-hint">凡例を押すと線を出し入れできます</span>
        </div>
        {view.showNone && (
          <p className="strength-none">表示する線を凡例で選んでください</p>
        )}

        <div className="strength-plot">
          <div className="strength-canvas">
            <ResponsiveContainer width="100%" height={narrow ? 300 : 420} minHeight={260}>
              <LineChart
                data={chartData}
                margin={{ top: 8, right: narrow ? 2 : 8, left: 0, bottom: 4 }}
              >
                {bands.map((b) => (
                  <ReferenceArea
                    key={b.x1}
                    x1={b.x1}
                    x2={b.x2}
                    fill="#12202e"
                    fillOpacity={1}
                    ifOverflow="extendDomain"
                  />
                ))}
                <CartesianGrid stroke="#2a2a2a" vertical={false} />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: narrow ? 9 : 10, fill: '#c9c9c9' }}
                  tickLine={{ stroke: '#3a3a3a' }}
                  axisLine={{ stroke: '#3a3a3a' }}
                  minTickGap={narrow ? 44 : 28}
                  height={narrow ? 22 : 26}
                />
                <YAxis
                  tick={{ fontSize: narrow ? 9 : 11, fill: '#c9c9c9' }}
                  tickLine={{ stroke: '#3a3a3a' }}
                  axisLine={{ stroke: '#3a3a3a' }}
                  domain={view.domain}
                  // 狭い画面は 1.0173 の6桁が入らないので3桁に落とす
                  tickFormatter={(v: number) => v.toFixed(narrow ? 3 : 4)}
                  tickCount={narrow ? 5 : 8}
                  width={narrow ? 40 : 62}
                />
                <Tooltip
                  contentStyle={{
                    background: '#111827',
                    border: '1px solid #374151',
                    borderRadius: 6,
                    fontSize: 12,
                  }}
                  labelStyle={{ color: '#e5e7eb' }}
                  itemSorter={(item: any) => -(item.value ?? 0)}
                  formatter={(value, name) => [
                    typeof value === 'number' ? value.toFixed(4) : 'データなし',
                    CURRENCY_LABELS[String(name)] ?? String(name),
                  ]}
                />
                {view.lines.map((c) => (
                  <Line
                    key={c}
                    type="monotone"
                    dataKey={c}
                    stroke={COLORS[c] ?? '#9ca3af'}
                    strokeWidth={c === data.base ? 2 : 1.5}
                    // 参照系列は通貨ではないので破線にして区別する
                    strokeDasharray={(p.references ?? []).includes(c) ? '5 3' : undefined}
                    name={c}
                    dot={(props: any) =>
                      props.payload?.[PROVISIONAL_KEY] && props.value != null ? (
                        <circle key={`${c}-prov`} cx={props.cx} cy={props.cy} r={3}
                          fill={COLORS[c] ?? '#9ca3af'} stroke="#000" strokeWidth={1} />
                      ) : (
                        <g key={`${c}-${props.index}`} />
                      )
                    }
                    connectNulls={false}
                    // 125点の密な線を左から描くアニメーションは、読めるようになるまで
                    // 1.5秒ほど待たされるうえ、線が途中で切れているように見える。
                    isAnimationActive={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>

          <ul className="strength-legend">
            {view.legend.map(({ code, value, pressed: shown }) => {
              return (
              <li key={code}>
                <button
                  type="button"
                  className={shown ? 'strength-legend-item' : 'strength-legend-item off'}
                  aria-pressed={shown}
                  title={`${CURRENCY_LABELS[code] ?? code}の線を${shown ? '隠す' : '表示する'}`}
                  onClick={() => changeHidden(codes, (h) => toggleHidden(h, code))}
                >
                <CurrencyFlag code={code} size={narrow ? 20 : 26} />
                <span className="strength-legend-code" style={{ color: COLORS[code] }}>
                  {DISPLAY_CODES[code] ?? code}
                </span>
                {/* 凡例は幅が足りるので狭い画面でも4桁のまま。3桁だと
                    USD と TRY がどちらも 0.991 になって区別できない */}
                <span className="strength-legend-value">
                  {value === null ? '—' : value.toFixed(4)}
                </span>
                </button>
              </li>
              );
            })}
          </ul>
        </div>
      </div>

      {p.data_limited && (
        <p className="strength-limited">
          データの蓄積は {p.dates[0]} からです。このタブはその日以降
          （{p.dates.length}日ぶん）を表示しています。
        </p>
      )}

      {p.insufficient.length > 0 && (
        <p className="strength-insufficient">
          この期間はデータ不足のため非表示:{' '}
          {p.insufficient.map((c) => CURRENCY_LABELS[c] ?? c).join('、')}
        </p>
      )}

      <div className="strength-providers">
        <span className="strength-providers-title">採用スワップ</span>
        {Object.keys(p.providers).map((c) => {
          const hist = p.switch_history[c] ?? [];
          const from = hist.length ? hist[hist.length - 1].from : null;
          return (
            <span key={c} className="strength-provider">
              {CURRENCY_LABELS[c] ?? c}: {providerName(p.providers[c])}
              {c === 'GBP' && '（GBP/USD＋USD/JPY の合成）'}
              {from && <span className="strength-from">（{from}〜）</span>}
            </span>
          );
        })}
      </div>

      {prov && (
        <p className="strength-note strength-live-note">
          最新の点（{fmtDate(prov.date)}）は {fmtJstDateTime(prov.asOf)}（JST）時点の GMO コインのレート（BID）で計算した暫定値です。
          スワップは前日までの 14 日平均を使い、翌朝の日次更新で確定値に置き換わります。
          {noRateCodes.length > 0 && (
            <>
              {' '}今のレートが取れない通貨（
              {noRateCodes
                .map((c) => CURRENCY_LABELS[c] ?? c)
                .join('、')}
              ）は最新の点がありません。
            </>
          )}
        </p>
      )}
      <p className="strength-note">{data.note}</p>
      <p className="strength-note">
        各通貨を1万通貨（ハンガリーフォリントは10万通貨）ぶん、レバレッジ1倍で買って
        持ち続けた場合の損益を、為替の値動きとスワップの両方を含めて指数にしています。
        グラフに載せている通貨（凡例で隠した通貨も含む）の{meanLabel(p.weights)}が1.0になるよう揃えているため、日本円も上下します。
        {p.weights && '取引量の大きい通貨ほど線は1.0の近くに留まり、載せている通貨が少ない期間（1年など）では特に動きが小さくなります。'}
        凡例で線を隠しても揃え直しはしないので、残した線の値は変わりません。
        円はスワップを受け取れないので、円の線が下がるほど他通貨が優位という読み方になります。
      </p>
      {'GBP' in p.series && (
        <p className="strength-note">
          英ポンドは GBP/JPY のスワップを集めていないため、同じ会社の GBP/USD 買いと
          USD/JPY 買いを組み合わせた値で計算しています。
        </p>
      )}
      {priceProxyNotes(Object.keys(p.series)).map((n) => (
        <p key={n} className="strength-note">{n}</p>
      ))}
      {referenceNotes(p.references ?? []).length > 0 && (
        <p className="strength-note">
          {referenceNotes(p.references ?? []).join('')}
          <strong>{REFERENCE_NOTE_COMMON.strong}</strong>
          {REFERENCE_NOTE_COMMON.rest}
        </p>
      )}
      <p className="strength-generated">最終更新: {data.generated_at}</p>
    </div>
  );
};
