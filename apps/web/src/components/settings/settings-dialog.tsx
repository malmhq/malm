import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@malmhq/design-system';
import type { ReactNode } from 'react';
import { useCallback } from 'react';

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
}

const footerClass = 'flex-row justify-end';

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

/** A form dialog: centred on desktop, a bottom sheet on mobile. `action` sits after Cancel, if any. */
export const SettingsDialog = ({
  open,
  onOpenChange,
  title,
  action,
  cancel = true,
  children,
}: SettingsDialogProps & { action: ReactNode; cancel?: boolean; children: ReactNode }) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent
      aria-describedby={undefined}
      showCloseButton={false}
      className="max-md:top-auto max-md:bottom-0 max-md:max-w-full max-md:translate-y-0 sm:max-w-120"
    >
      <div className="flex flex-col gap-6 max-md:pb-2">
        <span aria-hidden className="mx-auto h-1 w-9 rounded-full bg-sheet-handle md:hidden" />
        <DialogTitle>
          <span className="block text-left text-sm leading-5 font-medium">{title}</span>
        </DialogTitle>
        {children}
        <DialogFooter className={footerClass}>
          {cancel ? <CancelButton onOpenChange={onOpenChange} /> : null}
          {action}
        </DialogFooter>
      </div>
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
    <DialogContent className="md:top-60 md:max-w-110 md:translate-y-0">
      <div className="flex flex-col gap-4">
        <DialogTitle>
          <span className="block leading-7">{title}</span>
        </DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </div>
      <DialogFooter className={footerClass}>
        <CancelButton onOpenChange={onOpenChange} />
        <Button variant="destructive" size="sm" disabled={pending} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
);
