import { buttonVariants } from '@malmhq/design-system';
import { FileTextIcon, PlayIcon } from '@phosphor-icons/react';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';

const activeProps = {
  className: buttonVariants({ variant: 'secondary', size: 'sm' }),
};
const inactiveProps = {
  className: buttonVariants({ variant: 'ghost', size: 'sm' }),
};

/** The title, subtitle and Executions | Evaluations links shared by both list pages; `children` sits beside the links. */
export const EvaluationsPageHeader = ({ children }: { children?: ReactNode }) => (
  <>
    <div>
      <h1 className="text-2xl font-medium">Evaluations</h1>
      <p className="text-muted-foreground mt-1 text-sm">
        Executions record each time an evaluation was started. Evaluations define what to test.
      </p>
    </div>
    <div className="flex flex-col gap-4 md:flex-row md:items-center md:gap-3">
      <nav aria-label="Evaluations and executions" className="flex gap-1">
        <Link activeProps={activeProps} inactiveProps={inactiveProps} to="/executions">
          <PlayIcon aria-hidden /> Executions
        </Link>
        <Link activeProps={activeProps} inactiveProps={inactiveProps} to="/evaluations">
          <FileTextIcon aria-hidden /> Evaluations
        </Link>
      </nav>
      {children}
    </div>
  </>
);
