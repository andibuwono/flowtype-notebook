/** Host-owned task, stage and clarification state for the staged notebook workflow. */
export type TaskPhase = 'idle' | 'planning' | 'running' | 'waiting' | 'review' | 'applied' | 'failed' | 'cancelled';
export type StageStatus = 'queued' | 'running' | 'needs-answer' | 'ready' | 'applied' | 'skipped' | 'failed';
export type ClarificationAction = 'continue' | 'skip' | 'cancel';

export interface TaskBudget {
  requests: number;
  tools: number;
}

export interface TaskUsage {
  requests: number;
  tools: number;
}

export interface StagePlan {
  id: string;
  title: string;
  outcome: string;
  cells: number[];
  dependencies: string[];
  status: StageStatus;
}

export interface ClarificationOption {
  id: string;
  label: string;
}

export interface ClarificationCheckpoint {
  id: string;
  question: string;
  options: ClarificationOption[];
  allowFreeText: boolean;
  round: number;
  createdAt: number;
  stageIndex?: number;
}

export interface AskTaskState {
  id: string;
  goal: string;
  stages: StagePlan[];
  activeStage: number;
  phase: TaskPhase;
  checkpoint?: ClarificationCheckpoint;
  rounds: number;
  budget: TaskBudget;
  usage: TaskUsage;
  startedAt: number;
  activeSince?: number;
  activeMs: number;
  failure?: string;
}

export interface StagePlanInput {
  title: string;
  outcome: string;
  cells?: readonly number[];
  dependencies?: readonly string[];
}

export interface ClarificationInput {
  question: string;
  options?: readonly { id?: string; label: string }[];
  allowFreeText?: boolean;
  stageIndex?: number;
}

export interface ParsedStagePlan { title: string; outcome: string; cells: number[]; dependencies: string[] }

export const TASK_LIMITS = {
  stages: 8,
  rounds: 2,
  question: 500,
  optionLabel: 80,
  options: 4,
  answer: 2000,
  title: 120,
  outcome: 500,
  dependencies: 16,
  dependency: 120,
  cellsPerStage: 80,
} as const;

export const DEFAULT_TASK_BUDGET: TaskBudget = { requests: 24, tools: 40 };

let taskSequence = 0;

function clean(value: string): string {
  return value.trim();
}

function fail(message: string): never {
  throw new Error(message);
}

/** Create a host-owned task shell. The goal is local state, never sent as an instruction on its own. */
export function createAskTask(goal: string, now = Date.now(), id?: string, budget: TaskBudget = DEFAULT_TASK_BUDGET): AskTaskState {
  const text = clean(goal);
  if (!text) fail('A staged task needs a goal.');
  if (text.length > 2000) fail('The task goal is too long.');
  return {
    id: id ?? `task-${now.toString(36)}-${++taskSequence}`,
    goal: text,
    stages: [],
    activeStage: -1,
    phase: 'planning',
    rounds: 0,
    budget: { ...budget },
    usage: { requests: 0, tools: 0 },
    startedAt: now,
    activeMs: 0,
  };
}

/** Normalize a plan before any host state is mutated. Model-provided IDs/statuses are ignored. */
export function parseStagePlan(input: readonly StagePlanInput[]): ParsedStagePlan[] {
  if (!Array.isArray(input) || input.length < 1 || input.length > TASK_LIMITS.stages) fail('A plan needs 1–8 stages.');
  const seenTitles = new Set<string>();
  return input.map(raw => {
    const title = clean(String(raw?.title ?? ''));
    const outcome = clean(String(raw?.outcome ?? ''));
    if (!title || title.length > TASK_LIMITS.title) fail('Every stage needs a short title.');
    if (!outcome || outcome.length > TASK_LIMITS.outcome) fail('Every stage needs a bounded outcome.');
    if (seenTitles.has(title.toLowerCase())) fail('Stage titles must be unique.');
    seenTitles.add(title.toLowerCase());
    const cells:number[] = Array.isArray(raw?.cells) ? (raw.cells as readonly number[]).map(Number) : [];
    if (cells.length > TASK_LIMITS.cellsPerStage || cells.some(value => !Number.isInteger(value) || value < 1)) fail('Stage cells must be positive notebook cell numbers.');
    if (new Set(cells).size !== cells.length) fail('A stage cannot list the same cell twice.');
    const dependencies:string[] = Array.isArray(raw?.dependencies) ? (raw.dependencies as readonly string[]).map(value => clean(String(value))) : [];
    if (dependencies.length > TASK_LIMITS.dependencies || dependencies.some(value => value.length > TASK_LIMITS.dependency)) fail('Stage dependencies are too long.');
    return { title, outcome, cells, dependencies };
  });
}

