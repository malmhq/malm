import type { WebGradeCheck } from './schema/web-checks.schema.ts';
import type { WebGradeEvidence } from './schema/web-evidence.schema.ts';

export function check(fields: {
  id: string;
  gradeCheck: string;
  outcome: WebGradeCheck['outcome'];
  why: string;
  fixSuggestion: string;
  evidence: WebGradeEvidence[];
}): WebGradeCheck {
  return {
    id: fields.id,
    grade_check: fields.gradeCheck,
    outcome: fields.outcome,
    why: fields.why,
    fix_suggestion: fields.fixSuggestion,
    evidence: fields.evidence,
  };
}
