// Settings → System → Box health: runs the checks in electron/health.js and shows
// each with a plain-English result. "Repair" runs the box's provisioning (packages,
// groups, config files, the screen for background services); "Restart" reboots.
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { Focusable } from './Focusable.jsx';
import { Modal } from './Modal.jsx';
import { JobModal } from './SystemUpdate.jsx';

const MARK = { ok: '✓', warn: '!', fail: '✕', info: 'i' };

let cached = null;
function useHealth() {
  const [r, setR] = useState(cached);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      cached = await api.invoke('health:check');
      setR(cached);
    } catch {
      setR({ error: true, checks: [] });
    } finally {
      setBusy(false);
    }
  };
  return { r, busy, run };
}

export function HealthRow() {
  const { r, busy, run } = useHealth();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!cached) run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (r?.unsupported) return null;
  const value = busy && !r ? 'Checking…' : r?.error ? 'Couldn’t check' : r?.problems ? `${r.problems} to look at ›` : 'All good ›';
  return (
    <>
      <Focusable className={`setting-row ${r?.problems ? 'has-update' : ''}`} onSelect={() => setOpen(true)}>
        <span>Box health</span>
        <span className="setting-value muted">{value}</span>
      </Focusable>
      {open && <HealthModal onClose={() => setOpen(false)} />}
    </>
  );
}

function HealthModal({ onClose }) {
  const { r, busy, run } = useHealth();
  const [job, setJob] = useState(false);
  useEffect(() => {
    run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const checks = r?.checks || [];
  const needRepair = checks.some((c) => c.fix === 'repair' && c.status !== 'ok');
  const needReboot = checks.some((c) => c.fix === 'reboot');
  return (
    <Modal onClose={onClose} className="health-modal">
      <h2>Box health</h2>
      {busy && !checks.length && <p className="muted">Checking…</p>}
      <div className="health-list">
        {checks.map((c) => (
          <div key={c.id} className={`health-row is-${c.status}`}>
            <span className="health-mark">{MARK[c.status]}</span>
            <div>
              <div className="health-label">{c.label}</div>
              <div className="health-detail">{c.detail}</div>
              {c.fix && c.status !== 'ok' && (
                <div className="health-fix">{c.fix === 'repair' ? 'Fix: Repair' : c.fix === 'reboot' ? 'Fix: Restart' : c.fix}</div>
              )}
            </div>
          </div>
        ))}
      </div>
      <div className="row-buttons">
        {needRepair && (
          <Focusable className="btn btn-primary" autoFocus onSelect={() => setJob(true)}>
            Repair
          </Focusable>
        )}
        {needReboot && (
          <Focusable className={`btn ${needRepair ? '' : 'btn-primary'}`} autoFocus={!needRepair} onSelect={() => api.invoke('system:reboot').catch(() => {})}>
            Restart
          </Focusable>
        )}
        <Focusable className="btn" autoFocus={!needRepair && !needReboot} onSelect={busy ? undefined : run}>
          {busy ? 'Checking…' : 'Check again'}
        </Focusable>
        <Focusable className="btn" onSelect={onClose}>
          Close
        </Focusable>
      </div>
      {job && <JobModal job="provision" onClose={() => setJob(false)} onFinished={run} />}
    </Modal>
  );
}