/** Validate the host-visible plan. IDs and statuses are always assigned here, never by the model. */
export function planTask(state: AskTaskState, input: readonly StagePlanInput[]): AskTaskState {
  assertOpen(state);
  if (state.checkpoint) fail('Answer or cancel the pending question first.');
  const stages = parseStagePlan(input).map((stage, index): StagePlan => ({ ...stage, id: `stage-${index + 1}`, status: 'queued' }));
  return { ...state, stages, activeStage: -1, phase: 'review', checkpoint: undefined };
}

export function startStage(state: AskTaskState, index: number, now = Date.now()): AskTaskState {
  assertOpen(state);
  if (!state.stages.length) fail('Plan the task before starting a stage.');
  if (!Number.isInteger(index) || index < 0 || index >= state.stages.length) fail('Unknown stage.');
  if (state.stages[index].status === 'applied' || state.stages[index].status === 'skipped') fail('That stage is already complete.');
  if (state.phase === 'waiting' && state.checkpoint) fail('Answer or cancel the pending question first.');
  const stages = state.stages.map((stage, offset) => offset === index ? { ...stage, status: 'running' as const } : stage.status === 'running' ? { ...stage, status: 'queued' as const } : stage);
  return { ...state, stages, activeStage: index, phase: 'running', checkpoint: undefined, activeSince: state.activeSince ?? now };
}

/** A checkpoint ends the active request. The UI must not keep a network/tool loop running while this is set. */
/** Normalize a clarification before creating a host checkpoint. */
export function parseClarification(input: ClarificationInput): ClarificationInput {
  const question = clean(String(input?.question ?? ''));
  if (!question || question.length > TASK_LIMITS.question) fail('A clarification needs a bounded question.');
  const rawOptions = Array.isArray(input?.options) ? input.options : [];
  if (rawOptions.length > TASK_LIMITS.options) fail('Too many clarification options.');
  const options = rawOptions.map((raw, index) => {
    const label = clean(String(raw?.label ?? ''));
    if (!label || label.length > TASK_LIMITS.optionLabel) fail('Every clarification option needs a short label.');
    const id = clean(String(raw?.id ?? '')) || `option-${index + 1}`;
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) fail('Clarification option ids must be host-safe.');
    return { id, label };
  });
  if (new Set(options.map(option => option.id)).size !== options.length) fail('Clarification option ids must be unique.');
  const allowFreeText = input?.allowFreeText !== false;
  if (!options.length && !allowFreeText) fail('A clarification needs an option or free text.');
  return { question, options, allowFreeText };
}

export function waitForClarification(state: AskTaskState, input: ClarificationInput, now = Date.now()): AskTaskState {
  assertOpen(state);
  if (state.checkpoint || state.rounds >= TASK_LIMITS.rounds) fail('No more clarification questions are available.');
  const parsed = parseClarification(input);
  const stageIndex = state.activeStage >= 0 ? state.activeStage : undefined;
  const checkpoint: ClarificationCheckpoint = {
    id: `ask-${state.id}-${state.rounds + 1}`,
    question: parsed.question,
    options: parsed.options?.map(option => ({ id: option.id!, label: option.label })) ?? [],
    allowFreeText: parsed.allowFreeText !== false,
    round: state.rounds + 1,
    createdAt: now,
    stageIndex,
  };
  const stages = stationStatus(state.stages, stageIndex, 'needs-answer');
  return { ...state, stages, phase: 'waiting', checkpoint, rounds: state.rounds + 1, activeSince: undefined };
}

/** Apply a user's explicit answer/skip/cancel. The host builds the resume instruction; this only owns state. */
export function resolveClarification(state: AskTaskState, action: ClarificationAction, answer = '', now = Date.now()): AskTaskState {
  const checkpoint = state.checkpoint;
  if (!checkpoint) fail('There is no pending clarification.');
  if (action === 'cancel') {
    return { ...state, stages: stationStatus(state.stages, checkpoint.stageIndex, 'queued'), checkpoint: undefined, phase: 'cancelled', activeSince: undefined };
  }
  const text = clean(answer);
  if (action === 'continue') {
    if (!text && !checkpoint.options.length) fail('Answer the pending question first.');
    if (text.length > TASK_LIMITS.answer) fail('The clarification answer is too long.');
  }
  const stages = stationStatus(state.stages, checkpoint.stageIndex, state.activeStage >= 0 ? 'running' : 'queued');
  return { ...state, stages, checkpoint: undefined, phase: state.activeStage >= 0 ? 'running' : 'review', activeSince: now };
}

export function canAskClarification(state: AskTaskState): boolean {
  return !state.checkpoint && state.rounds < TASK_LIMITS.rounds && !['applied', 'cancelled', 'failed'].includes(state.phase);
}

