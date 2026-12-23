import {Fragment, memo, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {CSSProperties, ReactNode} from 'react';
import {Layout, LayoutContent, LayoutHeader, LayoutPanel, StackItem, VStack, HStack} from '@astryxdesign/core/Layout';
import {Grid} from '@astryxdesign/core/Grid';
import {Text, Heading} from '@astryxdesign/core/Text';
import {Card} from '@astryxdesign/core/Card';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {CodeBlock} from '@astryxdesign/core/CodeBlock';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {List, ListItem} from '@astryxdesign/core/List';
import {Badge} from '@astryxdesign/core/Badge';
import {Token} from '@astryxdesign/core/Token';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {Icon} from '@astryxdesign/core/Icon';
import type {IconType} from '@astryxdesign/core/Icon';
import {Switch} from '@astryxdesign/core/Switch';
import {Selector} from '@astryxdesign/core/Selector';
import {Code} from '@astryxdesign/core/Code';
import {StatusDot} from '@astryxdesign/core/StatusDot';
import type {StatusDotVariant} from '@astryxdesign/core/StatusDot';
import {Divider} from '@astryxdesign/core/Divider';
import {useMediaQuery} from '@astryxdesign/core/hooks';
import {Theme} from '@astryxdesign/core/theme';
import {LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer} from 'recharts';
import {BellAlertIcon, ClockIcon, CpuChipIcon} from '@heroicons/react/24/outline';
import {ArrowPathIcon, PauseIcon, PlayIcon, StopIcon} from '@heroicons/react/24/solid';
import {themes, defaultThemeSlug} from './astryx-themes';
import {Fsm, Micro, Vmicro, Cpu, PHASE, FSM_NAMES, disasm} from './sim/core';
import type {Inputs} from './sim/core';
import DATA from './sim/data.json';

// ============= MÔ PHỎNG =============

type Key = 'fsm' | 'mic' | 'vmc' | 'cpu';
const KEYS: Key[] = ['fsm', 'mic', 'vmc', 'cpu'];
const TITLES: Record<Key, string> = {
  fsm: 'FSM cứng',
  mic: 'Vi chương trình ngang',
  vmc: 'Vi chương trình dọc',
  cpu: 'CPU mini',
};
const SIGNAL: Record<Key, string> = {fsm: 'l_fsm', mic: 'l_mic', vmc: 'l_vmc', cpu: 'l_cpu'};
const WINDOW = 200; // số chu kỳ clock hiện trên dạng sóng

type Ev = {id: number; cycle: number; tick: number; k: Key; from: number; to: number; lat: number};
type LatRow = {tick: number; fsm?: number; mic?: number; vmc?: number; cpu?: number};
type PendingLat = {tick: number; tickCycle: number; row: LatRow};
type Wave = {tick: number[]; sensor: number[]; night: number[]} & Record<Key, number[]>;
type Sim = {
  fsm: Fsm; mic: Micro; vmc: Vmicro; cpu: Cpu;
  cycle: number; ticks: number; div: number; tick: number; rst: number; since: number;
  mism: Record<Key, number>;
  lat: Record<Key, number | null>; irAddr: number; wave: Wave; log: Ev[]; evId: number;
  hist: Record<Key, number[]>; latRows: LatRow[]; latRev: number; pending: Record<Key, PendingLat[]>;
};

function freshSim(): Sim {
  return {
    fsm: new Fsm(), mic: new Micro(DATA.micro), vmc: new Vmicro(DATA.vmicro), cpu: new Cpu(DATA.imem),
    cycle: 0, ticks: 0, div: 0, tick: 0, rst: 2, since: 0,
    mism: {fsm: 0, mic: 0, vmc: 0, cpu: 0},
    lat: {fsm: null, mic: null, vmc: null, cpu: null}, irAddr: 0, log: [], evId: 0,
    hist: {fsm: [], mic: [], vmc: [], cpu: []}, latRows: [], latRev: 0,
    pending: {fsm: [], mic: [], vmc: [], cpu: []},
    wave: {tick: [], sensor: [], night: [], fsm: [], mic: [], vmc: [], cpu: []},
  };
}

function push(a: number[], v: number) {
  a.push(v);
  if (a.length > WINDOW) a.shift();
}

// Một cạnh lên clock. Tick là thanh ghi rộng một chu kỳ, giống testbench tb_tlc.v.
function clock(s: Sim, tdiv: number, night: boolean, sensor: boolean) {
  const rst = s.rst > 0 ? 1 : 0;
  const inp: Inputs = {rst, tick: s.tick, night: night ? 1 : 0, sensor: sensor ? 1 : 0};
  if (inp.tick && !rst) {
    s.ticks++;
    s.since = 1;
    const ref = s.fsm.lights();
    for (const k of KEYS) {
      const cur = s[k].lights();
      s.hist[k].push(cur);
      if (s.hist[k].length > 90) s.hist[k].shift();
      if (k !== 'fsm' && cur !== ref) s.mism[k]++;
    }
  } else {
    s.since++;
  }
  if (!rst && s.cpu.st === 0) s.irAddr = s.cpu.pc;
  const before: Record<Key, number> = {
    fsm: s.fsm.lights(), mic: s.mic.lights(), vmc: s.vmc.lights(), cpu: s.cpu.lights(),
  };
  for (const k of KEYS) s[k].step(inp);
  if (!rst && s.ticks > 0) {
    const afterFsm = s.fsm.lights();
    if (afterFsm !== before.fsm) {
      const row: LatRow = {tick: s.ticks, fsm: 1};
      s.latRows.push(row);
      if (s.latRows.length > 30) s.latRows.shift();
      s.latRev++;
      s.lat.fsm = 1;
      for (const k of KEYS) {
        if (k === 'fsm') continue;
        s.pending[k].push({tick: s.ticks, tickCycle: s.cycle, row});
        if (s.pending[k].length > 16) s.pending[k].shift();
      }
      s.log.unshift({id: s.evId++, cycle: s.cycle, tick: s.ticks, k: 'fsm', from: before.fsm, to: afterFsm, lat: 1});
      if (s.log.length > 300) s.log.pop();
    }
    for (const k of KEYS) {
      if (k === 'fsm') continue;
      const afterK = s[k].lights();
      if (afterK !== before[k]) {
        const p = s.pending[k].shift();
        const lat = p ? (s.cycle - p.tickCycle) + 1 : s.since;
        if (p) {
          p.row[k] = lat;
          s.latRev++;
        }
        s.lat[k] = lat;
        s.log.unshift({id: s.evId++, cycle: s.cycle, tick: p ? p.tick : s.ticks, k, from: before[k], to: afterK, lat});
        if (s.log.length > 300) s.log.pop();
      }
    }
  }
  if (!rst) {
    push(s.wave.tick, inp.tick);
    push(s.wave.sensor, inp.sensor);
    push(s.wave.night, inp.night);
    for (const k of KEYS) push(s.wave[k], s[k].lights());
  }
  if (rst) { s.div = 0; s.tick = 0; s.rst--; s.since = 0; }
  else if (s.div === tdiv - 1) { s.div = 0; s.tick = 1; }
  else { s.div++; s.tick = 0; }
  s.cycle++;
}

const hex = (v: number, n: number) => v.toString(16).toUpperCase().padStart(n, '0');
const bin = (v: number, n: number) => v.toString(2).padStart(n, '0');

// ============= ĐÈN GIAO THÔNG =============

const LAMP = ['var(--color-error)', 'var(--color-warning)', 'var(--color-success)'];

// ============= DẠNG SÓNG =============

const PHASE_FILL: Record<string, string> = {
  NSG: 'var(--color-data-categorical-green)',
  EWG: 'var(--color-data-categorical-teal)',
  NSY: 'var(--color-warning)',
  EWY: 'var(--color-warning)',
  AR: 'var(--color-error)',
  FON: 'var(--color-data-categorical-orange)',
  OFF: 'var(--color-neutral)',
};

function Waveform({s}: {s: Sim}) {
  // Bề rộng theo khung chứa để chữ không bị phóng to trên màn hình rộng
  const box = useRef<SVGSVGElement>(null);
  const [W, setW] = useState(1000);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(400, Math.round(el.getBoundingClientRect().width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const LABEL = 70, ROW = 26, BUS = 30, GAP = 6;
  const n = s.wave.tick.length;
  const cw = (W - LABEL) / WINDOW;
  const x = (i: number) => LABEL + (WINDOW - n + i) * cw;
  const digital: Array<[string, number[]]> = [['tick', s.wave.tick], ['sensor', s.wave.sensor], ['night', s.wave.night]];
  const H = digital.length * (ROW + GAP) + KEYS.length * (BUS + GAP) + 18;
  const ticks = s.wave.tick.flatMap((v, i) => (v ? [i] : []));
  let y = 4;
  const rows: ReactNode[] = [];
  for (const [name, arr] of digital) {
    const top = y + 4, bot = y + ROW - 4;
    let d = '';
    arr.forEach((v, i) => {
      const yy = v ? top : bot;
      d += i === 0 ? `M${x(0)},${yy}` : `L${x(i)},${yy}`;
      d += `L${x(i) + cw},${yy}`;
    });
    rows.push(
      <g key={name}>
        <line x1={LABEL} x2={W - 6} y1={bot} y2={bot} stroke="var(--color-text-primary)" strokeOpacity={0.12} />
        <line x1={6} x2={W - 6} y1={y + ROW + GAP / 2} y2={y + ROW + GAP / 2} stroke="var(--color-text-primary)" strokeOpacity={0.08} />
        <text x={6} y={y + ROW / 2 + 4} fontSize={12} fill="var(--color-text-primary)" opacity={0.75}>{name}</text>
        {d && <path d={d} fill="none" stroke="var(--color-data-categorical-blue)" strokeWidth={1.5} />}
      </g>,
    );
    y += ROW + GAP;
  }
  for (const k of KEYS) {
    const arr = s.wave[k];
    const segs: Array<[number, number, number]> = [];
    arr.forEach((v, i) => {
      const last = segs[segs.length - 1];
      if (last && last[2] === v) last[1] = i;
      else segs.push([i, i, v]);
    });
    const top = y + 3, h = BUS - 6;
    rows.push(
      <g key={k}>
        <text x={6} y={y + BUS / 2 + 4} fontSize={12} fill="var(--color-text-primary)" opacity={0.75}>{SIGNAL[k]}</text>
        {segs.map(([a, b, v]) => {
          const x0 = x(a), x1 = x(b) + cw, ph = PHASE[v] ?? 'OFF';
          return (
            <g key={a}>
              <rect x={x0 + 0.5} y={top} width={Math.max(0, x1 - x0 - 1)} height={h} rx={2}
                fill={PHASE_FILL[ph]} fillOpacity={0.22} stroke={PHASE_FILL[ph]} strokeWidth={1.2} />
              {x1 - x0 > 30 && (
                <text x={x0 + 5} y={top + h / 2 + 4} fontSize={12} fill="var(--color-text-primary)">{ph}</text>
              )}
            </g>
          );
        })}
      </g>,
    );
    y += BUS + GAP;
  }
  return (
    <svg ref={box} width="100%" height={H} viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label="Dạng sóng: tick, sensor, night và đèn của bốn bộ điều khiển theo từng chu kỳ clock">
      <rect width={W} height={H} rx={6} fill="var(--color-background-card)" stroke="var(--color-border)" />
      {ticks.map(i => (
        <line key={i} x1={x(i)} x2={x(i)} y1={4} y2={H - 16} stroke="var(--color-text-primary)" strokeOpacity={0.25} strokeDasharray="3 3" />
      ))}
      {rows}
      <text x={LABEL} y={H - 4} fontSize={11} fill="var(--color-text-primary)" opacity={0.6}>
        {Math.max(0, s.cycle - n)}
      </text>
      <text x={W - 6} y={H - 4} fontSize={11} fill="var(--color-text-primary)" opacity={0.6} textAnchor="end">
        chu kỳ {s.cycle}
      </text>
    </svg>
  );
}


// ============= NGÃ TƯ NHÌN TỪ TRÊN XUỐNG =============

function Head({x, y, bits, isVertical}: {x: number; y: number; bits: number; isVertical: boolean}) {
  const w = isVertical ? 20 : 54, h = isVertical ? 54 : 20;
  return (
    <g transform={`translate(${x},${y})`}>
      <rect width={w} height={h} rx={5} fill="var(--color-on-light)" />
      {[0, 1, 2].map(i => {
        const on = ((bits >> (2 - i)) & 1) === 1;
        return (
          <circle key={i} cx={isVertical ? 10 : 10 + i * 17} cy={isVertical ? 10 + i * 17 : 10} r={6}
            fill={on ? LAMP[i] : 'var(--color-data-gray-4)'} opacity={on ? 1 : 0.45} />
        );
      })}
    </g>
  );
}

function Crossroad({l, night, sensor, onCar}: {l: number; night: boolean; sensor: boolean; onCar: () => void}) {
  const ns = (l >> 3) & 7, ew = l & 7;
  const [carFocused, setCarFocused] = useState(false);
  return (
    <svg width="100%" height={300} viewBox="0 0 520 330" preserveAspectRatio="xMidYMid meet" role="group"
      aria-label={`Ngã tư: pha ${PHASE[l] ?? '?'}, ${sensor ? 'có xe chờ ở đường phụ' : 'đường phụ trống'}${night ? ', ban đêm' : ''}`}>
      <rect x={-1500} y={-100} width={3520} height={530} fill="var(--color-background-green)" />
      {/* đường chính Bắc–Nam và đường phụ Đông–Tây */}
      <rect x={220} y={-100} width={80} height={530} fill="var(--color-data-gray-2)" />
      <rect x={-1500} y={125} width={3520} height={80} fill="var(--color-data-gray-2)" />
      <line x1={260} y1={0} x2={260} y2={120} stroke="var(--color-background-card)" strokeWidth={2} strokeDasharray="12 10" />
      <line x1={260} y1={210} x2={260} y2={330} stroke="var(--color-background-card)" strokeWidth={2} strokeDasharray="12 10" />
      <line x1={-1500} y1={165} x2={215} y2={165} stroke="var(--color-background-card)" strokeWidth={2} strokeDasharray="12 10" />
      <line x1={305} y1={165} x2={2020} y2={165} stroke="var(--color-background-card)" strokeWidth={2} strokeDasharray="12 10" />
      {/* vạch dừng */}
      <line x1={220} y1={118} x2={260} y2={118} stroke="var(--color-background-card)" strokeWidth={4} />
      <line x1={260} y1={212} x2={300} y2={212} stroke="var(--color-background-card)" strokeWidth={4} />
      <line x1={213} y1={165} x2={213} y2={205} stroke="var(--color-background-card)" strokeWidth={4} />
      <line x1={307} y1={125} x2={307} y2={165} stroke="var(--color-background-card)" strokeWidth={4} />
      {/* lớp tối ban đêm đặt dưới đèn và nhãn để không làm mờ tín hiệu */}
      {night && <rect x={-1500} y={-100} width={3520} height={530} fill="var(--color-on-light)" opacity={0.28} pointerEvents="none" />}
      {/* đèn */}
      <Head x={192} y={58} bits={ns} isVertical />
      <Head x={308} y={218} bits={ns} isVertical />
      <Head x={150} y={213} bits={ew} isVertical={false} />
      <Head x={316} y={97} bits={ew} isVertical={false} />
      {/* xe chờ ở đường phụ: bấm để bật/tắt cảm biến */}
      <g role="button" tabIndex={0} aria-pressed={sensor}
        aria-label={sensor ? 'Bỏ xe ở đường phụ' : 'Thêm xe ở đường phụ'}
        onClick={onCar}
        onFocus={() => setCarFocused(true)}
        onBlur={() => setCarFocused(false)}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            onCar();
          }
        }}
        style={{cursor: 'pointer', outline: 'none'}}>
        <rect x={40} y={168} width={170} height={36} fill="var(--color-data-gray-2)" />
        {sensor ? (
          <g>
            <rect x={160} y={174} width={44} height={24} rx={6} fill="var(--color-data-categorical-blue)" />
            <rect x={186} y={178} width={12} height={16} rx={2} fill="var(--color-background-card)" opacity={0.7} />
          </g>
        ) : (
          <text x={60} y={191} fontSize={12} fill="var(--color-text-secondary)">bấm để thêm xe</text>
        )}
        <rect x={158} y={170} width={50} height={32} rx={4} fill="none"
          stroke={carFocused ? 'var(--color-data-categorical-blue)' : 'var(--color-text-secondary)'}
          strokeWidth={carFocused ? 2.5 : 1}
          strokeDasharray={carFocused ? undefined : '3 3'}
          opacity={carFocused ? 1 : 0.6} />
      </g>
      <text x={345} y={325} fontSize={12} fill={night ? 'var(--color-background-card)' : 'var(--color-text-secondary)'} transform="rotate(-90 345 325)">Đường chính (Bắc–Nam)</text>
      <text x={14} y={246} fontSize={12} fill={night ? 'var(--color-background-card)' : 'var(--color-text-secondary)'}>Đường phụ (Đông–Tây)</text>
      <text x={16} y={34} fontSize={26} fontWeight={600} fill={night ? 'var(--color-background-card)' : 'var(--color-text-primary)'}>{PHASE[l] ?? '?'}</text>
    </svg>
  );
}

