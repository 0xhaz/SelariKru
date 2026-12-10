// The live layer of the kedai studio (H7), redrawn every frame. SelariKru's own drawing: desk screens and lanterns, the paved delivery lane with its
// tiffin carriers, the verifier's gate, the pull request tins, the sky between the louvres and the wall clock, the desk AI plates, the desk monitors'
// sandbox tags and dimmed desks (H9), the rooftop CLOUD sign and dish, and the fallback route up the stair. What each part shows is read from the office
// world (model.ts).

import { stateStyle, type RobotState } from '../../theme/tokens.ts';
import type { OfficeAgent, OfficePr } from '../model.ts';
import { fit, tag, text, textW } from '../engine/font.ts';
import { C } from '../engine/palette.ts';
import { disc, drawRows, line, type Pen } from '../engine/pen.ts';
import { NOOK_X0, STAIR_X, type DeskSpot, type OfficeLayout, type PxRect } from '../layout/layout.ts';
export { deskDim, sandboxTag } from './kopitiam.ts';
import { framed, uplinkDish } from './furniture.ts';
import { VERIFIER, VERIFIER_BLINK, VERIFIER_PAL } from './robots.ts';
import { dishSpot } from './static.ts';

/** True on the second half of each period of `rate` per second. */
const pulseOn = (time: number, rate: number): boolean => ((time * rate) | 0) % 2 === 1;

/** What a desk's screen shows: lines of code while working, otherwise a small picture of the state. */
export function screenFace(p: Pen, sx: number, sy: number, state: RobotState, accent: string, time: number, seed: number) {
  const look = stateStyle[state];
  p.rect(sx, sy, 18, 11, state === 'offline' ? C.deep2 : C.screen);
  switch (state) {
    case 'needs_input': {
      const flash = pulseOn(time, 4);
      if (flash) p.rect(sx, sy, 18, 11, look.dim);
      p.rect(sx + 8, sy + 2, 2, 5, flash ? C.white : look.color);
      p.rect(sx + 8, sy + 8, 2, 1, flash ? C.white : look.color);
      return;
    }
    case 'in_review':
      for (const [dx, dy, w] of [[6, 2, 6], [7, 3, 4], [8, 4, 2], [8, 5, 2], [7, 6, 4], [6, 7, 6]] as const) p.rect(sx + dx, sy + dy, w, 1, look.color);
      return;
    case 'verified':
      for (const [dx, dy] of [[5, 5], [6, 6], [7, 7], [8, 6], [9, 5], [10, 4], [11, 3], [12, 2]] as const) p.rect(sx + dx, sy + dy, 1, 1, look.color);
      return;
    case 'unknown':
      text(p, '?', sx + 8, sy + 3, C.lav);
      return;
    case 'blocked':
      for (const bar of [6, 10]) p.rect(sx + bar, sy + 2, 2, 7, look.color);
      return;
    case 'idle': {
      // A kopi glass with rising steam, in the worker's colour.
      p.rect(sx + 7, sy + 4, 4, 5, accent);
      p.rect(sx + 11, sy + 5, 1, 2, accent);
      const wisp = ((time * 2 + seed) | 0) % 3;
      p.rect(sx + 8 + (wisp & 1), sy + 1 + (wisp >> 1), 1, 2, C.lav);
      return;
    }
    case 'offline':
      return;
    default: {
      const rows = (time * 3) | 0;
      const inks = [C.teal, C.gold, C.cream, C.leafL, C.peach];
      for (let r = 0; r < 5; r++) {
        const code = (rows + r) * 11 + seed * 7;
        p.rect(sx + 1 + (code % 4), sy + 1 + r * 2, 4 + ((code * 3) % 8), 1, inks[code % inks.length]!);
      }
      if (pulseOn(time, 3)) p.rect(sx + 1, sy + 10, 2, 1, C.white);
    }
  }
}

/** Small lanterns along a cubicle's top rail, in the state's colour. Needs input flashes; a working desk has one lantern brighter, moving along. */
export function deskLanterns(p: Pen, d: DeskSpot, ox: number, oy: number, state: RobotState, time: number) {
  const look = stateStyle[state];
  const quiet = state === 'idle' || state === 'offline' || state === 'unknown';
  const glow = state === 'needs_input' && pulseOn(time, 6) ? C.white : quiet ? look.dim : look.color;
  const lead = ((time * 5) | 0) % 12;
  let n = 0;
  for (const seg of [0, 2, 3, 4, 5, 6]) {
    for (const off of [3, 10]) {
      const lx = ox + (d.x0 + seg) * 16 + off;
      const ly = oy + d.y0 * 16;
      p.rect(lx, ly, 3, 4, C.ink);
      p.rect(lx + 1, ly + 1, 1, 2, state === 'working' && n === lead ? C.white : glow);
      n += 1;
    }
  }
}

