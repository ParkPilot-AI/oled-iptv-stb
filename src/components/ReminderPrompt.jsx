// "Starting now" prompt in the menus for a programme you set a reminder for.
import { Modal } from './Modal.jsx';
import { Focusable } from './Focusable.jsx';
import { ChannelLogo } from './Monogram.jsx';
import { useStore, setState } from '../lib/store.js';
import { watchReminder } from '../lib/reminders.js';
import { clock } from '../lib/format.js';

export function ReminderPrompt() {
  const r = useStore((s) => s.reminderDue);
  if (!r) return null;
  const close = () => setState({ reminderDue: null });
  const started = r.start <= Date.now();
  return (
    <Modal onClose={close} className="reminder-prompt" priority={160}>
      <div className="reminder-head">
        <span className="reminder-logo">
          <ChannelLogo ch={{ name: r.channelName, icon: null }} size={160} />
        </span>
        <div>
          <p className="muted">
            {started ? 'Started at' : 'Starting at'} {clock(r.start)} · {r.channelName}
          </p>
          <h2>{r.title}</h2>
        </div>
      </div>
      <div className="row-buttons">
        <Focusable className="btn btn-primary" autoFocus onSelect={() => watchReminder(r)}>
          Watch now
        </Focusable>
        <Focusable className="btn" onSelect={close}>
          Not now
        </Focusable>
      </div>
    </Modal>
  );
}
