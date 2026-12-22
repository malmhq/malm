import { Button, CodeBlock } from '@malmhq/design-system';
import { CornersOutIcon, XIcon } from '@phosphor-icons/react';
import { useCallback } from 'react';

import { AnchoredPopover } from '#/components/ui/anchored-popover';

// The longest monospace value that fits one line of the narrowest node; longer ones are truncated.
const shortLength = 30;
export const isLongValue = (value: string) => value.length > shortLength;
const pill = 'bg-background text-foreground-strong rounded-value-pill px-1 font-mono';

const FullValue = ({
  name,
  operator,
  value,
  popoverId,
}: {
  name: string;
  operator: string;
  value: string;
  popoverId: string;
}) => {
  const copy = useCallback(() => {
    void navigator.clipboard.writeText(value);
  }, [value]);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 text-xs">
        <span className="font-mono text-foreground">{name}</span>
        <span className="text-muted-foreground">{operator}</span>
        <span className="flex-1" />
        <Button
          aria-label="Close"
          popoverTarget={popoverId}
          popoverTargetAction="hide"
          size="icon-sm"
          variant="ghost"
        >
          <XIcon />
        </Button>
      </div>
      <div className="h-42 overflow-auto rounded-md bg-muted-subtle">
        <CodeBlock
          className="[&_pre]:wrap-break-word [&_pre]:whitespace-pre-wrap"
          code={value}
          language="markdown"
        />
      </div>
      <div className="flex items-center gap-2">
        <span className="flex-1 text-xs text-muted-foreground">
          {value.length} characters, scroll for more
        </span>
        <Button onClick={copy} size="xs" variant="secondary">
          Copy
        </Button>
      </div>
    </div>
  );
};

/** A condition value: short ones inline, long ones truncated with a popover that shows all of it. */
export const ConditionValue = ({
  name,
  operator,
  value,
}: {
  name: string;
  operator: string;
  value: string;
}) => {
  if (!isLongValue(value)) {
    return <span className={pill}>{value}</span>;
  }
  return (
    <AnchoredPopover
      trigger={
        <>
          <span className={`${pill} min-w-0 flex-1 truncate`}>{value}</span>
          <CornersOutIcon className="size-3 shrink-0" />
        </>
      }
      triggerLabel={`Show the full ${name} value`}
    >
      {(id) => <FullValue name={name} operator={operator} popoverId={id} value={value} />}
    </AnchoredPopover>
  );
};
