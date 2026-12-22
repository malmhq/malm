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
import { CornersOutIcon } from '@phosphor-icons/react';
import { useCallback } from 'react';

const shortLength = 60;

const FullValue = ({
  name,
  operator,
  value,
}: {
  name: string;
  operator: string;
  value: string;
}) => {
  const copy = useCallback(() => {
    void navigator.clipboard.writeText(value);
  }, [value]);
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>
          <span className="font-mono">{name}</span>{' '}
          <span className="text-muted-foreground">{operator}</span>
        </DialogTitle>
        <DialogDescription className="sr-only">{value.length} characters</DialogDescription>
      </DialogHeader>
      <div className="max-h-80 overflow-auto">
        <CodeBlock code={value} language="markdown" />
      </div>
      <DialogFooter>
        <span className="text-muted-foreground text-xs">
          {value.length} characters, scroll for more
        </span>
        <Button onClick={copy} size="xs" variant="secondary">
          Copy
        </Button>
      </DialogFooter>
    </DialogContent>
  );
};

/** A condition value: short ones inline, long ones truncated with a panel that shows all of it. */
export const ConditionValue = ({
  name,
  operator,
  value,
}: {
  name: string;
  operator: string;
  value: string;
}) => {
  if (value.length <= shortLength) {
    return (
      <span className="bg-background text-foreground-strong rounded-sm px-1 font-mono">
        {value}
      </span>
    );
  }
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          aria-label={`Show the full ${name} value`}
          className="bg-background text-foreground-strong inline-flex max-w-full items-center gap-1 rounded-sm px-1 font-mono"
          type="button"
        >
          <span className="truncate">{value}</span>
          <CornersOutIcon className="size-3 shrink-0" />
        </button>
      </DialogTrigger>
      <FullValue name={name} operator={operator} value={value} />
    </Dialog>
  );
};