/** The active stage has a validated proposal ready for review. */
export function stageReady(state: AskTaskState): AskTaskState {
  assertOpen(state);
  if (state.checkpoint) fail('Answer or cancel the pending question first.');
  if (state.activeStage < 0) fail('No stage is running.');
  const stages = stationStatus(state.stages, state.activeStage, 'ready');
  return { ...state, stages, phase: 'review', activeSince: undefined };
}

export function applyStage(state: AskTaskState, now = Date.now()): AskTaskState {
  if (!state.stages.length || state.activeStage < 0) fail('No stage is ready to apply.');
  if (state.stages[state.activeStage].status !== 'ready') fail('Only a validated stage can be applied.');
  const stages = stationStatus(state.stages, state.activeStage, 'applied');
  const next = stages.findIndex((stage, index) => index > state.activeStage && stage.status === 'queued');
  return { ...state, stages, phase: 'applied', activeStage: next, activeSince: next >= 0 ? now : undefined, activeMs: state.activeMs + (state.activeSince ? now - state.activeSince : 0) };
}

export function nextStage(state: AskTaskState, now = Date.now()): AskTaskState {
  if (state.checkpoint) fail('Answer or cancel the pending question first.');
  const index = state.activeStage >= 0 && state.stages[state.activeStage]?.status === 'queued'
    ? state.activeStage
    : state.stages.findIndex((stage, offset) => offset > state.activeStage && stage.status === 'queued');
  if (index < 0) return { ...state, phase: 'applied', activeStage: -1, activeSince: undefined };
  const stages = state.stages.map((stage, offset) => offset === index ? { ...stage, status: 'running' as const } : stage);
  return { ...state, stages, activeStage: index, phase: 'running', activeSince: state.activeSince ?? now };
}

export function skipStage(state: AskTaskState, now = Date.now()): AskTaskState {
  assertOpen(state);
  if (state.activeStage < 0) fail('No stage is active.');
  const skipped = stationStatus(state.stages, state.activeStage, 'skipped');
  const next = skipped.findIndex((stage, index) => index > state.activeStage && stage.status === 'queued');
  const stages = next >= 0 ? skipped.map((stage, index) => index === next ? { ...stage, status: 'running' as const } : stage) : skipped;
  return { ...state, stages, phase: next >= 0 ? 'running' : 'applied', activeStage: next, activeSince: next >= 0 ? now : undefined };
}

export function discardStage(state: AskTaskState): AskTaskState {
  if (state.activeStage < 0) fail('No stage is active.');
  const stages = stationStatus(state.stages, state.activeStage, 'queued');
  return { ...state, stages, phase: 'review', activeSince: undefined };
}

export function failStage(state: AskTaskState, message = 'The stage failed.'): AskTaskState {
  const stages = state.activeStage >= 0 ? stationStatus(state.stages, state.activeStage, 'failed') : state.stages;
  return { ...state, stages, phase: 'failed', failure: clean(message).slice(0, 500), activeSince: undefined };
}

export function cancelTask(state: AskTaskState): AskTaskState {
  return { ...state, phase: 'cancelled', checkpoint: undefined, activeSince: undefined, stages: state.stages.map(stage => stage.status === 'running' || stage.status === 'needs-answer' ? { ...stage, status: 'queued' as const } : stage) };
}

/** Cumulative task budget. Exceeding a limit fails the task instead of silently resetting it at a checkpoint. */
export function recordUsage(state: AskTaskState, delta: Partial<TaskUsage>): AskTaskState {
  const requests = Math.max(0, Math.trunc(delta.requests ?? 0));
  const tools = Math.max(0, Math.trunc(delta.tools ?? 0));
  const usage = { requests: state.usage.requests + requests, tools: state.usage.tools + tools };
  if (usage.requests > state.budget.requests) return failStage({ ...state, usage }, 'The task request budget is exhausted.');
  if (usage.tools > state.budget.tools) return failStage({ ...state, usage }, 'The task tool budget is exhausted.');
  return { ...state, usage };
}

export function remainingBudget(state: AskTaskState): TaskBudget {
  return {
    requests: Math.max(0, state.budget.requests - state.usage.requests),
    tools: Math.max(0, state.budget.tools - state.usage.tools),
  };
}

export function stageLabel(state: AskTaskState): string {
  if (!state.stages.length) return 'Plan';
  if (state.activeStage < 0) return `Plan · ${state.stages.length} stage${state.stages.length === 1 ? '' : 's'}`;
  return `Stage ${state.activeStage + 1}/${state.stages.length} · ${state.stages[state.activeStage].title}`;
}

function assertOpen(state: AskTaskState): void {
  if (state.phase === 'cancelled') fail('The task was cancelled.');
}

function stationStatus(stages: readonly StagePlan[], index: number | undefined, status: StageStatus): StagePlan[] {
  if (index === undefined || index < 0 || index >= stages.length) return [...stages];
  return stages.map((stage, offset) => offset === index ? { ...stage, status } : stage);
}
