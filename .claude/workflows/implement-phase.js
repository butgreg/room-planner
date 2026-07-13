export const meta = {
  name: 'implement-phase',
  description:
    'Fan out independent subsystem tasks to Shelves dev-team specialists in parallel, code-review each, then run a QA pass and an optional UX pass.',
  whenToUse:
    'Use when a build-order phase decomposes into genuinely independent subsystem tasks (e.g. several unrelated parametric furniture defs, or several unrelated UI components). Do NOT use when tasks have real sequencing dependencies (task B needs task A\'s code to exist) - write a bespoke script for those instead, since pipeline() models independent items, not a dependency graph.',
  phases: [
    { title: 'Implement', detail: 'one specialist per subsystem task' },
    { title: 'Review', detail: 'code-reviewer checks each task against project invariants' },
    { title: 'QA', detail: 'qa-engineer covers the phase with tests' },
    { title: 'UX', detail: 'ux-reviewer does a pixel-perfection pass (optional)' },
  ],
};

// args shape:
// {
//   tasks: [{ key: string, agentType: string, prompt: string }],
//   qaPrompt?: string,
//   uxPrompt?: string,
// }

if (!args || !Array.isArray(args.tasks) || args.tasks.length === 0) {
  throw new Error(
    'implement-phase requires args.tasks: [{ key, agentType, prompt }, ...] - see meta.whenToUse',
  );
}

phase('Implement');

const reviewed = await pipeline(
  args.tasks,
  (task) =>
    agent(task.prompt, {
      agentType: task.agentType,
      phase: 'Implement',
      label: `impl:${task.key}`,
    }),
  (implSummary, task) =>
    agent(
      `A specialist just completed this task for the Shelves project:\n\nTASK: ${task.key}\nPROMPT GIVEN: ${task.prompt}\n\nTHEIR SUMMARY OF WHAT THEY DID:\n${implSummary}\n\nRead the actual files they touched (use git diff / git status if this is a git repo, otherwise inspect the files named in their summary directly) and review the real changes against the invariants in CLAUDE.md. Report concrete, verified findings only.`,
      { agentType: 'code-reviewer', phase: 'Review', label: `review:${task.key}` },
    ).then((review) => ({ task: task.key, implSummary, review })),
);

log(`Implemented and reviewed ${reviewed.filter(Boolean).length}/${args.tasks.length} tasks`);

phase('QA');
const qa = args.qaPrompt
  ? await agent(args.qaPrompt, { agentType: 'qa-engineer', phase: 'QA', label: 'qa-pass' })
  : null;

phase('UX');
const ux = args.uxPrompt
  ? await agent(args.uxPrompt, { agentType: 'ux-reviewer', phase: 'UX', label: 'ux-pass' })
  : null;

return { reviewed, qa, ux };
