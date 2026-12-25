export interface Peer { id: string; state: string; queued: number; needsReview: number; doing: string }
export interface Project {
  key: string; tool: string; node: string; id: string; instanceId: string; name: string; state: string;
  peers: Peer[]; tasks: Record<string, number>; reasons: string[]; stale: boolean; actions: Verb[];
}
export type Verb = "send" | "pause" | "resume" | "propose";
export interface Inventory {
  rows: Project[]; errors: string[]; updatedAt: number;
  totals: { projects: number; running: number; peers: number; busy: number; attention: number; queued: number };
}
export interface Source { tool: string; node?: string; rawTool?: string; readOnly?: boolean; status: string; reason?: string; ref?: string; capabilities?: { actions?: string[] } }
export type Post = (path: string, input: Record<string, unknown>, headers?: Record<string, string>) => Promise<{status: number; data: any}>;
export interface Preview { title: string; target: string; text: string; confirmText?: string }
export interface Fleet {
  current: Inventory;
  refresh(): Promise<Inventory>;
  execute(row: Project, verb: Verb, peer: string, text: string, confirm: (preview: Preview) => Promise<boolean>, active?: () => boolean): Promise<{ok: boolean; message: string}>;
}
export function textLimit(verb: string): number;
export function createFleet(tools: () => Source[], post: Post, scanError?: string): Fleet;
export const filters: readonly string[];
export function filterRows(rows: Project[], query: string, filter: string): Project[];
export function actionsFor(row: Project, peer: string): Verb[];
export function stateLabel(state: string): string;
