import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@malmhq/design-system';
import type { ReactNode } from 'react';
import { useCallback } from 'react';

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
}

// Focus starts on a hidden spot inside the dialog, so it opens with no focus ring and Tab goes on
// to the first control.
const focusStart = (event: Event) => {
  if (event.currentTarget instanceof HTMLElement) {
    event.preventDefault();
    event.currentTarget.querySelector<HTMLElement>('[data-focus-start]')?.focus();
  }
};

const FocusStart = () => <span className="sr-only" data-focus-start tabIndex={-1} />;

const CancelButton = ({ onOpenChange }: Pick<SettingsDialogProps, 'onOpenChange'>) => {
  const cancel = useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);
  return (
    <Button variant="ghost" size="sm" onClick={cancel}>
      Cancel
    </Button>
  );
};

/**
 * A form dialog: centred on desktop, a bottom sheet on mobile. `action` sits after Cancel, which
 * `cancel={false}` leaves out. `lead` sits before the title.
 */
export const SettingsDialog = ({
  open,
  onOpenChange,
  title,
  lead,
  action,
  cancel = true,
  children,
}: SettingsDialogProps & {
  lead?: ReactNode;
  action: ReactNode;
  cancel?: boolean;
  children: ReactNode;
}) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent aria-describedby={undefined} onOpenAutoFocus={focusStart} variant="form">
      <FocusStart />
      <div className="flex items-center gap-3">
        {lead}
        <DialogTitle>{title}</DialogTitle>
      </div>
      {children}
      <DialogFooter>
        {cancel ? <CancelButton onOpenChange={onOpenChange} /> : null}
        {action}
      </DialogFooter>
    </DialogContent>
  </Dialog>
);

/** Asks before something that cannot be undone. */
export const ConfirmDialog = ({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
  pending = false,
}: SettingsDialogProps & {
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
  pending?: boolean;
}) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent onOpenAutoFocus={focusStart} variant="confirm">
      <FocusStart />
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <CancelButton onOpenChange={onOpenChange} />
        <Button variant="destructive" size="sm" disabled={pending} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
);
