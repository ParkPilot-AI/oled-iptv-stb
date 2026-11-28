import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { toast, useStore } from '../lib/store.js';
import { Focusable } from '../components/Focusable.jsx';
import { Icon } from '../components/Icons.jsx';
import { JobModal, useProvision } from '../components/SystemUpdate.jsx';
import { useControllers, connectedPadText } from '../lib/controllers.js';
import { useGamepads } from '../lib/gamepad.js';

/** Games: launches NVIDIA's GeForce NOW app full screen; ONYX comes back when it closes. */
export function Games() {
  const [st, setSt] = useState(null);
  const [job, setJob] = useState(null); // 'games' | 'provision'
  const running = useStore((s) => s.gamesRunning);
  const bt = useControllers(true);
  const usbPads = useGamepads();
  const { st: prov, refresh: refreshProv } = useProvision();
  const refresh = () =>
    api
      .invoke('games:status')
      .then(setSt)
      .catch(() => setSt({ installed: false, error: true }));
  useEffect(() => {
    refresh();
  }, [running]);

  const needsProvision = prov?.needed && st?.platform !== 'win32';
  const win = st?.platform === 'win32';
  const play = async (mode) => {
    try {
      await api.invoke('games:launch', { mode });
    } catch (e) {
      toast(String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    }
  };

  let primary;
  let secondary = null;
  if (!st) primary = null;
  else if (st.platform === 'linux') {
    // On the box: NVIDIA's web player inside ONYX (sign-in in the same window) first;
    // the Flatpak app as the alternative (higher quality when the graphics driver allows).
    primary = (
      <Focusable className="btn btn-primary games-play" autoFocus onSelect={() => play('web')}>
        <Icon name="play" size="2rem" /> {running ? 'GeForce NOW is open' : 'Play GeForce NOW'}
      </Focusable>
    );
    secondary = needsProvision ? (
      <Focusable className="btn games-alt" onSelect={() => setJob('provision')}>
        Finish installing the update
      </Focusable>
    ) : st.installed ? (
      <Focusable className="btn games-alt" onSelect={() => play('app')}>
        Use NVIDIA’s app instead
      </Focusable>
    ) : (
      <Focusable className="btn games-alt" onSelect={() => setJob('games')}>
        Install NVIDIA’s app (optional)
      </Focusable>
    );
  } else if (needsProvision)
    primary = (
      <Focusable className="btn btn-primary games-play" autoFocus onSelect={() => setJob('provision')}>
        Finish installing the update
      </Focusable>
    );
  else if (st.installed)
    primary = (
      <Focusable className="btn btn-primary games-play" autoFocus onSelect={play}>
        <Icon name="play" size="2rem" /> {running ? 'GeForce NOW is open' : 'Play GeForce NOW'}
      </Focusable>
    );
  else if (st.platform === 'linux' || win)
    primary = (
      <Focusable className="btn btn-primary games-play" autoFocus onSelect={() => (win ? api.invoke('games:install') : setJob('games'))}>
        {win ? 'Get GeForce NOW from NVIDIA' : 'Install GeForce NOW'}
      </Focusable>
    );

  return (
    <div className="games">
      <header className="page-head">
        <h1>Games</h1>
      </header>
      <section className="games-hero">
        <Icon name="gamepad" size="5rem" />
        <div className="games-copy">
          <h2>GeForce NOW</h2>
          <p>Stream PC games from NVIDIA’s cloud. Your library from Steam, Epic, Ubisoft and others plays at up to 4K.</p>
          {st?.version && <p className="muted">Version {st.version}</p>}
          {needsProvision && <p className="games-note">This box needs the rest of the update before games can be installed.</p>}
          {st && !st.installed && st.platform !== 'linux' && !win && <p className="games-note">Games are available on the ONYX box and on Windows.</p>}
          <div className="games-actions">
            {primary}
            {secondary}
          </div>
          {st?.platform === 'linux' && <p className="muted games-small">Plays in ONYX with NVIDIA’s web player — sign in once and it’s remembered.</p>}
        </div>
      </section>
      <section className="games-info">
        <div>
          <h3>Controller</h3>
          <p>{connectedPadText(bt, usbPads) || 'No controller found. Plug one in by USB (then press any button), or pair one in Settings → Controllers.'}</p>
        </div>
        <div>
          <h3>Account</h3>
          <p>
            Sign in with your NVIDIA account the first time (a USB keyboard makes typing easier); it’s remembered after that. A free or paid membership is
            needed.
          </p>
        </div>
        <div>
          <h3>Network</h3>
          <p>Use a wired connection if you can. NVIDIA recommends at least 25 Mbps for 1080p at 60 fps and 40 Mbps for 4K at 60 fps.</p>
        </div>
        <div>
          <h3>Getting back</h3>
          <p>Press Ctrl+Alt+Home on a keyboard (or Home on the remote) to come back to ONYX at any time.</p>
        </div>
      </section>
      {job && (
        <JobModal
          job={job}
          onClose={() => setJob(null)}
          onFinished={() => {
            refresh();
            refreshProv();
          }}
        />
      )}
    </div>
  );
}
