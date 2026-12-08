import { createPortal } from 'react-dom';
import { useRegisterOverlay } from '../../context/OverlayContext';
import { useBackHandler } from '../../services/pwaHistory';
import { Button } from './Button';
import './atoms.css';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  warningTitle?: string;
  warningItems?: string[];
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  warningTitle,
  warningItems,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useRegisterOverlay(open);
  useBackHandler(open, onCancel, 'sheet', title);

  if (!open || typeof document === 'undefined') return null;

  const hasWarnings = Boolean(warningItems && warningItems.length > 0);

  return createPortal(
    <div
      className="gk-dialog-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gk-dialog-title"
      onClick={onCancel}
    >
      <div className="gk-dialog" onClick={(e) => e.stopPropagation()}>
        <h3 id="gk-dialog-title" className="gk-dialog__title">
          {title}
        </h3>
        <p className="gk-dialog__desc">{description}</p>
        {hasWarnings && (
          <div className="gk-dialog__warning" role="alert">
            <div className="gk-dialog__warning-title">
              {warningTitle ?? 'Data will be reduced'}
            </div>
            <ul className="gk-dialog__warning-list">
              {warningItems!.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="gk-dialog__actions">
          <Button variant="glass" size="md" onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button
            variant={destructive ? 'danger' : 'matcha'}
            size="md"
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
