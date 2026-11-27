import { validateToolCall } from './agentTools.js';
import { newRuleId, parseRule } from './coachRules.js';

/*
 * Apply on an agent's action card (iteration I5): the only place a proposal turns into a write,
 * and only when the user presses Apply. The proposal is checked again here, then handed to the
 * existing validated writer (userSettings.js, goals.js), and Firestore's rules check it once more.
 *   writers: { saveRules, saveMonthlySavings, createGoal, saveCheckin } (injected, so the tests
 *            can see exactly which one is called)
 */

const invalid = () => Promise.reject(Object.assign(new Error('That suggestion isn’t valid any more.'), { code: 'invalid-proposal' }));

export function applyProposal(proposal, { uid, rules = [], writers }) {
  switch (proposal?.kind) {
    case 'rule': {
      const { type, ...params } = proposal.rule ?? {};
      const v = validateToolCall('propose_rule', { type, params });
      const rule = v.ok ? parseRule({ id: newRuleId(), enabled: true, ...v.args }) : null;
      return rule ? writers.saveRules(uid, [...rules, rule]) : invalid();
    }
    case 'monthly_savings': {
      const v = validateToolCall('propose_monthly_savings', { amount: proposal.amount });
      return v.ok ? writers.saveMonthlySavings(uid, v.args.amount) : invalid();
    }
    case 'goal': {
      const v = validateToolCall('propose_goal', { name: proposal.name, type: proposal.type, target: proposal.target });
      return v.ok ? writers.createGoal(uid, { goalName: v.args.name, goalType: v.args.type, goalTarget: v.args.target, goalCurrent: 0 }) : invalid();
    }
    case 'checkin': {
      const v = validateToolCall('propose_checkin', { day: proposal.day, time: proposal.time });
      return v.ok ? writers.saveCheckin(uid, { day: v.args.day, time: v.args.time, enabled: true }) : invalid();
    }
    default:
      return invalid();
  }
}
