import { z } from 'zod';
import type { AnalysisJob } from './job.ts';
import type { AnalystResult } from './launch.ts';

/** Partial fixtures for tests: they carry only the fields the code under test reads. */
export const partialJobSchema = z.custom<AnalysisJob>();
export const partialAnalystResultSchema = z.custom<AnalystResult>();