/** The plan table's pendant lamp, in the colour of what the plan board shows. */
export function planLamp(p: Pen, ox: number, oy: number, state: RobotState, time: number) {
  const look = stateStyle[state];
  line(p, ox + 280, oy + 64, ox + 280, oy + 75, C.ink);
  framed(p, ox + 276, oy + 75, 9, 5, C.ink, state === 'needs_input' && pulseOn(time, 6) ? look.dim : look.color, 1);
}

/**
 * The delivery lane: terracotta pavers between gold kerbs, with a running line of chevrons showing which way the tiffins go, up the chute into the
 * post box at the far end.
 */
export function deliveryLane(p: Pen, l: OfficeLayout, time: number) {
  const lane = l.belt;
  const shift = ((time * 24) | 0) % 8;
  const far = lane.topY !== null ? lane.x1 + 9 : lane.x1;
  const top = lane.y - 9;
  framed(p, lane.x0 - 6, top, far - lane.x0 + 6, 18, C.goldDark, C.tileTD, 2);
  for (let px = lane.x0 - 4; px < far - 2; px += 8) p.rect(px, top + 2, 1, 14, C.grout);
  for (let cx = lane.x0 + shift; cx < far - 6; cx += 8) { p.rect(cx, top + 7, 2, 1, C.tileTL); p.rect(cx + 1, top + 8, 2, 2, C.tileTL); p.rect(cx, top + 10, 2, 1, C.tileTL); }
  if (lane.topY !== null) {
    const cx = lane.x1 - 9;
    framed(p, cx, lane.topY, 18, lane.y - lane.topY + 9, C.goldDark, C.tileTD, 2);
    for (let cy = lane.y - shift; cy > lane.topY + 4; cy -= 8) { p.rect(cx + 7, cy, 1, 2, C.tileTL); p.rect(cx + 8, cy - 1, 2, 2, C.tileTL); p.rect(cx + 10, cy, 1, 2, C.tileTL); }
    p.rect(cx + 1, lane.topY - 6, 16, 6, C.deskDD);
  }
}

/** How the gate looks: resting, scanning a candidate while a task verifies, a pass, or changes requested. */
export type GateLook = 'idle' | 'reviewing' | 'passed' | 'changes';

/** The verifier's gate: a timber gateway under a clay roof, its scanning window, its signboard, and the inspector standing on top. */
export function verifierGate(p: Pen, g: PxRect, look: GateLook, since: number, time: number, label: string) {
  const mid = Math.round(g.x + g.w / 2);
  framed(p, g.x, g.y, g.w, 46, C.wood, C.wood, 1);
  p.rect(g.x + 1, g.y + 1, g.w - 2, 11, C.roof);
  for (let tile = g.x + 3; tile < g.x + g.w - 3; tile += 5) p.rect(tile, g.y + 2, 3, 9, C.roofD);
  for (const post of [g.x + 1, g.x + g.w - 8]) p.rect(post, g.y + 12, 7, 33, C.deskD);
  framed(p, g.x + 12, g.y + 15, 44, 22, C.ink, C.screen, 1);
  for (let scan = g.y + 18; scan < g.y + 35; scan += 4) p.rect(g.x + 14, scan, 40, 1, C.deep);
  if (look === 'reviewing') {
    framed(p, mid - 5, g.y + 21, 10, 9, C.gold, C.screen, 1);
    p.rect(mid - 1, g.y + 22, 2, 7, C.gold);
    p.rect(g.x + 13 + ((time * 30) % 42 | 0), g.y + 16, 1, 20, C.teal);
  } else if (look === 'passed') text(p, 'OK', mid - 3, g.y + 23, C.leafL);
  else if (look === 'changes') text(p, 'FIX', mid - 5, g.y + 23, C.red);
  const word = fit(label.toUpperCase(), g.w - 6);
  framed(p, mid - textW(word) / 2 - 3, g.y + 37, textW(word) + 6, 8, C.deep, C.deep, 1);
  text(p, word, mid - textW(word) / 2, g.y + 38, C.gold);
  const lamps = [6, 16, g.w - 22, g.w - 12];
  lamps.forEach((lx, k) => {
    const lit = look === 'reviewing' ? (k === ((time * 8) | 0) % 4 ? C.gold : C.goldDark)
      : look === 'passed' ? (pulseOn(time, 8) ? C.leafL : C.leafD)
        : look === 'changes' ? (pulseOn(time, 8) ? C.red : C.roofD) : C.deskDD;
    framed(p, g.x + lx, g.y + 3, 6, 5, C.ink, lit, 1);
  });
  const hop = look === 'reviewing' ? Math.round(Math.abs(Math.sin(time * 8)) * 2) : look === 'passed' ? Math.round(Math.sin(Math.min(1, since / 0.6) * Math.PI) * 6) : 0;
  disc(p, mid, g.y + 1, 4, C.ink, 0.25);
  drawRows(p, ((time * 10) | 0) % 31 === 0 ? VERIFIER_BLINK : VERIFIER, VERIFIER_PAL, mid - 5, g.y - 10 - hop);
}

