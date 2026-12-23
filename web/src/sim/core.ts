// Bốn bộ điều khiển chạy theo từng chu kỳ clock, viết lại theo đúng RTL trong rtl/:
// tlc_fsm.v, tlc_micro.v, tlc_vmicro.v, mini_cpu.v + tlc_cpu.v.
// step() là một cạnh lên clock: mọi giá trị mới tính từ giá trị cũ, như phép gán <= trong Verilog.
// Đã đối chiếu với sim/tb_tlc.vcd của Icarus: trùng ở mọi chu kỳ.

export type Inputs = {rst: number; tick: number; night: number; sensor: number};

export const L = {NSG: 0x0c, NSY: 0x14, AR: 0x24, EWG: 0x21, EWY: 0x22, FON: 0x12, OFF: 0x00};
const T = {NSG: 8, Y: 3, AR: 1, EWG: 5, FL: 1};
export const PHASE: Record<number, string> = {
  0x0c: 'NSG', 0x14: 'NSY', 0x24: 'AR', 0x21: 'EWG', 0x22: 'EWY', 0x12: 'FON', 0x00: 'OFF',
};

// ------------------------------------------------------------ FSM cứng
export const FSM_NAMES = ['NSG', 'NSY', 'AR1', 'EWG', 'EWY', 'AR2', 'FON', 'FOFF'];
const FSM_LIGHTS = [L.NSG, L.NSY, L.AR, L.EWG, L.EWY, L.AR, L.FON, L.OFF];

export class Fsm {
  state = 0;
  cnt = 0;
  comb(inp: {night: number; sensor: number}) {
    const n = inp.night, x = inp.sensor;
    switch (this.state) {
      case 0: return {dur: T.NSG, next: x | n ? 1 : 0};
      case 1: return {dur: T.Y, next: 2};
      case 2: return {dur: T.AR, next: n ? 6 : 3};
      case 3: return {dur: T.EWG, next: 4};
      case 4: return {dur: T.Y, next: 5};
      case 5: return {dur: T.AR, next: n ? 6 : 0};
      case 6: return {dur: T.FL, next: 7};
      default: return {dur: T.FL, next: n ? 6 : 5};
    }
  }
  step(inp: Inputs) {
    if (inp.rst) { this.state = 0; this.cnt = 0; return; }
    if (!inp.tick) return;
    const c = this.comb(inp);
    const expired = this.cnt >= ((c.dur - 1) & 15);
    if (!expired) this.cnt = (this.cnt + 1) & 15;
    else if (c.next !== this.state) { this.state = c.next; this.cnt = 0; }
  }
  lights() { return FSM_LIGHTS[this.state]; }
}

// ------------------------------------------------------------ Vi chương trình ngang
export class Micro {
  upc = 0;
  cnt = 0;
  private ucode: number[];
  constructor(ucode: number[]) {
    this.ucode = ucode;
  }
  fields() {
    const u = this.ucode[this.upc];
    return {u, lights: (u >> 14) & 63, dur: (u >> 10) & 15, csel: (u >> 8) & 3, nt: (u >> 4) & 15, nf: u & 15};
  }
  cond(csel: number, inp: {night: number; sensor: number}) {
    return [1, inp.night, inp.sensor | inp.night, inp.sensor][csel];
  }
  step(inp: Inputs) {
    if (inp.rst) { this.upc = 0; this.cnt = 0; return; }
    if (!inp.tick) return;
    const f = this.fields();
    const target = this.cond(f.csel, inp) ? f.nt : f.nf;
    const expired = this.cnt >= ((f.dur - 1) & 15);
    if (!expired) this.cnt = (this.cnt + 1) & 15;
    else if (target !== this.upc) { this.upc = target; this.cnt = 0; }
  }
  lights() { return this.fields().lights; }
}

// ------------------------------------------------------------ Vi chương trình dọc
export const VCOND = ['ALWAYS', 'TRUN', 'NIGHT', 'NNIGHT', 'SN', 'NSN', 'SENSOR', 'NSENSOR'];
export class Vmicro {
  upc = 0;
  tmr = 0;
  night_s = 0;
  sensor_s = 0;
  lt = L.AR;
  private ucode: number[];
  constructor(ucode: number[]) {
    this.ucode = ucode;
  }
  fields() {
    const u = this.ucode[this.upc];
    return {u, op: (u >> 8) & 3, csel: (u >> 5) & 7, addr: u & 31};
  }
  cond(csel: number) {
    const n = this.night_s, x = this.sensor_s;
    return [1, this.tmr !== 0 ? 1 : 0, n, n ? 0 : 1, x | n, x | n ? 0 : 1, x, x ? 0 : 1][csel];
  }
  step(inp: Inputs) {
    if (inp.rst) { this.upc = 0; this.tmr = 0; this.night_s = 0; this.sensor_s = 0; this.lt = L.AR; return; }
    const f = this.fields();
    const cond = this.cond(f.csel);
    let tmr = this.tmr;
    if (f.op === 1) tmr = f.u & 15;
    else if (inp.tick && this.tmr !== 0) tmr = (this.tmr - 1) & 15;
    const lt = f.op === 0 ? f.u & 63 : this.lt;
    const upc = f.op === 2 && cond ? f.addr : (this.upc + 1) & 31;
    if (inp.tick) { this.night_s = inp.night; this.sensor_s = inp.sensor; }
    this.tmr = tmr; this.lt = lt; this.upc = upc;
  }
  lights() { return this.lt; }
}