// ============= LISTING =============

// Tìm phần tử cuộn bên trong CodeBlock (không leo ra ngoài để khỏi cuộn cả trang)
function innerScroller(el: HTMLElement | null): HTMLElement | null {
  if (!el) return null;
  for (const c of [el, ...Array.from(el.querySelectorAll<HTMLElement>('*'))]) {
    const o = getComputedStyle(c).overflowY;
    if ((o === 'auto' || o === 'scroll') && c.scrollHeight > c.clientHeight + 2) return c;
  }
  return null;
}

function Listing({lines, cur}: {lines: string[]; cur: number}) {
  const pre = useRef<HTMLPreElement>(null);
  const scrollerRef = useRef<HTMLElement | null>(null);
  const codeText = useMemo(() => lines.join('\n'), [lines]);
  const hl = useMemo(() => [cur + 1], [cur]);
  useEffect(() => {
    if (!scrollerRef.current || !scrollerRef.current.isConnected) {
      scrollerRef.current = innerScroller(pre.current);
    }
    const sc = scrollerRef.current;
    if (!sc) return;
    const lineH = sc.scrollHeight / Math.max(1, lines.length);
    const top = cur * lineH;
    if (top < sc.scrollTop + lineH || top > sc.scrollTop + sc.clientHeight - 2 * lineH) {
      sc.scrollTop = top - sc.clientHeight / 2;
    }
  }, [cur, lines]);
  return (
    <CodeBlock
      ref={pre}
      code={codeText}
      language="plaintext"
      container="card"
      hasLanguageLabel={false}
      hasCopyButton={false}
      highlightLines={hl}
      size="sm"
      width="100%"
      maxHeight={330}
    />
  );
}

