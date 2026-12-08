/** A changed range: fromA–toA in the first text became fromB–toB. */
export declare class Change {
  readonly fromA: number;
  readonly toA: number;
  readonly fromB: number;
  readonly toB: number;
  constructor(fromA: number, toA: number, fromB: number, toB: number);
}
interface DiffConfig {
  scanLimit?: number;
  timeout?: number;
  override?: (a: string, b: string) => readonly Change[];
}
export declare function diff(
  a: string,
  b: string,
  config?: DiffConfig,
): readonly Change[];
export declare function presentableDiff(
  a: string,
  b: string,
  config?: DiffConfig,
): readonly Change[];
