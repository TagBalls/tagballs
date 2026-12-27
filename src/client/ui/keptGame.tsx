import { endKept } from '../lib/gameKeep';
import { IconOut } from './icons';

export function LeaveKept({ className = '', icon = 15 }: { className?: string; icon?: number }) {
  return (
    <button type="button" className={`btn leave-kept ${className}`} data-testid="leave-kept" onClick={() => endKept()}>
      <IconOut size={icon} />
      Leave game
    </button>
  );
}