const FSM_LINES = [
  'NSG   8 tick   có xe hoặc đêm → NSY, không thì đứng chờ',
  'NSY   3 tick   → AR1',
  'AR1   1 tick   đêm → FON, không thì → EWG',
  'EWG   5 tick   → EWY',
  'EWY   3 tick   → AR2',
  'AR2   1 tick   đêm → FON, không thì → NSG',
  'FON   1 tick   → FOFF',
  'FOFF  1 tick   còn đêm → FON, hết đêm → AR2',
].map((t, i) => `${bin(i, 3)}  ${t}`);
const MICRO_LINES = DATA.micro.slice(0, 8).map((u, i) =>
  `${i}  ${bin(u, 20).replace(/^(\d{6})(\d{4})(\d{2})(\d{4})(\d{4})$/, '$1_$2_$3_$4_$5')}  ${(DATA.microLines[i] ?? '').replace(/^\d+\s+/, '')}`,
);
const VMICRO_LINES = DATA.vmicroLines.slice(0, 31).map((t, i) => `${String(i).padStart(2)}  ${t}`);
const CPU_LINES = DATA.asm.map((t, i) => `${hex(i, 2)}  ${hex(DATA.imem[i], 4)}  ${t}`);

const FILES: Record<Key, {file: string; listing: string}> = {
  fsm: {file: 'rtl/tlc_fsm.v', listing: 'tlc_fsm.v'},
  mic: {file: 'rtl/tlc_micro.v', listing: 'microcode.mem'},
  vmc: {file: 'rtl/tlc_vmicro.v', listing: 'vmicrocode.mem'},
  cpu: {file: 'rtl/mini_cpu.v', listing: 'traffic.asm'},
};