// ------------------------------------------------------------ CPU mini + ngoại vi
export const OPS = ['NOP', 'LDI', 'ADD', 'ADDI', 'SUB', 'AND', 'ANDI', 'OR', 'IN', 'OUT', 'JMP', 'JZ', 'JNZ', 'CALL', 'RET', 'HALT'];
export class Cpu {
  pc = 0; ir = 0; r = [0, 0, 0, 0]; z = 0; st = 0;
  tick_flag = 0; overrun = 0; night_s = 0; sensor_s = 0; lt = L.AR;
  private imem: number[];
  constructor(imem: number[]) {
    this.imem = imem;
  }
  dec() {
    const ir = this.ir;
    return {op: (ir >> 12) & 15, rd: (ir >> 10) & 3, rs: (ir >> 8) & 3, imm: ir & 255};
  }
  step(inp: Inputs) {
    if (inp.rst) {
      this.pc = 0; this.ir = 0; this.z = 0; this.st = 0; this.r = [0, 0, 0, 0];
      this.tick_flag = 0; this.overrun = 0; this.night_s = 0; this.sensor_s = 0; this.lt = L.AR;
      return;
    }
    const d = this.dec();
    const a = this.r[d.rd], b = this.r[d.rs];
    const io_rdata = d.imm === 0 ? (this.sensor_s << 2) | (this.night_s << 1) | this.tick_flag : 0;
    const io_we = this.st === 1 && d.op === 9;
    const tack = io_we && d.imm === 1;
    // ngoại vi (tlc_cpu.v)
    let {tick_flag, overrun, night_s, sensor_s, lt} = this;
    if (inp.tick) {
      night_s = inp.night; sensor_s = inp.sensor; tick_flag = 1;
      if (this.tick_flag && !tack) overrun = 1;
    } else if (tack) tick_flag = 0;
    if (io_we && d.imm === 0) lt = b & 63;
    // lõi (mini_cpu.v)
    if (this.st === 0) {
      this.ir = this.imem[this.pc]; this.pc = (this.pc + 1) & 255; this.st = 1;
    } else if (this.st === 1) {
      this.st = 0;
      let alu = 0, wr = 0, zw = 0;
      switch (d.op) {
        case 1: alu = d.imm; wr = 1; break;
        case 2: alu = (a + b) & 255; wr = 1; zw = 1; break;
        case 3: alu = (a + d.imm) & 255; wr = 1; zw = 1; break;
        case 4: alu = (a - b) & 255; wr = 1; zw = 1; break;
        case 5: alu = a & b; wr = 1; zw = 1; break;
        case 6: alu = a & d.imm; wr = 1; zw = 1; break;
        case 7: alu = a | b; wr = 1; zw = 1; break;
        case 8: alu = io_rdata; wr = 1; break;
      }
      const r = this.r.slice();
      if (wr) r[d.rd] = alu;
      const oldz = this.z, oldpc = this.pc;
      if (zw) this.z = alu === 0 ? 1 : 0;
      switch (d.op) {
        case 10: this.pc = d.imm; break;
        case 11: if (oldz) this.pc = d.imm; break;
        case 12: if (!oldz) this.pc = d.imm; break;
        case 13: r[3] = oldpc; this.pc = d.imm; break;
        case 14: this.pc = this.r[3]; break;
        case 15: this.st = 2; break;
      }
      this.r = r;
    }
    Object.assign(this, {tick_flag, overrun, night_s, sensor_s, lt});
  }
  lights() { return this.lt; }
}

export function disasm(w: number) {
  const op = (w >> 12) & 15, rd = (w >> 10) & 3, rs = (w >> 8) & 3, imm = w & 255;
  const h = '0x' + imm.toString(16).toUpperCase().padStart(2, '0');
  if (op === 0 || op === 14 || op === 15) return OPS[op];
  if (op === 1 || op === 3 || op === 6) return `${OPS[op]} R${rd}, ${h}`;
  if (op === 2 || op === 4 || op === 5 || op === 7) return `${OPS[op]} R${rd}, R${rs}`;
  if (op === 8) return `IN R${rd}, ${h}`;
  if (op === 9) return `OUT ${h}, R${rs}`;
  return `${OPS[op]} ${h}`;
}
