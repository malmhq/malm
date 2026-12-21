import {
  Button,
  CodeBlock,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@malmhq/design-system';
import { CornersOut } from '@phosphor-icons/react';
import { useCallback } from 'react';

const shortLength = 60;

/** A condition value: short ones inline, long ones truncated with a dialog that shows all of it. */
export const ConditionValue = ({
  name,
  operator,
  value,
}: {
  name: string;
  operator: string;
  value: string;
}) => {
  const copy = useCallback(() => navigator.clipboard.writeText(value), [value]);
  if (value.length <= shortLength) {
    return <span className="bg-background text-foreground-strong rounded-sm px-1">{value}</span>;
  }
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          aria-label={`Show the full ${name} value`}
          className="bg-background text-foreground-strong inline-flex max-w-full items-center gap-1 rounded-sm px-1"
          type="button"
        >
          <span className="truncate">{value}</span>
          <CornersOut className="shrink-0" />
        </button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {name} {operator}
          </DialogTitle>
          <DialogDescription>{value.length} characters</DialogDescription>
        </DialogHeader>
        <div className="max-h-80 overflow-auto">
          <CodeBlock code={value} language="markdown" />
        </div>
        <DialogFooter>
          <Button onClick={copy} size="xs" variant="secondary">
            Copy
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