// Thanh ghi, listing và dòng đang chạy của từng bộ điều khiển.
function inspect(k: Key, s: Sim, night: boolean, sensor: boolean) {
  const inp = {night: night ? 1 : 0, sensor: sensor ? 1 : 0};
  if (k === 'fsm') {
    const c = s.fsm.comb(inp);
    return {
      rows: [
        ['state', `${FSM_NAMES[s.fsm.state]} (${bin(s.fsm.state, 3)})`],
        ['cnt', `${s.fsm.cnt} / ${c.dur}`],
        ['next', `${FSM_NAMES[c.next]}${c.next === s.fsm.state ? ' (chờ)' : ''}`],
      ],
      lines: FSM_LINES,
      cur: s.fsm.state,
    };
  }
  if (k === 'mic') {
    const f = s.mic.fields();
    const ok = s.mic.cond(f.csel, inp);
    return {
      rows: [
        ['uPC', `${s.mic.upc}`],
        ['cnt', `${s.mic.cnt} / ${f.dur}`],
        ['CD', `${['1', 'night', 'sensor|night', 'sensor'][f.csel]} = ${ok ? 1 : 0}`],
        ['uPC kế', `${ok ? f.nt : f.nf}`],
      ],
      lines: MICRO_LINES,
      cur: s.mic.upc,
    };
  }
  if (k === 'vmc') {
    const f = s.vmc.fields();
    return {
      rows: [
        ['uPC', `${s.vmc.upc}`],
        ['uIR', `${bin(f.u >> 8, 2)}_${bin(f.u & 255, 8)}`],
        ['tmr', `${s.vmc.tmr}`],
        ['sensor_s', `${s.vmc.sensor_s}`],
        ['night_s', `${s.vmc.night_s}`],
      ],
      lines: VMICRO_LINES,
      cur: s.vmc.upc,
    };
  }
  const c = s.cpu;
  return {
    rows: [
      ['PC', hex(c.pc, 2)],
      ['IR', `${hex(c.ir, 4)}  ${disasm(c.ir)}`],
      ['R0', hex(c.r[0], 2)],
      ['R1', hex(c.r[1], 2)],
      ['R2', hex(c.r[2], 2)],
      ['R3', hex(c.r[3], 2)],
      ['Z', `${c.z}`],
      ['bước', ['FETCH', 'EXEC', 'HALT'][c.st] ?? '?'],
      ['tick_flag', `${c.tick_flag}`],
      ['overrun', c.overrun ? '1 (mất tick)' : '0'],
    ],
    lines: CPU_LINES,
    cur: s.irAddr,
  };
}

