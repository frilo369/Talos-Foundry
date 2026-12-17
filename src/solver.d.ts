declare module 'javascript-lp-solver' {
  export type Model = {
    optimize: string;
    opType: 'min' | 'max';
    constraints: Record<string, { min?: number; max?: number; equal?: number }>;
    variables: Record<string, Record<string, number>>;
    ints?: Record<string, 1>;
    timeout?: number;
  };
  type Result = { feasible: boolean; bounded: boolean; isIntegral?: boolean } & Record<string, number>;
  const solver: { Solve(model: Model): Result };
  export default solver;
}
