/** Engine constants. TR units: 1024 = one 2 m block, 256 = one click = 0.5 m, 30 ticks per second. */
export const TICK = 1 / 30;
export const S = 1 / 512;      // metres per TR unit
export const U = 512;          // TR units per metre
export const WALL = -32512;    // probe value: solid column
export const DEEP = 30000;     // probe value: bottomless hole
export const D2R = Math.PI / 180;

export const wrapPi = (a: number): number => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};