/**
 * Pull requests as round biscuit tins on the shelves, newest last, three to a shelf. Colour only from the run's verification record: green verified,
 * grey not verified, amber out of date (with OLD above it).
 */
export function prTins(p: Pen, b: PxRect, prs: readonly OfficePr[]) {
  const shown = prs.slice(Math.max(0, prs.length - 6));
  for (let k = 0; k < shown.length; k++) {
    const pr = shown[k]!;
    const left = b.x + 4 + (k % 3) * 20;
    const top = b.y + 10 + ((k / 3) | 0) * 14;
    const band = pr.merged ? C.leafD : pr.verification === 'verified' ? C.green : pr.verification === 'out_of_date' ? C.orange : C.metalD;
    framed(p, left, top, 17, 13, pr.merged ? C.tileD : C.cream, pr.merged ? C.tileD : C.cream, 1);
    p.rect(left + 1, top + 1, 15, 2, C.metalL);
    text(p, `#${pr.num % 1000}`, left + 2, top + 3, C.ink);
    p.rect(left + 2, top + 9, 13, 2, band);
    if (pr.verification === 'out_of_date' && !pr.merged) text(p, 'OLD', left + 3, top - 6, C.goldDark);
  }
}

/** The hour hand's tip for each hour on the 7 px clock face, and the minute hand's for each five minutes. */
const HOUR_TIP: readonly (readonly [number, number])[] = [[0, -3], [1, -3], [2, -2], [3, 0], [2, 2], [1, 3], [0, 3], [-1, 3], [-2, 2], [-3, 0], [-2, -2], [-1, -3]];
const MINUTE_TIP: readonly (readonly [number, number])[] = [[0, -5], [2, -4], [4, -3], [5, 0], [4, 3], [2, 4], [0, 5], [-2, 4], [-4, 3], [-5, 0], [-4, -3], [-2, -4]];

/** The sky between the louvres, by the local hour (day, dusk or night), and the wall clock's hands. */
export function skyAndClock(p: Pen, l: OfficeLayout, time: number) {
  // H9: the louvre window and the clock are in the reading nook, right of the plan desk group.
  const pane = { x: l.ox + NOOK_X0 * 16 + 55, y: l.oy + 22, w: 30, h: 28 };
  const now = new Date();
  const hour = now.getHours();
  const night = hour >= 20 || hour < 6;
  const dusk = hour === 18 || hour === 19 || hour === 6;
  const skyTop = night ? C.skyN : dusk ? C.terracotta : C.sky;
  const skyLow = night ? C.deep2 : dusk ? C.gold : C.skyL;
  for (let row = 0; row < pane.h; row += 2) p.rect(pane.x, pane.y + row, pane.w, 2, row < pane.h / 2 ? skyTop : skyLow);
  if (night) for (const [sx, sy] of [[4, 4], [12, 9], [20, 3], [26, 11]] as const) p.rect(pane.x + sx, pane.y + sy, 1, 1, Math.sin(time * 2 + sx) > -0.3 ? C.cream : C.lav);
  else {
    const drift = (time * 3) % (pane.w + 14);
    p.rect(pane.x + drift - 14, pane.y + 7, 12, 3, C.cloud);
    p.rect(pane.x + drift - 11, pane.y + 5, 6, 2, C.cloud);
  }
  // A row of shophouse roofs across the street, under the sky.
  for (let rx = 0; rx < pane.w; rx += 10) { p.rect(pane.x + rx, pane.y + pane.h - 7, 9, 7, C.wallD); p.rect(pane.x + rx, pane.y + pane.h - 9, 9, 2, C.roof); }
  const cx = l.ox + NOOK_X0 * 16 - 8;
  const cy = l.oy + 36;
  const [hx, hy] = HOUR_TIP[hour % 12]!;
  const [mx, my] = MINUTE_TIP[Math.floor(now.getMinutes() / 5) % 12]!;
  line(p, cx, cy, cx + mx, cy + my, C.ink);
  line(p, cx, cy, cx + hx, cy + hy, C.terracotta);
}

