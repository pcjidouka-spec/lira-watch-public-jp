import React, { useMemo } from 'react';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts';
import { CurrencyFlag } from '@/components/CurrencyFlag';
import { COLORS, DISPLAY_CODES } from '@/components/strengthStyle';
import type { StrengthData } from '@/components/StrengthChart';
import { useIntraday } from '@/hooks/useIntraday';
import { CURRENCY_LABELS, meanLabel } from '@/lib/strengthCurrencies';
import { buildIntraday, fmtJstHm, intradayHeading, intradayMembers } from '@/lib/strengthIntraday';
import { effectiveHidden, presetHidden, strengthView, toggleHidden } from '@/lib/strengthSelection';

const NO_DATA = '本日のデータはありません（土日・取引開始前・取得できなかったとき）';
const NOTE = 'スワップを含まない値動きだけです。人民元・ポーランドズロチと、破線のポジションは表示していません。';


type Props = {
  data: StrengthData;
  /** 覚えた非表示の一覧。null は覚えていない (StrengthChart と共有。REQ-TODAY-011・012) */
  stored: string[] | null;
  allCodes: readonly string[];
  changeHidden: (viewCodes: readonly string[], change: (h: string[]) => string[]) => void;
  narrow: boolean;
};

/** 本日タブ (REQ-TODAY-005〜008)。計算はすべて lib/strengthIntraday.ts */
export const StrengthToday: React.FC<Props> = ({ data, stored, allCodes, changeHidden, narrow }) => {
  const members = useMemo(() => intradayMembers(data.periods['1w'], data.base), [data]);
  const symbols = useMemo(() => Object.values(members), [members]);
  const { data: raw, loading } = useIntraday(symbols);
  const weights = data.periods['1w']?.weights;
  const points = useMemo(
    () => (raw ? buildIntraday(raw, members, data.base, weights) : null),
    [raw, members, data.base, weights],
  );

  const codes = useMemo(() => [data.base, ...Object.keys(members)], [data.base, members]);
  const series = useMemo(() => {
    const out: Record<string, number[]> = {};
    for (const c of codes) out[c] = (points ?? []).map((p) => p.values[c]);
    return out;
  }, [codes, points]);
  const hidden = useMemo(() => effectiveHidden(stored, codes, allCodes), [stored, codes, allCodes]);
  const view = useMemo(() => strengthView(codes, hidden, series, null), [codes, hidden, series]);
  const chartData = useMemo(
    () => (points ?? []).map((p) => ({ time: fmtJstHm(p.ms), ...p.values })),
    [points],
  );

  if (loading) return <p className="strength-empty">読み込み中…</p>;
  if (!raw || !points) return <p className="strength-empty">{NO_DATA}</p>;

  return (
    <>
      <div className="strength-panel">
        <div className="strength-panel-head">
          <span className="strength-asof">
            {intradayHeading(raw.tradingDate, points)}
          </span>
        </div>
        <div className="strength-filter" role="group" aria-label="表示する線">
          <span className="strength-filter-title">表示</span>
          {/* 本日タブは参照系列が無いので「すべて」だけ (2026-12-08 オーナー決定) */}
          <button
            type="button"
            className="strength-filter-btn"
            onClick={() => changeHidden(codes, (h) => presetHidden('all', codes, [], h))}
          >
            すべて
          </button>
          <span className="strength-filter-hint">凡例を押すと線を出し入れできます</span>
        </div>
        {view.showNone && <p className="strength-none">表示する線を凡例で選んでください</p>}
        <div className="strength-plot">
          <div className="strength-canvas">
            <ResponsiveContainer width="100%" height={narrow ? 300 : 420} minHeight={260}>
              <LineChart data={chartData} margin={{ top: 8, right: narrow ? 2 : 8, left: 0, bottom: 4 }}>
                <CartesianGrid stroke="#2a2a2a" vertical={false} />
                <XAxis
                  dataKey="time"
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
                  tickFormatter={(v: number) => v.toFixed(narrow ? 3 : 4)}
                  tickCount={narrow ? 5 : 8}
                  width={narrow ? 40 : 62}
                />
                <Tooltip
                  contentStyle={{ background: '#111827', border: '1px solid #374151', borderRadius: 6, fontSize: 12 }}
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
                    name={c}
                    dot={false}
                    isAnimationActive={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
          <ul className="strength-legend">
            {view.legend.map(({ code, value, pressed: shown }) => (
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
                  <span className="strength-legend-value">{value === null ? '—' : value.toFixed(4)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <p className="strength-note">{NOTE}</p>
      <p className="strength-note">
        価格は GMO コインの 5 分足（BID）で、取引日の最初の 5 分足の始値を 1.0 にしています。
        グラフに載せている通貨（凡例で隠した通貨も含む）の{meanLabel(weights)}が 1.0 になるよう揃えているため、日本円も上下します。
      </p>
    </>
  );
};