const RANK_OF: Record<string, number> = {NSG: 0, NSY: 1, AR: 2, EWG: 3, EWY: 4, FON: 5, OFF: 5};
const PHASE_RANK: Record<number, number> = Object.fromEntries(
  Object.entries(PHASE).map(([v, name]) => [Number(v), RANK_OF[name as string] ?? 5]),
);

// ============= TRANG (khung theo mẫu Service Health Monitor của Astryx) =============

const SPEEDS = [
  {value: 't1', label: '1×'},
  {value: 't4', label: '4×'},
  {value: 't12', label: '12×'},
  {value: 'c8', label: 'Từng chu kỳ'},
];
const TDIVS = [
  {value: '64', label: 'TDIV 64'},
  {value: '32', label: 'TDIV 32'},
  {value: '30', label: 'TDIV 30 (CPU vừa kịp)'},
  {value: '28', label: 'TDIV 28 (CPU trễ tick)'},
];
const CTRL_OPTIONS = KEYS.map(k => ({value: k, label: TITLES[k]}));

const pageStyle: CSSProperties = {height: '100dvh'};
const railHeader: CSSProperties = {backgroundColor: 'var(--color-background-muted)'};
const railSticky: CSSProperties = {position: 'sticky', insetBlockStart: 0, zIndex: 1, backgroundColor: 'var(--color-background-surface)'};

// Màu theo pha: xanh, vàng, đỏ, nhấp nháy
function phaseColor(l: number): string {
  const p = PHASE[l] ?? 'OFF';
  if (p === 'NSG' || p === 'EWG') return 'var(--color-success)';
  if (p === 'NSY' || p === 'EWY') return 'var(--color-warning)';
  if (p === 'AR') return 'var(--color-error)';
  return 'var(--color-data-categorical-orange)';
}
function phaseDot(l: number): StatusDotVariant {
  const p = PHASE[l] ?? 'OFF';
  if (p === 'NSG' || p === 'EWG') return 'success';
  if (p === 'AR') return 'error';
  return 'warning';
}
const PHASE_LEGEND = [
  {color: 'var(--color-success)', label: 'Xanh (NSG, EWG)'},
  {color: 'var(--color-warning)', label: 'Vàng (NSY, EWY)'},
  {color: 'var(--color-error)', label: 'Đỏ toàn phần (AR)'},
  {color: 'var(--color-data-categorical-orange)', label: 'Đêm (FON, OFF)'},
];
const LINE_COLOR: Record<Key, string> = {
  fsm: 'var(--color-data-categorical-blue)',
  mic: 'var(--color-data-categorical-teal)',
  vmc: 'var(--color-data-categorical-orange)',
  cpu: 'var(--color-data-categorical-purple)',
};

function LegendDot({color, label}: {color: string; label: string}) {
  return (
    <HStack gap={2} vAlign="center">
      <Icon icon={StopIcon} size="xsm" style={{color}} />
      <Text type="supporting" color="secondary">{label}</Text>
    </HStack>
  );
}

const AXIS_TICK = {fontSize: 'var(--font-size-sm)', fill: 'var(--color-text-secondary)'};
const GRID_STROKE = 'var(--color-border)';
const LINE_PROPS = {type: 'linear', strokeLinejoin: 'miter', strokeLinecap: 'butt', dot: false, isAnimationActive: false} as const;

// ---- thẻ số liệu của một bộ điều khiển ----
const SPARK_MARGIN = {top: 4, right: 0, left: 0, bottom: 2};
const LAT_MARGIN = {top: 12, right: 16, left: 0, bottom: 4};
const LAT_CURSOR = {stroke: GRID_STROKE};

function ControllerTile({k, s}: {k: Key; s: Sim}) {
  const l = s[k].lights();
  const same = l === s.fsm.lights();
  const hasMism = k !== 'fsm' && s.mism[k] > 0;
  const isOverrun = k === 'cpu' && s.cpu.overrun === 1;
  const spark = useMemo(() => s.hist[k].map((v, i) => ({i, v: PHASE_RANK[v] ?? 0})), [k, s.ticks]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Card padding={4}>
      <VStack gap={2}>
        <HStack gap={2} vAlign="center" hAlign="between">
          <HStack gap={2} vAlign="center">
            <StatusDot variant={isOverrun ? 'error' : same ? 'success' : 'warning'}
              label={isOverrun ? 'CPU bỏ lỡ tick (overrun)' : same ? 'Cùng đèn với FSM' : 'Chưa đổi theo FSM'}
              tooltip={isOverrun ? 'CPU bỏ lỡ tick (overrun)' : same ? 'Cùng đèn với FSM' : 'Đang trễ so với FSM'}
              isPulsing={isOverrun || !same} />
            <Heading level={3} accessibilityLevel={2}>{TITLES[k]}</Heading>
          </HStack>
          {isOverrun ? (
            <Token size="sm" color="orange" label="overrun" />
          ) : hasMism ? (
            <Token size="sm" color="orange" label={`lệch ${s.mism[k]}`} />
          ) : null}
        </HStack>
        <HStack gap={3} vAlign="center" hAlign="between">
          <HStack gap={2} vAlign="center">
            <Text hasTabularNumbers style={{fontSize: '1.5rem', fontWeight: 600, lineHeight: 1.2}}>{PHASE[l] ?? '?'}</Text>
            <Text type="supporting" color="secondary" hasTabularNumbers>
              {s.lat[k] === null ? '—' : `trễ ${s.lat[k]} ck`}
            </Text>
          </HStack>
          <svg width={118} height={20} viewBox="0 0 118 20" role="img" aria-label={`Đèn Bắc–Nam và Đông–Tây của ${TITLES[k]}`}>
            <Head x={0} y={0} bits={(l >> 3) & 7} isVertical={false} />
            <Head x={62} y={0} bits={l & 7} isVertical={false} />
          </svg>
        </HStack>
        <ResponsiveContainer width="100%" height={40}>
          <LineChart data={spark} margin={SPARK_MARGIN}>
            <YAxis hide domain={[0, 5]} />
            <Line {...LINE_PROPS} type="stepAfter" dataKey="v" stroke={LINE_COLOR[k]} strokeWidth={1.25} />
          </LineChart>
        </ResponsiveContainer>
      </VStack>
    </Card>
  );
}

