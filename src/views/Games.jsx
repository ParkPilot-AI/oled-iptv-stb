import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { toast, useStore } from '../lib/store.js';
import { Focusable } from '../components/Focusable.jsx';
import { Icon } from '../components/Icons.jsx';
import { useControllers, connectedPadText } from '../lib/controllers.js';
import { useGamepads } from '../lib/gamepad.js';

/** Games: NVIDIA's GeForce NOW web player, full screen inside ONYX. */
export function Games() {
  const running = useStore((s) => s.gamesRunning);
  const bt = useControllers(true);
  const usbPads = useGamepads();
  const [busy, setBusy] = useState(false);
  useEffect(() => setBusy(false), [running]);

  const play = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api.invoke('games:launch');
    } catch (e) {
      setBusy(false);
      toast(String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    }
  };

  return (
    <div className="games">
      <header className="page-head">
        <h1>Games</h1>
      </header>
      <section className="games-hero">
        <Icon name="gamepad" size="5rem" />
        <div className="games-copy">
          <h2>GeForce NOW</h2>
          <p>Stream PC games from NVIDIA’s cloud — your library from Steam, Epic, Ubisoft and others — right here in ONYX.</p>
          <div className="games-actions">
            <Focusable className="btn btn-primary games-play" autoFocus onSelect={play}>
              <Icon name="play" size="2rem" /> {running ? 'GeForce NOW is open' : busy ? 'Opening…' : 'Play GeForce NOW'}
            </Focusable>
          </div>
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
          <p>Use a wired connection if you can. NVIDIA recommends at least 25 Mbps for 1080p at 60 fps.</p>
        </div>
        <div>
          <h3>Getting back</h3>
          <p>Press Ctrl+Alt+Home on a keyboard, or Home on the remote, to come back to ONYX.</p>
        </div>
      </section>
    </div>
  );
}
