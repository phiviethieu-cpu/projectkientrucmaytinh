// Chạy lại 4 mô hình TypeScript của trang web theo đầu vào ghi trong sim/tb_tlc.vcd,
// so đèn với 4 DUT Verilog ở mọi cạnh lên clock.
// Chạy từ thư mục gốc dự án, sau scripts/run_sim.sh (cần sim/tb_tlc.vcd):
//   node web/kiem_tra/doi_chieu_vcd.mts .
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const root = process.argv[2];
const core = await import(pathToFileURL(`${root}/web/src/sim/core.ts`).href);
const DATA = JSON.parse(readFileSync(`${root}/web/src/sim/data.json`, 'utf8'));
const {Fsm, Micro, Vmicro, Cpu} = core;

const ID: Record<string, string> = {'*': 'clk', '1': 'rst', '3': 'tick', ',': 'night', '2': 'sensor', '#': 'fsm', '"': 'mic', '!': 'vmc', '$': 'cpu'};
const text = readFileSync(`${root}/sim/tb_tlc.vcd`, 'utf8');
const body = text.slice(text.indexOf('$enddefinitions'));
const cur: Record<string, number> = {};
const snaps: Record<string, number>[] = [];
for (const line of body.split('\n')) {
  const l = line.trim();
  if (!l) continue;
  if (l[0] === '#') { snaps.push({...cur}); continue; }
  let v: number, id: string;
  if (l[0] === 'b') { const [bits, i] = l.slice(1).split(' '); id = i; v = /[xz]/.test(bits) ? NaN : parseInt(bits, 2); }
  else if ('01xz'.includes(l[0])) { id = l.slice(1); v = l[0] === '1' ? 1 : l[0] === '0' ? 0 : NaN; }
  else continue;
  if (ID[id]) cur[ID[id]] = v;
}
snaps.push({...cur});

const m = {fsm: new Fsm(), mic: new Micro(DATA.micro), vmc: new Vmicro(DATA.vmicro), cpu: new Cpu(DATA.imem)};
let edges = 0, compared = 0, mism = 0;
for (let i = 1; i < snaps.length; i++) {
  const prev = snaps[i - 1], now = snaps[i];
  if (!(prev.clk === 0 && now.clk === 1)) continue;
  edges++;
  const inp = {rst: now.rst, tick: prev.tick, night: now.night, sensor: now.sensor}; // rst, night, sensor gán chặn ngay sau cạnh clock; tick gán <=
  for (const k of Object.keys(m) as (keyof typeof m)[]) {
    m[k].step(inp);
    if (Number.isNaN(now[k]) || now[k] === undefined) continue;
    compared++;
    if (m[k].lights() !== now[k]) { if (mism < 10) console.log('lệch', k, 'cạnh', edges, m[k].lights(), now[k]); mism++; }
  }
}
console.log(`cạnh lên clock: ${edges}, số lần so: ${compared}, lệch: ${mism}`);