// ---- dải pha theo tick (giống dải uptime của mẫu) ----
const PhaseStrip = memo(function PhaseStrip({k, hist, ticks}: {k: Key; hist: number[]; ticks: number}) {
  const n = Math.max(1, hist.length);
  return (
    <svg width="100%" height={30} viewBox={`0 0 ${n} 1`} preserveAspectRatio="none" role="img"
      aria-label={`Pha của ${TITLES[k]} ở ${hist.length} tick gần nhất`}>
      {hist.map((v, i) => (
        <rect key={i} x={i + 0.08} y={0} width={0.84} height={1} fill={phaseColor(v)}>
          <title>{`Tick ${ticks - hist.length + i + 1}: ${PHASE[v] ?? '?'}`}</title>
        </rect>
      ))}
    </svg>
  );
}, (a, b) => a.k === b.k && a.ticks === b.ticks);

const LatencyChart = memo(function LatencyChart({rows, rev}: {rows: LatRow[]; rev: number}) {
  const data = useMemo(() => rows.map(r => ({...r})), [rows, rev]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <ResponsiveContainer width="100%" height={240}>
      <LineChart data={data} margin={LAT_MARGIN}>
        <CartesianGrid horizontal vertical={false} stroke={GRID_STROKE} />
        <XAxis dataKey="tick" tick={AXIS_TICK} axisLine={false} tickLine={false} />
        <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={40} />
        <Tooltip
          cursor={LAT_CURSOR}
          labelFormatter={l => `Tick ${l}`}
          formatter={(v, name) => [`${v} chu kỳ`, name]}
        />
        {KEYS.map(k => <Line {...LINE_PROPS} key={k} dataKey={k} name={TITLES[k]} stroke={LINE_COLOR[k]} strokeWidth={1.5} />)}
      </LineChart>
    </ResponsiveContainer>
  );
}, (a, b) => a.rev === b.rev);

function RailSection({icon, iconColor, title, subtitle, badge, hasStickyHeader = false, children}: {
  icon: IconType; iconColor: 'accent' | 'secondary'; title: string; subtitle: string; badge: ReactNode;
  hasStickyHeader?: boolean; children: ReactNode;
}) {
  return (
    <VStack gap={0}>
      <VStack gap={0} style={hasStickyHeader ? railSticky : undefined}>
        <VStack gap={1} padding={4} style={railHeader}>
          <HStack gap={2} vAlign="center">
            <Icon icon={icon} size="sm" color={iconColor} />
            <StackItem size="fill"><Heading level={3}>{title}</Heading></StackItem>
            {badge}
          </HStack>
          <Text type="supporting" color="secondary">{subtitle}</Text>
        </VStack>
        <Divider />
      </VStack>
      {children}
    </VStack>
  );
}

function latTone(n: number): 'green' | 'yellow' | 'orange' {
  return n <= 1 ? 'green' : n <= 6 ? 'yellow' : 'orange';
}

const ChangeFeed = memo(function ChangeFeed({log, ticks, hasStickyHeader = false}: {
  log: Ev[]; ticks: number; evId: number; hasStickyHeader?: boolean;
}) {
  const items = log.slice(0, 24);
  const subtitle = log.length > items.length
    ? `${items.length}/${log.length} lần đổi gần nhất · mới nhất ở trên`
    : `${log.length} lần đổi gần nhất · mới nhất ở trên`;
  return (
    <RailSection icon={BellAlertIcon} iconColor="accent" title="Nhật ký đổi pha"
      subtitle={subtitle}
      badge={<Badge label={`tick ${ticks}`} variant="neutral" />} hasStickyHeader={hasStickyHeader}>
      {items.length === 0 ? (
        <EmptyState title="Chưa đổi pha" description="Bấm Chạy hoặc +1 tick để bắt đầu." isCompact
          icon={<Icon icon={ClockIcon} size="lg" />} />
      ) : (
        <List density="compact" hasDividers>
          {items.map(e => (
            <ListItem key={e.id}
              label={`${TITLES[e.k]}: ${PHASE[e.from] ?? '?'} → ${PHASE[e.to] ?? '?'}`}
              description={`tick ${e.tick} · chu kỳ ${e.cycle}`}
              startContent={<StatusDot variant={phaseDot(e.to)} label={PHASE[e.to] ?? '?'} />}
              endContent={<Token size="sm" color={latTone(e.lat)} label={`+${e.lat} ck`} />} />
          ))}
        </List>
      )}
    </RailSection>
  );
}, (a, b) => a.evId === b.evId && a.ticks === b.ticks && a.hasStickyHeader === b.hasStickyHeader);

function RegisterPanel({k, rows, hasStickyHeader = false}: {k: Key; rows: Array<[string, string]>; hasStickyHeader?: boolean}) {
  return (
    <RailSection icon={CpuChipIcon} iconColor="secondary" title="Thanh ghi" subtitle={`${TITLES[k]} · ${FILES[k].file}`}
      badge={<Badge label={`${rows.length}`} variant="neutral" />} hasStickyHeader={hasStickyHeader}>
      <List density="compact" hasDividers>
        {rows.map(([name, v]) => (
          <ListItem key={name} label={name} endContent={<Code>{v}</Code>} />
        ))}
      </List>
    </RailSection>
  );
}