/** A candidate on the lane: a three-tier tiffin carrier with its handle, tagged with the start of its commit. */
export function tiffin(p: Pen, cx: number, cy: number, label: string) {
  const x = Math.round(cx) - 4;
  const y = Math.round(cy) - 8;
  p.rect(x + 2, y - 2, 5, 1, C.ink);
  for (const side of [x + 2, x + 6]) p.rect(side, y - 1, 1, 2, C.ink);
  const tiers = [C.teal, C.terracotta, C.gold];
  p.rect(x, y + 1, 9, 9, C.ink);
  tiers.forEach((tier, k) => { p.rect(x + 1, y + 2 + k * 3, 7, 2, tier); p.rect(x + 1, y + 2 + k * 3, 2, 1, C.white); });
  tag(p, label, cx, y - 9, C.ink, C.gold);
}

/** The run's name on a gold-lettered strip over the plan board. */
export function planBanner(p: Pen, l: OfficeLayout, title: string) {
  const board = l.plan.board;
  // Kept clear of the stair (round 2): the title uses the wall from the left beam to just before the stair, so the plan revision still shows.
  const left = l.ox + 18;
  const room = l.ox + STAIR_X * 16 - 4 - left;
  tag(p, fit(title.toUpperCase(), room), left + room / 2, board.y - 11, C.deep, C.gold);
}

/**
 * The desk's AI plate (H4, enlarged for video in H7): a chip for this device or a cloud for Gemini in the cloud, with its word (DEVICE or CLOUD), filled: where the
 * task's last recorded call ran. The office summary and the team cards say the same in words.
 */
export function aiPlate(p: Pen, d: DeskSpot, ox: number, oy: number, ai: NonNullable<OfficeAgent['ai']>) {
  const device = ai.place === 'device';
  const word = device ? 'DEVICE' : 'CLOUD';
  const ink = device ? C.device : C.cloudMark;
  const paleInk = device ? C.deviceL : C.cloudMarkL;
  const x = ox + d.x0 * 16 + 52;
  const y = oy + d.y0 * 16 - 15;
  const w = 22 + textW(word);
  framed(p, x - 1, y - 1, w + 2, 14, C.ink, ink, 1);
  const icon = { x: x + 2, y: y + 2 };
  p.rect(icon.x, icon.y, 14, 8, paleInk);
  if (device) {
    framed(p, icon.x + 4, icon.y + 1, 6, 6, ink, paleInk, 1);
    for (const pin of [2, 4]) { p.rect(icon.x + 2, icon.y + pin, 2, 1, ink); p.rect(icon.x + 10, icon.y + pin, 2, 1, ink); }
  } else {
    p.rect(icon.x + 2, icon.y + 4, 10, 3, ink);
    p.rect(icon.x + 3, icon.y + 2, 4, 2, ink);
    p.rect(icon.x + 6, icon.y + 1, 4, 3, ink);
  }
  text(p, word, x + 18, y + 4, C.white);
}

/** The uplink dish on the roof, unlit: scenery. V1: no AI call runs in the browser, so nothing lights it. */
export function uplink(p: Pen, l: OfficeLayout) {
  const d = dishSpot(l);
  uplinkDish(p, l.ox + d.x, l.oy + d.y);
  framed(p, l.ox + d.x + 16, l.oy + d.y, 3, 3, C.ink, C.metalDD, 1);
}

/** The small tiffin a robot carries over its head on the way to the lane (H7 fix: only after its attempt really published a change). */
export function carriedTiffin(p: Pen, cx: number, top: number) {
  const x = Math.round(cx) - 3;
  const y = Math.round(top) - 6;
  p.rect(x + 2, y - 1, 3, 1, C.ink);
  p.rect(x, y, 7, 7, C.ink);
  [C.teal, C.terracotta, C.gold].forEach((tier, k) => p.rect(x + 1, y + 1 + k * 2, 5, 1, tier));
}

/** The Project Manager's name tag, gold on deep green. */
export function pmTag(p: Pen, name: string, cx: number, top: number) {
  tag(p, fit(name.toUpperCase(), 80), cx, top, C.deep, C.gold);
}