export default function TrafficDemoPage() {
  const sim = useRef<Sim>(freshSim());
  const [, setFrame] = useState(0);
  const [running, setRunning] = useState(false);
  const [night, setNight] = useState(false);
  const [sensor, setSensor] = useState(false);
  const [speed, setSpeed] = useState('t4');
  const [tdiv, setTdiv] = useState('64');
  const [tab, setTab] = useState<Key>('cpu');
  const live = useRef({night, sensor, speed, tdiv});
  live.current = {night, sensor, speed, tdiv};
  const isNarrow = useMediaQuery('(max-width: 1024px)');

  const redraw = useCallback(() => setFrame(f => f + 1), []);
  const one = useCallback(() => {
    const L = live.current;
    clock(sim.current, +L.tdiv, L.night, L.sensor);
  }, []);
  const reset = useCallback(() => {
    setRunning(false);
    sim.current = freshSim();
    one();
    one();
    redraw();
  }, [one, redraw]);
  const stepTick = useCallback(() => {
    setRunning(false);
    let n = 0;
    do { one(); n++; } while (!sim.current.tick && n < 1000);
    one();
    redraw();
  }, [one, redraw]);
  const stepClock = useCallback(() => {
    setRunning(false);
    one();
    redraw();
  }, [one, redraw]);

  useEffect(() => {
    reset();
    // #demo=N: chạy sẵn N tick khi mở, có xe từ tick 15 đến 45, đêm từ tick 60 đến 70
    const m = window.location.hash.match(/demo=(\d+)/);
    if (m) {
      const L = live.current;
      for (let i = 0; i < +m[1]; i++) {
        const sen = i >= 15 && i < 45, nig = i >= 60 && i < 70;
        let n = 0;
        do { clock(sim.current, +L.tdiv, nig, sen); n++; } while (!sim.current.tick && n < 1000);
        clock(sim.current, +L.tdiv, nig, sen);
      }
      for (let i = 0; i < 12; i++) clock(sim.current, +L.tdiv, false, true);
      setSensor(true);
      if (window.location.hash.includes('run')) setRunning(true);
      redraw();
    }
  }, [reset, redraw]);
  const prevTdiv = useRef(tdiv);
  useEffect(() => {
    if (prevTdiv.current !== tdiv) {
      prevTdiv.current = tdiv;
      reset();
    }
  }, [tdiv, reset]);

  useEffect(() => {
    if (!running) return;
    let raf = 0, last = performance.now(), acc = 0;
    const frame = (t: number) => {
      const L = live.current, td = +L.tdiv;
      const rate = {t1: td, t4: 4 * td, t12: 12 * td, c8: 8}[L.speed] ?? td;
      acc += Math.min(0.25, Math.max(0, (t - last) / 1000)) * rate;
      last = t;
      let n = Math.floor(acc);
      acc -= n;
      if (n > 0) {
        while (n-- > 0) one();
        redraw();
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [running, one, redraw]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (
        e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey ||
        el?.closest('input, textarea, select, button, a, [contenteditable="true"], [role="button"], [role="switch"], [role="radio"], [role="combobox"], [role="listbox"], [role="option"]')
      ) return;
      const k = e.key.toLowerCase();
      if (k === ' ') { e.preventDefault(); setRunning(r => !r); }
      else if (k === 't') stepTick();
      else if (k === 'c') stepClock();
      else if (k === 'r') reset();
      else if (k === 's') setSensor(v => !v);
      else if (k === 'n') setNight(v => !v);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stepTick, stepClock, reset]);

  const s = sim.current;
  const info = inspect(tab, s, night, sensor) as {rows: Array<[string, string]>; lines: string[]; cur: number};

  return (
    <Theme theme={themes[defaultThemeSlug]} mode="light">
      <Layout
        height="fill"
        style={pageStyle}
        header={
          <LayoutHeader padding={6} hasDivider>
            <HStack gap={3} vAlign="center" hAlign="between" wrap="wrap">
              <VStack gap={0} vAlign="center">
                <Heading level={1}>Bộ điều khiển đèn giao thông</Heading>
                <HStack gap={2} vAlign="center">
                  <StatusDot variant={running ? 'success' : 'neutral'} label={running ? 'Đang chạy' : 'Tạm dừng'} isPulsing={running} />
                  <Text type="supporting" color="secondary" hasTabularNumbers>
                    {running ? 'Đang chạy' : 'Tạm dừng'} · tick {s.ticks} · chu kỳ {s.cycle} · Space chạy, T tick, C chu kỳ, R reset
                  </Text>
                </HStack>
              </VStack>
              <HStack gap={2} vAlign="center" wrap="wrap">
                <Button label={running ? 'Tạm dừng' : 'Chạy'} variant="primary" size="lg" width={110}
                  icon={<Icon icon={running ? PauseIcon : PlayIcon} />} onClick={() => setRunning(r => !r)} />
                <Button label="+1 tick" size="lg" onClick={stepTick} />
                <Button label="+1 chu kỳ" size="lg" onClick={stepClock} />
                <IconButton label="Chạy lại từ đầu" tooltip="Chạy lại · R" size="lg" variant="ghost" icon={<Icon icon={ArrowPathIcon} />} onClick={reset} />
                <SegmentedControl label="Tốc độ" value={speed} onChange={setSpeed} size="lg">
                  {SPEEDS.map(o => <SegmentedControlItem key={o.value} label={o.label} value={o.value} />)}
                </SegmentedControl>
                <Selector label="Số chu kỳ giữa hai tick" isLabelHidden size="lg" options={TDIVS} value={tdiv} onChange={v => v && setTdiv(v)} />
              </HStack>
            </HStack>
          </LayoutHeader>
        }
        content={
          <LayoutContent role="main" padding={6}>
            <VStack gap={10}>
              <VStack gap={6}>
                <Grid columns={{minWidth: 190, max: 4, repeat: 'fit'}} gap={3}>
                  {KEYS.map(k => <ControllerTile key={k} k={k} s={s} />)}
                </Grid>

                <Grid columns={{minWidth: 320, max: 2, repeat: 'fit'}} gap={3}>
                  <Card padding={6}>
                    <VStack gap={4}>
                      <HStack gap={3} vAlign="start" hAlign="between" wrap="wrap">
                        <VStack gap={1}>
                          <Heading level={3}>Ngã tư</Heading>
                          <Text type="supporting" color="secondary">Bấm vào làn đường phụ để thêm hoặc bỏ xe chờ</Text>
                        </VStack>
                        <Selector label="Bộ điều khiển" isLabelHidden options={CTRL_OPTIONS} value={tab} onChange={v => v && setTab(v as Key)} width={210} />
                      </HStack>
                      <Crossroad l={s[tab].lights()} night={night} sensor={sensor} onCar={() => setSensor(v => !v)} />
                      <HStack gap={6} vAlign="center" wrap="wrap">
                        <Switch label="Xe chờ ở đường phụ" labelTooltip="Phím S" value={sensor} onChange={setSensor} />
                        <Switch label="Ban đêm" labelTooltip="Phím N" value={night} onChange={setNight} />
                      </HStack>
                    </VStack>
                  </Card>
                  <Card padding={6}>
                    <VStack gap={4}>
                      <VStack gap={1}>
                        <Heading level={3}>{FILES[tab].listing}</Heading>
                        <Text type="supporting" color="secondary">Dòng tô sáng là vi lệnh hoặc lệnh đang chạy · {FILES[tab].file}</Text>
                      </VStack>
                      <Listing lines={info.lines} cur={info.cur} />
                    </VStack>
                  </Card>
                </Grid>
              </VStack>

              <Divider />

              <VStack gap={6}>
                <HStack gap={3} vAlign="center" hAlign="between" wrap="wrap">
                  <VStack>
                    <Heading level={2}>Theo thời gian</Heading>
                    <Text type="supporting" color="secondary">Pha ở {s.hist.fsm.length} tick gần nhất · mỗi ô là một tick</Text>
                  </VStack>
                  <HStack gap={4} vAlign="center" wrap="wrap">
                    {PHASE_LEGEND.map(p => <LegendDot key={p.label} color={p.color} label={p.label} />)}
                  </HStack>
                </HStack>
                <Card padding={6}>
                  <VStack gap={6}>
                    {KEYS.map((k, i) => (
                      <Fragment key={k}>
                        {i > 0 && <Divider />}
                        <VStack gap={2}>
                          <HStack gap={3} vAlign="center" hAlign="between">
                            <HStack gap={2} vAlign="center">
                              <StatusDot variant={phaseDot(s[k].lights())} label={PHASE[s[k].lights()] ?? '?'} />
                              <Heading level={4} accessibilityLevel={3}>{TITLES[k]}</Heading>
                            </HStack>
                            <Text type="supporting" color="secondary" hasTabularNumbers>
                              {k === 'fsm' ? 'mốc chuẩn (FSM)' : s.mism[k] === 0 ? 'khớp FSM ở mọi tick' : `lệch ở ${s.mism[k]} tick`}
                            </Text>
                          </HStack>
                          <PhaseStrip k={k} hist={s.hist[k]} ticks={s.ticks} />
                        </VStack>
                      </Fragment>
                    ))}
                  </VStack>
                </Card>

                <Grid columns={{minWidth: 320, max: 2, repeat: 'fit'}} gap={3}>
                  <Card padding={6}>
                    <VStack gap={4}>
                      <VStack gap={1}>
                        <Heading level={3}>Độ trễ đổi đèn</Heading>
                        <Text type="supporting" color="secondary">Số chu kỳ clock từ tick đến lúc đèn đổi, ở từng lần đổi pha</Text>
                      </VStack>
                      <LatencyChart rows={s.latRows} rev={s.latRev} />
                      <HStack gap={6} vAlign="center" wrap="wrap">
                        {KEYS.map(k => <LegendDot key={k} color={LINE_COLOR[k]} label={TITLES[k]} />)}
                      </HStack>
                    </VStack>
                  </Card>
                  <Card padding={6}>
                    <VStack gap={4}>
                      <VStack gap={1}>
                        <Heading level={3}>Dạng sóng</Heading>
                        <Text type="supporting" color="secondary">200 chu kỳ clock gần nhất, giống GTKWave</Text>
                      </VStack>
                      <Waveform s={s} />
                    </VStack>
                  </Card>
                </Grid>
              </VStack>

              {isNarrow && (
                <VStack gap={4}>
                  <Card padding={0}><ChangeFeed log={s.log} ticks={s.ticks} evId={s.evId} /></Card>
                  <Card padding={0}><RegisterPanel k={tab} rows={info.rows} /></Card>
                </VStack>
              )}
            </VStack>
          </LayoutContent>
        }
        end={
          isNarrow ? undefined : (
            <LayoutPanel width={400} padding={0} hasDivider role="complementary" label="Thanh ghi và nhật ký đổi pha" isScrollable>
              <VStack gap={0}>
                <RegisterPanel k={tab} rows={info.rows} hasStickyHeader />
                <Divider />
                <ChangeFeed log={s.log} ticks={s.ticks} evId={s.evId} hasStickyHeader />
              </VStack>
            </LayoutPanel>
          )
        }
      />
    </Theme>
  );
}
